import {describe, expect, it} from 'vitest';
import {BallDetector} from './ball-detector';

describe('ball on a printed marking', () => {
  const width = 64,
    height = 48;
  const mask = new Uint8Array(width * height).fill(1);
  const lines = mask.map((_, i) => Number(Math.abs(Math.floor(i / width) - 24) <= 5));
  function picture(radius: number) {
    const data = new Uint8ClampedArray(width * height * 4);
    for (let i = 0; i < mask.length; i++) {
      const dx = (i % width) - 32;
      const dy = Math.floor(i / width) - 24;
      const value = Math.hypot(dx, dy) <= radius ? 188 : Math.abs(dy) <= 1 ? 210 : 80;
      data.set([value, value, value, 255], i * 4);
    }
    return {width, height, data};
  }

  it('requires a ball-sized footprint around a printed spot', () => {
    const dots = lines.map((value) => value * 2);
    const detector = new BallDetector(width, height, mask, undefined, dots);
    const dot = picture(3);
    for (let i = 0; i < 10; i++) expect(detector.detect(dot, () => 5, null, 20)).toBeNull();
    expect(detector.detect(picture(5), () => 5, null, 20)).not.toBeNull();
  });

  it('does not start a track on a small spot uncovered at the edge of the print mask', () => {
    const dots = mask.map((_, i) => (Math.abs((i % width) - 32) <= 1 ? 2 : 0));
    const detector = new BallDetector(width, height, mask, undefined, dots);
    const frame = picture(0);
    frame.data.fill(80);
    for (let i = 0; i < 6; i++) detector.detectCandidates(frame, () => 5, null);
    for (let y = 22; y <= 26; y++) {
      for (let x = 30; x <= 34; x++) {
        frame.data.set([200, 200, 200, 255], (x + width * y) * 4);
      }
    }
    const candidates = detector.detectCandidates(frame, () => 5, null);
    expect(candidates).toHaveLength(1);
    expect(candidates[0]!.strong).toBe(false);
  });

  it('sees a full disk touching the safety margin of a shaft on a line', () => {
    const besideRod = mask.map((_, i) => Number(Math.floor(i / width) >= 24));
    const detector = new BallDetector(width, height, besideRod, undefined, lines);
    for (let i = 0; i < 8; i++) detector.detect(picture(0), () => 5, null, 20);
    const ball = detector.detect(picture(5), () => 5, null, 20);
    expect(Math.abs(ball!.x - 32.5)).toBeLessThanOrEqual(1);
    expect(Math.abs(ball!.y - 24.5)).toBeLessThanOrEqual(1);
    expect(detector.detect(picture(2), () => 5, null, 20)).toBeNull();
  });

  it('distinguishes a stationary ball within the marking tolerance from the print itself', () => {
    const detector = new BallDetector(width, height, mask, undefined, lines);
    const ball = picture(5);
    for (let i = 0; i < 10; i++) detector.detect(ball, () => 5, null, 20);
    const match = detector.detect(ball, () => 5, null, 20);
    expect(Math.abs(match!.x - 32.5)).toBeLessThanOrEqual(1);
    expect(Math.abs(match!.y - 24.5)).toBeLessThanOrEqual(1);
    expect(detector.detect(picture(2), () => 5, null, 20)).toBeNull();
  });
});
