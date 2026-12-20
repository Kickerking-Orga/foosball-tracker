import { describe, expect, it } from 'vitest';
import { TABLE } from './active-table';
import { GoalFlight } from './goal-flight';

describe('motion-blurred goal approaches', () => {
  const shot = (x: number, y = 340) => ({ x, y });
  it('does not pair a flash at a pinned foot with a goal reflection one frame later', () => {
    for (const reverse of [false, true]) {
      const at = (x: number) => shot(reverse ? TABLE.length - x : x);
      const flight = new GoalFlight(TABLE);
      flight.observe(at(315), [], 1);
      flight.observe(null, [at(305)], 2);
      expect(flight.observe(null, [at(21)], 2 + 1 / 30)).toBeNull();
      flight.observe(null, [at(305)], 3);
      flight.observe(null, [at(205)], 3.016);
      expect(flight.observe(null, [at(85)], 3.033)?.trail).toHaveLength(3);
    }
  });

  it('links dim streaks after a pin in either direction', () => {
    for (const reverse of [false, true]) {
      const flight = new GoalFlight(TABLE);
      const at = (x: number) => shot(reverse ? TABLE.length - x : x);
      flight.observe(at(320), [], 1);
      expect(flight.observe(null, [at(205)], 4)).toBeNull();
      const event = flight.observe(null, [at(45)], 4.033);
      expect(event?.rod?.team).toBe(reverse ? 'home' : 'away');
      expect(event?.kind).toBe('shot');
    }
  });

  it('requires an intermediate streak to link a diagonal approach to a flash on the goal lip', () => {
    for (const reverse of [false, true]) {
      for (const observed of [false, true]) {
        const at = (x: number, y: number) => shot(reverse ? TABLE.length - x : x, y);
        const flight = new GoalFlight(TABLE);
        flight.observe(at(315, 290), [], 1);
        flight.observe(null, [at(247, 293)], 2);
        if (observed) expect(flight.observe(null, [at(134, 339)], 2 + 1 / 60)).toBeNull();
        const result = flight.observe(null, [at(21, 384)], 2 + 1 / 30);
        if (observed) expect(result?.trail).toHaveLength(3);
        else expect(result).toBeNull();
      }
    }
  });

  it('requires evidence in distinct intermediate frames for a long shot from defence', () => {
    for (const complete of [false, true]) {
      const flight = new GoalFlight(TABLE);
      flight.observe(shot(931), [], 1);
      flight.observe(null, [shot(820)], 1.02);
      flight.observe(null, [shot(620), shot(625)], 1.06);
      if (complete) flight.observe(null, [shot(420)], 1.1);
      const result = flight.observe(null, [shot(70)], 1.17);
      if (complete) expect(result?.rod?.team).toBe('away');
      else expect(result).toBeNull();
    }
  });

  it('records a well-observed shot past the post, but rejects a two-frame flash', () => {
    for (const complete of [false, true]) {
      const flight = new GoalFlight(TABLE);
      flight.setSetup(TABLE.rods[2]!, 1);
      flight.observe(null, [shot(199, 430)], 1.02);
      if (complete) flight.observe(null, [shot(142, 453)], 1.037);
      const event = flight.observe(null, [shot(50, 493)], 1.054);
      if (!complete) expect(event).toBeNull();
      else {
        expect(event?.kind).toBe('shot');
        expect(event?.trail?.map((s) => s.p.x)).toEqual([199, 142, 50]);
      }
    }
  });

  it('recovers a long flight after a seek with no setup observation', () => {
    const flight = new GoalFlight(TABLE);
    for (const [i, x] of [880, 750, 620, 490, 360, 230].entries()) {
      expect(flight.observe(null, [shot(x)], i * 0.025)).toBeNull();
    }
    const event = flight.observe(null, [shot(100)], 0.15);
    expect(event?.rod?.index).toBe(6);
    expect(event?.trail).toHaveLength(7);
  });

  it('ignores a lone flash, a slow approach, a missed goal and a ball on the other side', () => {
    for (const [first, last, time] of [
      [205, 45, 4.2],
      [205, 190, 4.016],
      [205, 45, 4.033],
    ]) {
      const flight = new GoalFlight(TABLE);
      flight.observe(shot(320), [], 1);
      expect(flight.observe(null, [shot(first)], 4)).toBeNull();
      expect(flight.observe(null, [shot(last, time === 4.033 ? 130 : 340)], time)).toBeNull();
    }
    const flight = new GoalFlight(TABLE);
    flight.observe(shot(870), [], 1);
    flight.observe(null, [shot(205)], 4);
    expect(flight.observe(null, [shot(45)], 4.033)).toBeNull();
  });
});
