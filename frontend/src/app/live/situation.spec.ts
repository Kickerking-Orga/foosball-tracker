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
  it('reads the shift of every rod, the raised rods and the ball', () => {
    const situation = situationFrom(picture(40), table);
    expect(situation.offsets.slice(0, 7)).toEqual([40, 40, 40, 40, 40, 40, 40]);
    // Not seen: stays in the middle and is reported.
    expect(situation.offsets[7]).toBe(0);
    expect(situation.unknown).toEqual([7]);
    expect(situation.raised[6]).toBe(true);
    expect(situation.ball).toEqual({x: table.rods[1]!.x + 30, y: 300});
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
      inSimulatorColors(
        situation,
        {home: black, away: green},
        {home: green, away: black},
        table,
      ),
    ).toEqual(turned);
    expect(
      inSimulatorColors(
        situation,
        {home: green, away: black},
        {home: green, away: black},
        table,
      ),
    ).toBe(situation);
  });
});
