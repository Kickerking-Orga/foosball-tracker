import {expect, it} from 'vitest';
import {TABLE} from './active-table';
import type {ShotEvent} from './shot-detector';
import {shotStyle, shotStyleLabel} from './shot-style';

const rod = TABLE.rods.find((r) => r.team === 'home' && r.role === 'attack')!;
/** A ball that waits `ahead` mm in front of the rod, moves sideways and is shot. */
function shot(ahead: number, aside = 0) {
  const x = rod.x + ahead;
  const event = {
    rod,
    time: 1,
    from: {x, y: 300 + aside},
    to: {x: x + 200, y: 300 + aside},
  } as ShotEvent;
  const history = [0.4, 0.6, 0.8, 1].map((t, i) => ({t, p: {x, y: 300 + (aside * i) / 3}}));
  return shotStyleLabel(shotStyle(event, history)!);
}

it('tells a ball pinned in front of the rod from one that is hit below it', () => {
  expect(shot(20)).toBe('Pin · gerade');
  // Far in front, the foot holds the ball with its tip.
  expect(shot(57, -60)).toBe('Pin-Pull · gerade');
  expect(shot(5, 60)).toBe('Push · gerade');
  expect(shot(-10)).toBe('Stand · gerade');
});
