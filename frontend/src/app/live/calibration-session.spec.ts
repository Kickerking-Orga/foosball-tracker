import {TestBed} from '@angular/core/testing';
import {describe, expect, it, vi} from 'vitest';
import {GARLANDO, TABLE, TORNADO} from '../vision/active-table';
import {
  cornersFromPenaltyAreas,
  penaltyFronts,
  swapSides,
  tableCorners,
  type Calibration,
} from '../vision/calibration';
import {applyHomography, computeHomography, type Point} from '../vision/geometry';
import type {TableProfile} from '../vision/table';
import {CalibrationPanel} from './calibration-panel';
import {CalibrationSession} from './calibration-session';
import {Calibrator} from './calibrator';
import {loadVideoCalibration, saveVideoCalibration} from './live-storage';

const field = [
  {x: -0.12, y: 0.88},
  {x: 1.2, y: 0.75},
  {x: 1.12, y: 0.11},
  {x: -0.03, y: 0.22},
];

function projectedFronts(profile: TableProfile, corners = field): Point[] {
  const projection = computeHomography(tableCorners(profile), corners);
  return penaltyFronts(profile)!.map((p) => applyHomography(projection, p));
}

function session(profile = TABLE, done: (calibration: Calibration) => void = () => {}) {
  return new CalibrationSession(
    16 / 9,
    () => ({r: 12, g: 34, b: 56}),
    done,
    () => null,
    profile,
  );
}

describe('calibration from the two penalty lines', () => {
  it('uses the outer areas and recovers cropped corners in both tap directions', () => {
    expect(penaltyFronts(TABLE)?.[0]).toEqual({x: 260, y: 547.5});
    for (const profile of [TABLE, GARLANDO, TORNADO]) {
      for (const corners of [field, field.map(({x, y}) => ({x: y, y: 1 - x}))]) {
        const [a, b, c, d] = projectedFronts(profile, corners);
        for (const taps of [
          [a!, b!, c!, d!],
          [b!, a!, d!, c!],
        ]) {
          const result = cornersFromPenaltyAreas(profile, taps)!;
          expect(result).toHaveLength(4);
          result.forEach(({x, y}, i) => {
            expect(x).toBeCloseTo(corners[i]!.x, 7);
            expect(y).toBeCloseTo(corners[i]!.y, 7);
          });
        }
      }
    }
  });

  it('does not offer the method on a field with only goal boxes or missing lines', () => {
    const markings = TABLE.markings.filter((m) => m.kind !== 'line' || m.area !== 'penalty');
    for (const profile of [
      {...TABLE, markings},
      {...TABLE, markingWidth: 0},
    ]) {
      const s = session(profile);
      expect(s.canUsePenaltyAreas).toBe(false);
      s.startCorners(true);
      expect(s.usingPenaltyAreas()).toBe(false);
      expect(cornersFromPenaltyAreas(profile, projectedFronts(TABLE))).toBeNull();
    }
  });

  it('rejects crossed, coincident or almost collinear taps and a horizon through the field', () => {
    const [a, b, c, d] = projectedFronts(TABLE);
    expect(cornersFromPenaltyAreas(TABLE, [a!, b!, d!, c!])).toBeNull();
    expect(cornersFromPenaltyAreas(TABLE, [a!, a!, c!, d!])).toBeNull();
    expect(cornersFromPenaltyAreas(TABLE, [a!, b!, {x: NaN, y: 0}, d!])).toBeNull();
    expect(
      cornersFromPenaltyAreas(TABLE, [
        {x: 0, y: 0},
        {x: 0, y: 0.00001},
        {x: 1, y: 0.00001},
        {x: 1, y: 0},
      ]),
    ).toBeNull();
    expect(
      cornersFromPenaltyAreas(TABLE, [
        {x: 0.4, y: 0.1},
        {x: 0.5, y: 0.1},
        {x: 0.9, y: 0.9},
        {x: 0.1, y: 0.9},
      ]),
    ).toBeNull();
  });

  it('keeps ordinary corner calibration unordered and rejects duplicate rod ends', () => {
    const s = session();
    const [a, b, c, d] = projectedFronts(TABLE);
    for (const p of [a!, b!, b!, d!]) s.tap(p);
    expect(s.step()).toBe('corners');
    expect(s.autoError()).toBeTruthy();
    for (const p of [a!, c!, d!, b!]) s.tap(p);
    expect(s.step()).toBe('orientation');
    expect(s.autoError()).toBeNull();
    s.confirmOrientation();
    for (const p of [a!, a!, c!, d!]) s.tap(p);
    expect(s.step()).toBe('rodEnds');
    expect(s.autoError()).toBeTruthy();
    s.skipRodEnds();
    expect(s.step()).toBe('homeColor');
    expect(s.autoError()).toBeNull();
  });

  it('previews the original frame and round-trips off-frame corners after assigning sides', () => {
    const stored = new Map<string, string>();
    vi.stubGlobal('localStorage', {
      getItem: (key: string) => stored.get(key) ?? null,
      setItem: (key: string, value: string) => stored.set(key, value),
    });
    try {
      const s = session(TABLE, (c) => saveVideoCalibration('clip', c));
      const panel = TestBed.createComponent(CalibrationPanel);
      panel.componentRef.setInput('session', s);
      const overlay = TestBed.createComponent(Calibrator);
      overlay.componentRef.setInput('session', s);
      overlay.componentRef.setInput('profile', TABLE);
      panel.detectChanges();
      overlay.detectChanges();
      const svg: SVGElement = overlay.nativeElement.querySelector('svg');
      const viewBox = svg.getAttribute('viewBox');
      const buttons = () =>
        Array.from<HTMLButtonElement>(panel.nativeElement.querySelectorAll('button'));
      s.tap({x: 0.1, y: 0.1});
      buttons()
        .find((button) => button.textContent.includes('Strafraumecken'))!
        .click();
      expect(s.taps()).toEqual([]);
      const taps = projectedFronts(TABLE);
      for (const p of [...taps.slice(0, 2), taps[3]!, taps[2]!]) s.tap(p);
      expect(s.step()).toBe('corners');
      expect(s.autoError()).toBeTruthy();
      for (const p of taps) s.tap(p);
      expect(s.autoError()).toBeNull();
      expect(s.step()).toBe('orientation');
      panel.detectChanges();
      overlay.detectChanges();
      expect(svg.getAttribute('viewBox')).toBe(viewBox);
      expect(svg.querySelector('polygon')?.getAttribute('points')).toContain('-');
      expect(buttons().some((button) => button.textContent.includes('Drehen'))).toBe(false);
      s.swapSides();
      s.confirmOrientation();
      s.skipRodEnds();
      s.tap(taps[0]!);
      s.tap(taps[1]!);
      panel.detectChanges();
      buttons().find((button) => button.textContent.trim() === 'Gelb')!.click();
      const result = loadVideoCalibration('clip')!;
      expect(result.ballColor).toEqual({r: 255, g: 220, b: 60});
      expect(result.corners).toEqual(s.draft().corners);
      expect(result.corners[0]!.x).toBeCloseTo(swapSides(field)[0]!.x);
      expect(result.corners[0]!.x).toBeGreaterThan(1);
      expect(result.corners[2]!.x).toBeLessThan(0);
    } finally {
      vi.unstubAllGlobals();
    }
  });
});
