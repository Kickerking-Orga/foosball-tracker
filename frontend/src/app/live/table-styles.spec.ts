import {describe, expect, it} from 'vitest';
import {rodEndPoints, tableCorners, type Calibration} from '../vision/calibration';
import type {FrameData, Rgb} from '../vision/color';
import type {Point} from '../vision/geometry';
import {LEONHART_PRO_TOURNAMENT as table} from '../vision/leonhart';
import {suggestTableStyle} from './table-styles';

function sample(rim: Rgb, edge = 10) {
  // A green field with two rails, seen from above in either direction.
  const width = 300,
    height = 190;
  const frame: FrameData = {width, height, data: new Uint8ClampedArray(width * height * 4)};
  for (let y = 0; y < height; y++) {
    const color = y >= edge && y <= height - edge ? {r: 78, g: 102, b: 83} : rim;
    for (let x = 0; x < width; x++)
      frame.data.set([color.r, color.g, color.b, 255], (y * width + x) * 4);
  }
  const normalized = ({x, y}: Point) => ({x: (x / 4 + 10) / width, y: (y / 4 + 10) / height});
  const calibration: Calibration = {
    corners: tableCorners(table).map(normalized),
    rodEnds: rodEndPoints(table).map(normalized),
    homeColor: {r: 22, g: 21, b: 22},
    awayColor: {r: 145, g: 165, b: 99},
  };
  return {frame, calibration};
}

describe('table palette suggestion', () => {
  it('distinguishes Garlando and Tornado by matching both sets of team and rail colours', () => {
    const light = sample({r: 212, g: 211, b: 205});
    const dark = sample({r: 87, g: 85, b: 87});
    const garlando = {
      ...light.calibration,
      homeColor: {r: 175, g: 32, b: 36},
      awayColor: {r: 25, g: 47, b: 153},
    };
    const tornado = {...dark.calibration, awayColor: {r: 229, g: 174, b: 19}};
    expect(suggestTableStyle(light.frame, garlando, table)).toBe('garlando');
    expect(suggestTableStyle(dark.frame, garlando, table)).toBeNull();
    expect(suggestTableStyle(dark.frame, tornado, table)).toBe('tornado');
    expect(suggestTableStyle(light.frame, tornado, table)).not.toBe('tornado');
  });

  it('recognises the red rails of a Bonzini only with a red team', () => {
    const {frame, calibration} = sample({r: 212, g: 62, b: 41});
    const teams = {homeColor: {r: 168, g: 60, b: 58}, awayColor: {r: 44, g: 82, b: 139}};
    expect(suggestTableStyle(frame, {...calibration, ...teams}, table)).toBe('bonzini');
    expect(suggestTableStyle(frame, calibration, table)).toBeNull();
  });

  it('still finds the rails when the calibration ends a few pixels inside them', () => {
    const {frame, calibration} = sample({r: 176, g: 188, b: 195}, 4);
    const teams = {homeColor: {r: 175, g: 32, b: 36}, awayColor: {r: 25, g: 47, b: 153}};
    expect(suggestTableStyle(frame, {...calibration, ...teams}, table)).toBe('garlando');
  });

  it('uses the calibrated rails and figure colours independently of the home side', () => {
    const {frame, calibration} = sample({r: 18, g: 17, b: 19});
    expect(suggestTableStyle(frame, calibration, table)).toBe('leonhart');
    const rotate = (p: Point[]) => [...p.slice(2), ...p.slice(0, 2)];
    expect(
      suggestTableStyle(
        frame,
        {
          corners: rotate(calibration.corners),
          rodEnds: rotate(calibration.rodEnds!),
          homeColor: calibration.awayColor,
          awayColor: calibration.homeColor,
        },
        table,
      ),
    ).toBe('leonhart');
    expect(
      suggestTableStyle(frame, {...calibration, awayColor: {r: 170, g: 55, b: 33}}, table),
    ).toBeNull();
  });

  it('suggests the silver trim only for a matching field and both rails', () => {
    const {frame, calibration} = sample({r: 176, g: 188, b: 195});
    expect(suggestTableStyle(frame, calibration, table)).toBe('ullrich');
    frame.data.fill(0, 0, 10 * frame.width * 4);
    expect(suggestTableStyle(frame, calibration, table)).toBeNull();
    frame.data.fill(180);
    expect(suggestTableStyle(frame, calibration, table)).toBeNull();
  });

  it('leaves uncertain and invalid images alone', () => {
    const {frame, calibration} = sample({r: 18, g: 17, b: 19});
    expect(suggestTableStyle(frame, {...calibration, rodEnds: undefined}, table)).toBeNull();
    expect(
      suggestTableStyle(frame, {...calibration, corners: Array(4).fill({x: 0, y: 0})}, table),
    ).toBeNull();
    frame.data.fill(0);
    expect(suggestTableStyle(frame, calibration, table)).toBeNull();
  });
});
