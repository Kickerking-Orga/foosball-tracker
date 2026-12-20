import {describe, expect, it} from 'vitest';
import {GARLANDO, TORNADO} from './active-table';
import type {RodObservation} from './figure-detector';
import {alignedRod, DEFAULT_LANE_OPTIONS, findLanes, straightShotGaps} from './lanes';
import {findBestPositions} from './positions';
import {ShotDetector} from './shot-detector';
import {attackDirection, nearestRod, targetGoalX, type Rod} from './table';

function row(rod: Rod, middle: number, tilt = 0): RodObservation {
  const y = rod.figures[Math.floor(rod.figures.length / 2)]!;
  return {
    rod,
    figures: rod.figures.map((f) => f + middle - y),
    seen: rod.figures.map(() => true),
    raised: Math.abs(tilt) === 1,
    raisedForward: tilt > 0,
    tilt,
  };
}

describe('playing direction between opposing rods', () => {
  it('keeps a pin on the attack even when a defender slides directly opposite it', () => {
    for (const profile of [GARLANDO, TORNADO]) {
      for (const index of [2, 5]) {
        const rod = profile.rods[index]!;
        const direction = attackDirection(rod.team);
        const ball = {x: rod.x + direction * 84, y: profile.width / 2};
        const defense = nearestRod(profile, ball.x)!;
        expect(defense.team).not.toBe(rod.team);
        for (const shift of [-45, 0, 40]) {
          const figures = [row(rod, ball.y + 8, 0.53), row(defense, ball.y + shift)];
          const result = findLanes(ball, figures, profile)!;
          expect(result.rod).toBe(rod);
          for (const lane of result.lanes) {
            expect(lane.kind).toBe('shot');
            expect(lane.center.at(-1)?.x).toBe(targetGoalX(profile, rod.team));
          }
          const positions = findBestPositions(ball, figures, profile, DEFAULT_LANE_OPTIONS)!;
          expect(positions.rod).toBe(rod);
          expect(positions.best.length).toBeGreaterThan(0);
          for (const option of positions.best) {
            expect(option.lane.center.at(-1)?.x).toBe(targetGoalX(profile, rod.team));
          }
        }
      }
    }
  });

  it('sends back-pinned midfield passes to the same team’s attack in either orientation', () => {
    for (const index of [3, 4]) {
      const rod = GARLANDO.rods[index]!;
      const ball = {x: rod.x - attackDirection(rod.team) * 80, y: 350};
      const opponent = nearestRod(GARLANDO, ball.x)!;
      const figures = [row(rod, 355, -1), row(opponent, 350)];
      const lanes = findLanes(ball, figures, GARLANDO)!;
      expect(lanes.rod).toBe(rod);
      const options = findBestPositions(ball, figures, GARLANDO, DEFAULT_LANE_OPTIONS)!;
      const passes = [...lanes.lanes, ...options.best.map((b) => b.lane)].filter(
        (lane) => lane.kind === 'pass',
      );
      expect(passes.length).toBeGreaterThan(0);
      for (const pass of passes) {
        expect(pass.targetRod).toMatchObject({team: rod.team, role: 'attack'});
        expect(Math.sign(pass.center.at(-1)!.x - ball.x)).toBe(attackDirection(rod.team));
      }
    }
  });

  it('ignores unseen, out-of-reach and oppositely turned feet', () => {
    const rod = GARLANDO.rods[5]!;
    const ball = {x: rod.x + 82, y: 350};
    for (const observation of [
      row(rod, 350, -1),
      row(rod, 405, 1),
      {...row(rod, 350, 1), seen: [true, false, true]},
    ]) {
      expect(alignedRod(ball, [observation], GARLANDO)).toBeNull();
    }
    expect(alignedRod({...ball, x: rod.x + 115}, [row(rod, 350, 1)], GARLANDO)).toBeNull();
  });

  it('breaks a tie during a swing without inventing a measured contact', () => {
    for (const index of [2, 5]) {
      const attack = GARLANDO.rods[index]!;
      const ball = {x: attack.x + attackDirection(attack.team) * 77, y: 350};
      const defense = nearestRod(GARLANDO, ball.x)!;
      const figures = [row(attack, 374, -0.35), row(defense, 322, -0.35)];
      expect(alignedRod(ball, figures, GARLANDO)).toBeNull();
      expect(findLanes(ball, figures, GARLANDO)?.rod).toBe(attack);
      expect(findBestPositions(ball, figures, GARLANDO, DEFAULT_LANE_OPTIONS)?.rod).toBe(attack);
    }
  });

  it('keeps a confirmed holder through a brief occlusion and uses the measured blocker tilt', () => {
    const attacker = GARLANDO.rods[5]!;
    const ball = {x: attacker.x + 82, y: GARLANDO.width / 2};
    const defense = row(GARLANDO.rods[6]!, ball.y, 0.8);
    const lanes = findLanes(ball, [defense], GARLANDO, DEFAULT_LANE_OPTIONS, attacker)!;
    expect(lanes.rod).toBe(attacker);
    const open = () =>
      straightShotGaps(ball.x, attacker, [defense], GARLANDO).some(
        (gap) => gap.from <= ball.y && ball.y <= gap.to,
      );
    expect(open()).toBe(true);
    defense.tilt = 0.15;
    expect(open()).toBe(false);
  });

  it('attributes the measured shot to the contact at release, without carrying it to a new track', () => {
    const attacker = GARLANDO.rods[5]!;
    const detector = new ShotDetector(GARLANDO);
    const ball = {x: attacker.x + 82, y: 350};
    detector.startTrack(ball, 1);
    detector.setContact(attacker, 1);
    detector.push({x: ball.x + 150, y: 350}, 1.02);
    expect(detector.push(null, 1.2)).toMatchObject({kind: 'shot', rod: attacker});
    detector.startTrack(ball, 2);
    detector.setContact(attacker, 1);
    detector.push({x: ball.x + 150, y: 350}, 2.02);
    expect(detector.push(null, 2.2)).toMatchObject({kind: 'move', rod: null});
  });
});
