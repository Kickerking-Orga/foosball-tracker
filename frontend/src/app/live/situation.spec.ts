import {describe, expect, it} from 'vitest';
import type {FrameResult} from '../vision/frame-analyzer';
import {LEONHART_PRO_TOURNAMENT as table} from '../vision/leonhart';
import {inSimulatorColors, situationFrom, turnedRound} from './situation';

const green = {r: 46, g: 160, b: 64};
const black = {r: 28, g: 28, b: 30};

/** A picture with every rod shifted by `shift` mm, rod 6 raised and the away goalie not seen. */
function picture(shift: number): FrameResult {
  return {
    rods: table.rods.map((rod) => ({
      rod,
      figures: rod.figures.map((y) => y + shift),
      seen: rod.figures.map(() => rod.index !== 7),
      raised: rod.index === 6,
    })),
    ball: {x: table.rods[1]!.x + 30, y: 300},
    tracked: null,
  } as unknown as FrameResult;
}

describe('situation from a picture', () => {
  it('turns the head away from a held ball and mirrors its rod and angle together', () => {
    const frame = picture(0);
    const rod = table.rods[6]!;
    frame.ball = {x: rod.x - 40, y: rod.figures[0]!};
    frame.holding = {rod: 6, tilt: 0.6};
    const pose = situationFrom(frame, table, 'live');
    expect(pose.raised[6]).toBe(false);
    expect(pose.heldRod).toBe(6);
    expect(pose.tilts![6]).toBe(0.6);
    const inverse = turnedRound(pose, table);
    expect(inverse.heldRod).toBe(1);
    expect(inverse.tilts![1]).toBe(-0.6);
    frame.goal = 'away';
    const empty = situationFrom(frame, table, 'live');
    expect(empty.heldRod).toBeUndefined();
    expect(empty.ball).toBeNull();
  });

  it('draws a confirmed alternative faintly without moving the measured ball or its contact', () => {
    const frame = picture(0);
    const measured = frame.ball;
    frame.holding = {rod: 1, tilt: 0.6};
    frame.guess = {x: 700, y: 450};
    const live = situationFrom(frame, table, 'live');
    expect(live.ball).toEqual(frame.guess);
    expect(live.estimated).toBe(true);
    expect(live.heldRod).toBeUndefined();
    expect(frame.ball).toBe(measured);
    expect(frame.holding.rod).toBe(1);
  });

  it('reads the shift of every rod, the raised rods and the ball', () => {
    const situation = situationFrom(picture(40), table);
    expect(situation.offsets.slice(0, 7)).toEqual([40, 40, 40, 40, 40, 40, 40]);
    // Not seen: stays in the middle and is reported.
    expect(situation.offsets[7]).toBe(0);
    expect(situation.unknown).toEqual([7]);
    expect(situation.raised[6]).toBe(true);
    expect(situation.ball).toEqual({x: table.rods[1]!.x + 30, y: 300});
  });

  it('mirrors an unseen rod at its remembered position but never invents a live ball', () => {
    const frame = picture(-38);
    frame.rods[7]!.raised = true;
    frame.rods[7]!.raisedForward = true;
    frame.tracked = frame.ball;
    frame.ball = null;

    const live = situationFrom(frame, table, 'live');
    expect(live.offsets[7]).toBe(-38);
    expect(live.raised[7]).toBe(true);
    expect(live.raisedForward?.[7]).toBe(true);
    expect(turnedRound(live, table).raisedForward?.[0]).toBe(true);
    expect(live.unknown).toEqual([7]);
    expect(live.ball).toBeNull();

    frame.rods = [];
    const empty = situationFrom(frame, table, 'live');
    expect(empty.unknown).toEqual(table.rods.map((rod) => rod.index));
    expect(empty.offsets.every((offset) => offset === 0)).toBe(true);
  });

  it('keeps a shift within the stroke of the rod', () => {
    const goalie = table.rods[0]!;
    expect(situationFrom(picture(500), table).offsets[0]).toBe(goalie.travel);
  });

  it('turns the situation round when the picture calls the other team home', () => {
    const situation = situationFrom(picture(40), table);
    const turned = turnedRound(situation, table);
    expect(turned.offsets[0]).toBeCloseTo(0);
    expect(turned.offsets[7]).toBe(-40);
    expect(turned.raised[1]).toBe(true);
    expect(turned.unknown).toEqual([0]);
    expect(turned.ball).toEqual({x: table.length - table.rods[1]!.x - 30, y: table.width - 300});
    expect(
      inSimulatorColors(situation, {home: black, away: green}, {home: green, away: black}, table),
    ).toEqual(turned);
    expect(
      inSimulatorColors(situation, {home: green, away: black}, {home: green, away: black}, table),
    ).toBe(situation);
  });
});
