import {describe, expect, it} from 'vitest';
import {TABLE} from '../vision/active-table';
import {tableCorners, rodEndPoints} from '../vision/calibration';
import {TableProjection} from '../vision/frame-analyzer';
import type {Pose} from './goal-chapters';
import {ShaftHold} from './shaft-hold';

const rod = TABLE.rods[6]!;
const d = TABLE.ballDiameter;

function view(offset: number) {
  const scale = ({x, y}: {x: number; y: number}) => ({x: x / TABLE.length, y: y / TABLE.width});
  return new TableProjection(
    TABLE,
    {
      corners: tableCorners(TABLE).map(scale),
      rodEnds: rodEndPoints(TABLE).map(({x, y}) => scale({x: x + offset, y})),
    },
    600,
    340,
  );
}

function hold(factor = 1, offset = -55): Pose[] {
  const projection = view(offset);
  const x = projection.ballToTable(projection.rodToImage({x: rod.x, y: 300})).x;
  return Array.from({length: 490}, (_, i) => {
    const y = 280 - Math.min(115, Math.max(i - 12, 0) * 2);
    return {
      time: (i * factor) / 60,
      rods: TABLE.rods.map((r) => [r === rod ? y : r.figures[0]!, (1 << r.figures.length) - 1, 0]),
      ball: i < 6 || i >= 487 ? {x, y} : null,
      covered: i >= 2 && i < 6,
      pin: false,
    };
  });
}

describe('long holds behind the projected shaft', () => {
  it.each([
    [1, -55],
    [4, 55],
  ])('waits for a confirmed return across batches (factor %i, projection %i)', (factor, offset) => {
    const poses = hold(factor, offset);
    const buffer: Pose[] = [];
    const holdTrack = new ShaftHold(TABLE, view(offset), factor);
    poses[75]!.rods[rod.index]![2] = 1;
    for (const p of poses) {
      buffer.push(p);
      if (p !== poses.at(-1)) expect(holdTrack.bridge(buffer)).toBe(0);
      if (buffer.length % 30 === 0) buffer.splice(0, holdTrack.cut(buffer));
    }
    expect(poses[100]!.ball).toBeNull();
    expect(holdTrack.bridge(buffer)).toBe(481);
    expect(poses.slice(6, 487).every((p) => p.reconstructed && p.covered && !p.pin)).toBe(true);
    expect(poses[100]!.holding?.rod).toBe(rod.index);
    expect(Math.sign(poses[100]!.holding!.tilt)).toBe(-Math.sign(offset));
    expect(poses[100]!.ball!.y).toBeCloseTo(poses[100]!.rods[rod.index]![0]);
    expect(poses[100]!.ball!.x).toBeCloseTo(poses[0]!.ball!.x);
    expect(holdTrack.cut(buffer)).toBeGreaterThan(0);
  });

  it('requires a calibrated blind spot, continuous contact and matching observations', () => {
    for (const change of [
      (a: Pose[]) => (a[88]!.interrupted = true),
      (a: Pose[]) => (a[45]!.rods[rod.index]![1] = 2),
      (a: Pose[]) => a.slice(120, 130).forEach((p) => (p.rods[rod.index]![2] = -1)),
      (a: Pose[]) => (a[84]!.time += 0.3),
      (a: Pose[]) => a.slice(0, 6).forEach((p) => (p.speed = 1800)),
      (a: Pose[]) => a.slice(487).forEach((p) => (p.ball!.y += 6 * d)),
      (a: Pose[]) => a.slice(487).forEach((p) => (p.ball!.x += d)),
      (a: Pose[]) => (a[489]!.ball!.y += 2 * d),
      (a: Pose[]) => a.forEach((p) => (p.time *= 2)),
      (a: Pose[]) => a.slice(0, 6).forEach((p) => (p.covered = true)),
    ]) {
      const a = hold();
      change(a);
      const old = structuredClone(a);
      expect(new ShaftHold(TABLE, view(-55), 1).bridge(a)).toBe(0);
      expect(a).toEqual(old);
    }
    expect(new ShaftHold(TABLE, view(0), 1).bridge(hold(1, 0))).toBe(0);
  });
});
