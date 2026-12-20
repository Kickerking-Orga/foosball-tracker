import {describe, expect, it} from 'vitest';
import {rodEndPoints, tableCorners, type Calibration} from '../vision/calibration';
import type {FrameData, Rgb} from '../vision/color';
import type {Point} from '../vision/geometry';
import {LEONHART_PRO_TOURNAMENT as table} from '../vision/leonhart';
import {suggestTableStyle} from './table-styles';

function sample(rim: Rgb) {
  // A green field with two rails, seen from above in either direction.
  const width = 300,
    height = 190;
  const frame: FrameData = {width, height, data: new Uint8ClampedArray(width * height * 4)};
  for (let y = 0; y < height; y++) {
    const color = y >= 10 && y <= 180 ? {r: 78, g: 102, b: 83} : rim;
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
