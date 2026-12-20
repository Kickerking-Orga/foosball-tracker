import {describe, expect, it} from 'vitest';
import {restoreDeparture} from './departure';
import type {Pose} from './goal-chapters';

describe('confirmed departure in the video buffer', () => {
  const release = {t: 1.02, p: {x: 620, y: 300}};
  const pose = (time: number): Pose => ({
    time,
    ball: {x: 550, y: 300},
    pin: true,
    holding: {rod: 3, tilt: 0.6},
    rods: [],
  });

  it('corrects the buffered pin at the first streak at the source time scale', () => {
    const poses = [pose(2), pose(2.04), pose(2.08)];
    restoreDeparture(poses, release, 2);
    expect(poses[0]).toEqual(pose(2));
    expect(poses[1]).toMatchObject({covered: true, pin: false, ball: release.p});
    expect(poses[1]!.holding).toBeUndefined();
    expect(poses[2]).toEqual(pose(2.08));
  });

  it('bridges a single blank frame without stepping back to the foot', () => {
    const end = {
      ...pose(1.06),
      ball: {x: 750, y: 310},
      covered: true,
      pin: false,
      holding: undefined,
    };
    const poses = [pose(1.02), pose(1.04), end];
    restoreDeparture(poses, release, 1);
    expect(poses[0]!.ball).toEqual(release.p);
    expect(poses[1]!.ball).toEqual({x: 685, y: 305});
    expect(poses[1]!.holding).toBeUndefined();
  });

  it('leaves measurements and unrelated times intact', () => {
    const anchor = {...pose(2.04), pin: false, holding: undefined};
    const poses = [pose(2), {...anchor}, pose(2.08)];
    restoreDeparture(poses, release, 2);
    restoreDeparture(poses, {...release, t: 1.01}, 2);
    expect(poses).toEqual([pose(2), anchor, pose(2.08)]);
  });
});
