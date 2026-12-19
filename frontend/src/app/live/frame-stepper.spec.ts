import {describe, expect, it} from 'vitest';
import {estimateFrameRate, steppedTime} from './frame-stepper';

describe('frame stepper', () => {
  it('snaps jittery frame times from a browser recording to 60 fps', () => {
    const durations = [0.017, 0.016, 0.0167, 0.018, 0.0165, 0.0166, 0.015];
    expect(estimateFrameRate(durations)).toBe(60);
  });

  it('ignores single long frames, e.g. where the recorder dropped one', () => {
    const durations = [1 / 240, 1 / 240, 1 / 120, 1 / 240, 1 / 240, 1 / 240];
    expect(estimateFrameRate(durations)).toBe(240);
  });

  it('keeps an unusual rate and needs a few frames first', () => {
    expect(estimateFrameRate(Array(6).fill(1 / 15))).toBeCloseTo(15, 5);
    expect(estimateFrameRate([1 / 30, 1 / 30])).toBeNull();
  });

  it('steps to the middle of the next or previous frame and stops at the ends', () => {
    const frame = 1 / 30;
    expect(steppedTime(1, frame, 1, 10)).toBeCloseTo(31.5 * frame, 9);
    expect(steppedTime(1 + frame / 3, frame, -1, 10)).toBeCloseTo(29.5 * frame, 9);
    expect(steppedTime(0.01, frame, -5, 10)).toBeCloseTo(0.5 * frame, 9);
    expect(steppedTime(9.99, frame, 10, 10)).toBeCloseTo(299.5 * frame, 9);
  });
});
