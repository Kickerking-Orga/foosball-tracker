import { describe, expect, it } from 'vitest';
import { TABLE } from './active-table';
import { GoalFlight } from './goal-flight';

describe('motion-blurred goal approaches', () => {
  const shot = (x: number, y = 340) => ({ x, y });
  it('requires a sustained lateral roll before accepting an isolated coloured arrival', () => {
    for (const rod of TABLE.rods.filter((r) => r.role === 'attack')) {
      const direction = rod.team === 'home' ? 1 : -1;
      const goalX = direction === 1 ? TABLE.length : 0;
      const release = (ys: number[], arrivalY = 298) => {
        const flight = new GoalFlight(TABLE);
        for (const [i, y] of ys.entries()) {
          const point = { ...shot(rod.x + direction * 24, y), coverage: 0.45 };
          flight.observe(null, [point], 1 + i * 0.016, true);
        }
        const end = { ...shot(goalX - direction * 18, arrivalY), coverage: 0.8 };
        return flight.observe(null, [end], 1.112, true);
      };
      expect(release([350, 334, 322, 310, 302])?.rod).toBe(rod);
      expect(release([350, 334, 322, 310, 302], 370)).toBeNull();
      expect(release([350, 334, 342, 310, 302])).toBeNull();
      expect(release([318, 321, 324, 328, 330])).toBeNull();
      expect(release([350, 326, 302])).toBeNull();
    }
  });

  it('rejects two aligned glints on white markings but accepts a ball-sized arrival', () => {
    for (const rod of TABLE.rods.filter((r) => r.role === 'attack')) {
      const direction = rod.team === 'home' ? 1 : -1;
      const goalX = direction === 1 ? TABLE.length : 0;
      for (const coverage of [0.25, 1]) {
        const flight = new GoalFlight(TABLE);
        flight.setSetup(rod, 1);
        const start = { ...shot(rod.x + direction * 80), coverage: 0.3 };
        const end = { ...shot(goalX - direction * 12), coverage };
        flight.observe(null, [start], 1.02);
        const event = flight.observe(null, [end], 1.05);
        if (coverage === 1) expect(event?.kind).toBe('shot');
        else expect(event).toBeNull();
      }
    }
  });

  it('requires a second aligned fragment when a coloured ball leaves a hidden pin', () => {
    for (const split of [true, false]) {
      const flight = new GoalFlight(TABLE);
      flight.observe(null, split ? [shot(205), shot(125)] : [shot(205)], 1, true);
      const event = flight.observe(null, [shot(41)], 1 + 1 / 60, true);
      if (split) expect(event?.kind).toBe('shot');
      else expect(event).toBeNull();
    }
  });

  it('follows a measured release to a ball-sized coloured streak on either end', () => {
    for (const reverse of [true, false]) {
      const flight = new GoalFlight(TABLE);
      const at = (x: number) => shot(reverse ? TABLE.length - x : x);
      flight.observe(at(310), [], 1, true);
      flight.observe(at(222), [], 1.016, true);
      flight.observe(null, [at(144)], 1.032, true);
      const event = flight.observe(null, [{ ...at(65), coverage: 0.9 }], 1.048, true);
      expect(event?.rod?.team).toBe(reverse ? 'home' : 'away');
      expect(event?.trail?.map((s) => s.t)).toEqual([1, 1.016, 1.032, 1.048]);
    }
  });

  it('rejects stale, small, misaligned and unconfirmed patches by a keeper', () => {
    for (const [confirmed, coverage, y, dt] of [
      [true, 0.35, 340, 0.033],
      [true, 1, 405, 0.033],
      [true, 1, 340, 0.15],
      [false, 1, 340, 0.033],
    ] as const) {
      const flight = new GoalFlight(TABLE);
      if (confirmed) flight.observe(shot(306), [], 1, true);
      flight.observe(shot(304), [], 1.016, true);
      expect(flight.observe(null, [{ ...shot(74, y), coverage }], 1 + dt, true)).toBeNull();
    }
  });

  it('rejects a lateral keeper flash paired with stale possession', () => {
    const flight = new GoalFlight(TABLE);
    flight.observe(shot(318), [], 1, true);
    flight.observe(null, [shot(251, 323)], 3, true);
    expect(flight.observe(null, [shot(64, 262)], 3 + 1 / 60, true)).toBeNull();
  });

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

  it('keeps the release of a long coloured clearance only with a continuous trail', () => {
    for (const complete of [true, false]) {
      const flight = new GoalFlight(TABLE);
      flight.setSetup(TABLE.rods[7]!, 1);
      const points = [920, 770, 620, 470, 320, 170];
      for (const [i, x] of points.entries()) {
        if (!complete && (i === 2 || i === 3)) continue;
        expect(flight.observe(null, [shot(x)], 1 + i * 0.045, true)).toBeNull();
      }
      const result = flight.observe(null, [shot(50)], 1.27, true);
      if (!complete) expect(result).toBeNull();
      else {
        expect(result?.rod?.index).toBe(7);
        expect(result?.trail?.[0]?.p.x).toBe(920);
      }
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

  it('takes the resting ball as evidence when only two dim streaks show the shot', () => {
    for (const rod of TABLE.rods.filter((r) => r.role === 'attack')) {
      const direction = rod.team === 'home' ? 1 : -1;
      const from = rod.x + direction * 20;
      const goalX = direction === 1 ? TABLE.length : 0;
      const step = (goalX - direction * 20 - from) / 2;
      const release = (y: number) => {
        const flight = new GoalFlight(TABLE);
        flight.setSetup(rod, 1);
        flight.observe(shot(from, y), [], 1);
        flight.setSetup(rod, 1);
        flight.observe(null, [{ ...shot(from + step), coverage: 0.3 }], 1.017);
        return flight.observe(null, [{ ...shot(goalX - direction * 20), coverage: 0.3 }], 1.034);
      };
      expect(release(340)?.kind).toBe('shot');
      // Resting beside the line of the streaks: two reflections, no shot.
      expect(release(420)).toBeNull();
    }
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
