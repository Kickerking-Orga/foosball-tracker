import {describe, expect, it} from 'vitest';
import type {FrameResult} from './frame-analyzer';
import {FEATURES, HiddenBall, type HiddenNet, PLACES} from './hidden-ball';
import {LEONHART_PRO_TOURNAMENT as table} from './leonhart';

const picture = (time: number, x: number | null, offset = 0): FrameResult =>
  ({
    time,
    ball: x === null ? null : {x, y: 300},
    tracked: null,
    goal: null,
    rods: table.rods.map((rod) => ({
      rod,
      figures: rod.figures.map((y) => y + offset),
      seen: rod.figures.map(() => true),
    })),
  }) as unknown as FrameResult;

/** Every place gets the same answer except those listed. */
const net =
  (scores: Record<number, number>): HiddenNet =>
  async (features, used) => {
    expect(features.length).toBe(PLACES * FEATURES);
    expect(used.length).toBe(PLACES);
    const score = new Float32Array(PLACES).fill(-9);
    for (const [place, value] of Object.entries(scores)) score[+place] = value;
    return {score, shift: new Float32Array(PLACES * 2)};
  };

describe('hidden ball', () => {
  it('asks only while the ball is gone, and gives up after a goal, a cut or a long time', () => {
    const hidden = new HiddenBall(table);
    expect(hidden.observe(picture(0, null))).toBe(false);
    expect(hidden.observe(picture(0.02, 400))).toBe(false);
    expect(hidden.observe(picture(0.04, null))).toBe(true);
    expect(hidden.observe({...picture(0.06, null), goal: 'home'})).toBe(false);
    expect(hidden.observe(picture(0.08, null))).toBe(false);
    expect(hidden.observe(picture(0.1, 400))).toBe(false);
    expect(hidden.observe({...picture(0.12, null), outsideView: true})).toBe(false);
    expect(hidden.observe(picture(0.14, null))).toBe(false);
    hidden.observe(picture(0.16, 400));
    let known = true;
    for (let t = 0.2; t < 7; t += 0.1) known = hidden.observe(picture(t, null));
    expect(known).toBe(false);
  });

  it('offers the places at the figures where they are now, where the ball was and where it rolls', () => {
    const hidden = new HiddenBall(table);
    for (let i = 0; i < 5; i++) hidden.observe(picture(i / 50, 400 + i * 10));
    hidden.observe(picture(0.2, null, 30));
    const {places, used} = hidden.input();
    const figures = table.rods.flatMap((rod) => rod.figures).length;
    expect(places).toHaveLength(figures * 2 + 3);
    expect(used.reduce((a, b) => a + b)).toBe(places.length);
    expect(places[0]!.y).toBe(table.rods[0]!.figures[0]! + 30);
    const [stays, carried, rolls] = places.slice(-3);
    expect(stays).toEqual({x: 440, y: 300});
    expect(carried).toEqual({x: 440, y: 330});
    // 500 mm/s for 0.12 s, a little slower at the end.
    expect(rolls!.x).toBeGreaterThan(490);
    expect(rolls!.x).toBeLessThan(500);
  });

  it('adds up neighbouring places and lists different ones by their probability', async () => {
    const hidden = new HiddenBall(table);
    hidden.observe(picture(0, 400));
    hidden.observe(picture(0.2, null));
    // Both sides of the first figure of the goalie together beat a single place elsewhere.
    const [first, second] = await hidden.guess(net({0: 1, 1: 1, 20: 1.5}), 2);
    const rod = table.rods[0]!;
    expect(first!.share).toBeCloseTo((2 * Math.E) / (2 * Math.E + Math.exp(1.5)), 2);
    expect(Math.abs(first!.p.x - rod.x)).toBeLessThanOrEqual(22);
    expect(first!.p.y).toBeCloseTo(rod.figures[0]!);
    expect(second!.share).toBeCloseTo(1 - first!.share, 2);
  });

  it('starts from the new place once the ball was found again', () => {
    const hidden = new HiddenBall(table);
    hidden.observe(picture(0, 400));
    hidden.observe(picture(0.1, null));
    hidden.observe(picture(0.2, null));
    hidden.confirm({x: 700, y: 200});
    hidden.observe(picture(0.3, null));
    expect(hidden.input().places.at(-3)).toEqual({x: 700, y: 200});
  });
});
