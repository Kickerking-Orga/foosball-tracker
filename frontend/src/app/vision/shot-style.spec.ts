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

it('knows a ball pinned behind the rod, but not one that rolls past there', () => {
  expect(shot(-35)).toBe('Backpin · gerade');
  expect(shot(-35, -60)).toBe('Backpin-Pull · gerade');
  const history = [0.4, 0.6, 0.8, 1].map((t, i) => ({t, p: {x: rod.x - 60 + 15 * i, y: 300}}));
  const event = {rod, time: 1, from: history[3]!.p, to: {x: rod.x + 200, y: 300}} as ShotEvent;
  expect(shotStyleLabel(shotStyle(event, history)!)).toBe('Stand · gerade');
});

it('names a rolled shot after the grip, if that is known', () => {
  const style = {setup: 'pull', pinned: true, line: 'straight'} as const;
  expect(shotStyleLabel({...style, pin: 'wrist'})).toBe('Jet-Pull · gerade');
  expect(shotStyleLabel({...style, setup: 'stand', pin: 'open'})).toBe('Pinshot · gerade');
  expect(shotStyleLabel({...style, pinned: false, pin: 'open'})).toBe('Pull · gerade');
});
