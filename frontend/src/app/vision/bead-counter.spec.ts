import {describe, expect, it} from 'vitest';
import {BeadCount, type CounterEvent, CounterReader} from './bead-counter';
import type {FrameData} from './color';
import type {Detail} from './detail';
import {TableProjection} from './frame-analyzer';
import type {TableProfile} from './table';
import {TABLE, TORNADO, BONZINI, GARLANDO} from './active-table';

const [WIDTH, HEIGHT] = [800, 450];
const COLOURS = [
  [60, 60, 60],
  [190, 190, 190],
  [30, 60, 200],
];

const detailOf = ({data, width, height}: FrameData): Detail => ({
  width,
  height,
  cut: (x, y, w, h) => ({
    data: Uint8ClampedArray.from(
      {length: w * h * 4},
      (_, i) => data[((y + Math.floor(i / 4 / w)) * width + x) * 4 + (i % (w * 4))]!,
    ),
    width: w,
    height: h,
  }),
});

/** A table seen from above with `count` beads at the right stop of the home counter. */
function table(profile: TableProfile, count: number, covered = false) {
  const projection = new TableProjection(
    profile,
    {
      corners: [
        {x: 0.25, y: 0.1},
        {x: 0.95, y: 0.1},
        {x: 0.95, y: 0.9},
        {x: 0.25, y: 0.9},
      ],
    } as never,
    WIDTH,
    HEIGHT,
  );
  const data = new Uint8ClampedArray(WIDTH * HEIGHT * 4).fill(60);
  const {y, half, left, right, bead, groups, fixed = []} = profile.counter!;
  const colours = groups.flatMap((n, group) => Array<number>(n).fill(group + 1));
  const paint = (from: number, to: number, [r, g, b]: number[]) => {
    for (let u = from; u < to; u += 0.5)
      // Beads are a little higher than the part that is compared.
      for (let v = y - half - 4; v < y + half + 4; v += 0.5) {
        const p = projection.toImageAtHeight({x: -v, y: profile.width - u}, profile.counter!.z);
        data.set([r!, g!, b!], (Math.floor(p.y) * WIDTH + Math.floor(p.x)) * 4);
      }
  };
  paint(left, right, [120, 90, 20]);
  colours.forEach((group, k) => {
    const x = k < colours.length - count ? left + k * bead : right - (colours.length - k) * bead;
    paint(x, x + bead, COLOURS[group]!);
  });
  for (const [from, to, group] of fixed) paint(from, to, COLOURS[group] ?? [250, 250, 250]);
  if (covered) paint(left, right, [230, 180, 150]);
  return {detail: detailOf({data, width: WIDTH, height: HEIGHT}), projection};
}

describe('score counter in the picture', () => {
  it.each([
    ['Leonhart', TABLE],
    ['Garlando', GARLANDO],
    ['Bonzini', BONZINI],
    ['Tornado', TORNADO],
  ])('follows the beads of %s', (_, profile) => {
    const reader = new CounterReader(profile.counter!, profile);
    let time = 0;
    const events: CounterEvent[] = [];
    const show = (count: number, seconds: number, covered = false) => {
      const {detail, projection} = table(profile, count, covered);
      for (let i = 0; i < seconds; i++) {
        time++;
        expect(reader.due(time)).toBe(true);
        const event = reader.read(detail, detail, projection, 0, time);
        if (event) events.push(event);
      }
      expect(reader.due(time + 0.5)).toBe(false);
    };
    show(0, 8);
    show(1, 4);
    // A hand moves the next bead.
    show(1, 5, true);
    show(2, 4);
    show(3, 1);
    show(2, 4);
    show(0, 4);
    show(1, 4);
    const home = {team: 'home' as const, reset: false};
    expect(events).toEqual([
      {...home, goals: 1},
      {...home, goals: 2},
      {...home, goals: 0, reset: true},
      {...home, goals: 1},
    ]);
  });
});

describe('goals from beads', () => {
  const follow = (counts: number[], beads = 8) => {
    const counter = new BeadCount(beads);
    return counts.flatMap((count) =>
      [1, 2, 3, 4, 5, 6].map(() => counter.add(count)).filter((change) => !!change),
    );
  };

  it('says nothing until a bead leaves a full side', () => {
    // A place that is off by a few beads never shows all of them on one side.
    expect(follow([3, 4, 5, 6, 3, 4])).toEqual([]);
    expect(follow([2, 0, 1])).toEqual([{goals: 1, reset: false}]);
  });

  it('ignores numbers that no goal explains', () => {
    expect(follow([0, 1, 6, 2]).map((c) => c!.goals)).toEqual([1, 2]);
    // One goal was hidden by a hand.
    expect(follow([0, 1, 3]).map((c) => c!.goals)).toEqual([1, 3]);
  });

  it('also counts from the other side once all beads were pushed there', () => {
    const goals = follow([0, 1, 2, 8, 7, 6, 0, 1]).map((c) => (c!.reset ? 'neu' : c!.goals));
    expect(goals).toEqual([1, 2, 'neu', 1, 2, 'neu', 1]);
  });

  it('takes a bead that was moved back as a correction', () => {
    expect(follow([0, 1, 2, 1]).at(-1)).toEqual({goals: 1, reset: false});
    expect(follow([0, 1, 0]).at(-1)).toEqual({goals: 0, reset: false});
  });
});
