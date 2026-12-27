import {CoveredTrack} from './covered-track';
import {rodEndPoints} from './calibration';
import {afterEach, describe, expect, it, vi} from 'vitest';
import {BallDetector} from './ball-detector';
import type {FrameData} from './color';
import {FigureLocator, type RodObservation} from './figure-detector';
import {FrameAnalyzer, TableProjection} from './frame-analyzer';
import type {Point} from './geometry';
import {LEONHART_PRO_TOURNAMENT as table} from './leonhart';
import {OccludedBall} from './occluded-ball';
import {shotStyleLabel} from './shot-style';
import {attackDirection} from './table';

const colors = {home: {r: 25, g: 25, b: 25}, away: {r: 140, g: 170, b: 65}};
const calibration = {
  corners: [
    {x: 0, y: 0},
    {x: 1, y: 0},
    {x: 1, y: 1},
    {x: 0, y: 1},
  ],
  homeColor: colors.home,
  awayColor: colors.away,
};
const overhead = new TableProjection(table, calibration, 556, 340);
const rotated = new TableProjection(
  table,
  {
    corners: [
      {x: 0.1, y: 0.1},
      {x: 0.02, y: 0.9},
      {x: 0.98, y: 0.95},
      {x: 0.9, y: 0.05},
    ],
  },
  340,
  556,
);

function observation(index: number, offset = 0): RodObservation {
  const rod = table.rods[index]!;
  return {rod, figures: rod.figures.map((y) => y + offset), seen: rod.figures.map(() => true)};
}

function pin({rod, figures}: RodObservation): Point {
  return {x: rod.x + attackDirection(rod.team) * 40, y: figures[1]!};
}

/** A white disk whose centre strip is hidden by a coloured foot or metal shaft. */
function picture(
  projection: TableProjection,
  p: Point,
  cover: 'foot' | 'shaft' | 'oneEdge' | 'glare' | 'covered',
  color = colors.away,
): FrameData {
  const {width, height} = projection;
  const data = new Uint8ClampedArray(width * height * 4).fill(80);
  const c = projection.ballToImage(p);
  const r = (table.ballDiameter / 2) * projection.pixelsPerMm(p);
  const {r: red, g, b} = color;
  for (let y = Math.floor(c.y - r); y <= c.y + r; y++) {
    for (let x = Math.floor(c.x - r); x <= c.x + r; x++) {
      const dx = x + 0.5 - c.x;
      const dy = y + 0.5 - c.y;
      if (Math.hypot(dx, dy) > r) continue;
      const along = projection === rotated ? dx : dy;
      const across = projection === rotated ? dy : dx;
      const at = (y * width + x) * 4;
      if (cover === 'covered') {
        data.set([red, g, b], at);
      } else if (cover === 'glare') {
        if (Math.abs(across) < 0.25 * r) data.fill(240, at, at + 3);
      } else if (cover === 'shaft' && Math.abs(across) < 0.45 * r) {
        data.fill(50, at, at + 3);
      } else if (cover !== 'shaft' && Math.abs(along) < 0.55 * r) {
        data.set([red, g, b], at);
      } else if (cover !== 'oneEdge' || along > 0) {
        data.fill(205, at, at + 3);
      }
    }
  }
  return {data, width, height};
}

describe('partially occluded white ball', () => {
  afterEach(() => vi.restoreAllMocks());

  it('acquires a hold on either attack or defence from either camera angle', () => {
    for (const projection of [overhead, rotated]) {
      for (const index of [1, 2, 5, 6]) {
        const o = observation(index);
        const detector = new OccludedBall(table, projection);
        const frame = picture(projection, pin(o), 'foot', colors[o.rod.team]);
        expect(detector.estimate(frame, [o], colors, 9, null)).toBeNull();
        const p = detector.estimate(frame, [o], colors, 9.02, null);
        expect(p?.x).toBeCloseTo(pin(o).x, 0);
        expect(p?.y).toBeCloseTo(pin(o).y, 0);
        detector.reset();
        expect(detector.estimate(frame, [o], colors, 12, null)).toBeNull();
      }
    }
  });

  it('accepts a ball beside the defender behind the shaft, then drops it on release', () => {
    const o = observation(6);
    const p = {x: o.rod.x, y: o.figures[0]! + 25};
    const detector = new OccludedBall(table, overhead);
    const frame = picture(overhead, p, 'shaft');
    const glare = picture(overhead, p, 'glare');
    for (const t of [0, 0.03, 0.06])
      expect(detector.estimate(glare, [o], colors, t, null)).toBeNull();
    detector.estimate(frame, [o], colors, 1, null);
    expect(detector.estimate(frame, [o], colors, 1.03, null)?.x).toBeCloseTo(p.x, 0);
    expect(detector.estimate(glare, [o], colors, 1.23, null)).toBeNull();
  });

  it('does not take a painted line along a bright shaft for a ball beside the foot', () => {
    const o = observation(6);
    const p = {x: o.rod.x, y: o.figures[0]! + 25};
    const frame = picture(overhead, p, 'shaft');
    const find = () => {
      const detector = new OccludedBall(table, overhead);
      detector.estimate(frame, [o], colors, 0, null);
      return detector.estimate(frame, [o], colors, 0.03, null);
    };
    expect(find()).not.toBeNull();
    // Both edges go on to the next figure.
    const c = overhead.ballToImage(p);
    const r = (table.ballDiameter / 2) * overhead.pixelsPerMm(p);
    for (let y = Math.floor(c.y); y < c.y + 5 * r; y++)
      for (const x of [-0.8, -0.65, 0.65, 0.8]) {
        const i = 4 * (y * frame.width + Math.floor(c.x + x * r));
        frame.data.fill(205, i, i + 3);
      }
    expect(find()).toBeNull();
  });

  it('rejects a lone edge, a different colour, stale figures and distant recent tracks', () => {
    const o = observation(2);
    const frame = picture(overhead, pin(o), 'foot');
    for (const [image, figure, teams, last] of [
      [picture(overhead, pin(o), 'oneEdge'), o, colors, null],
      [frame, {...o, raised: true}, colors, null],
      [frame, {...o, seen: o.seen.map(() => false)}, colors, null],
      [frame, o, {...colors, away: colors.home}, null],
      [frame, o, colors, {x: 600, y: 400}],
    ] as const) {
      const detector = new OccludedBall(table, overhead);
      for (const t of [1, 1.05, 1.1]) {
        expect(detector.estimate(image, [figure], teams, t, last)).toBeNull();
      }
    }
  });

  it('requires renewed evidence on both edges during a long hold', () => {
    const o = observation(2);
    const frame = picture(overhead, pin(o), 'foot');
    const weak = picture(overhead, pin(o), 'oneEdge');
    const detector = new OccludedBall(table, overhead);
    detector.estimate(frame, [o], colors, 0, null);
    expect(detector.estimate(frame, [o], colors, 0.05, null)).not.toBeNull();
    for (let i = 1; i < 10; i++) detector.estimate(weak, [o], colors, i / 10, null);
    expect(detector.estimate(weak, [o], colors, 1, null)).toBeNull();
  });

  it('uses a shadowed edge only for a previously confirmed, time-limited hold', () => {
    const o = observation(2);
    const p = pin(o);
    const detector = new OccludedBall(table, overhead);
    const frame = picture(overhead, p, 'foot');
    const weak = picture(overhead, p, 'oneEdge');
    const center = overhead.ballToImage(p);
    const radius = (overhead.pixelsPerMm(p) * table.ballDiameter) / 2;
    const shadow = 4 * (Math.floor(center.y) * weak.width + Math.floor(center.x - 1.3 * radius));
    weak.data.fill(35, shadow, shadow + 3);
    for (const t of [0, 0.05, 0.1])
      expect(detector.estimate(weak, [o], colors, t, null)).toBeNull();
    expect(detector.estimate(frame, [o], colors, 1, p)).not.toBeNull();
    for (let i = 1; i <= 50; i++) {
      const t = 1 + i / 10;
      const estimate = detector.estimate(weak, [o], colors, t, null);
      if (i <= 25) expect(estimate).not.toBeNull();
      if (i === 50) expect(estimate).toBeNull();
      expect(detector.confirmedAt(t)).toBe(false);
    }
  });

  it('rotates the head away from a front or back pin only within physical reach', () => {
    const detector = new OccludedBall(table, overhead);
    for (const index of [1, 2, 5, 6]) {
      const o = observation(index);
      const {x} = o.rod;
      const y = o.figures[0]!;
      for (const sign of [-1, 1]) {
        const pose = detector.holding({x: x + sign * 40, y}, [o], 0);
        expect(pose?.rod).toBe(index);
        expect(pose?.tilt).toBeCloseTo(-sign * 0.6, 1);
      }
      expect(detector.holding({x: x + 70, y}, [o], 0)).toBeUndefined();
      expect(detector.holding({x: x + 40, y: y + 34}, [o], 0)).toBeUndefined();
      expect(detector.holding({x: x - 40, y}, [{...o, raised: true}], 0)).toBeUndefined();
    }
  });

  it('follows a covered ball with the observed foot for a bounded time only', () => {
    const first = observation(6);
    const moved = observation(6, 22);
    const detector = new OccludedBall(table, overhead);
    const frame = picture(overhead, pin(moved), 'covered');
    detector.holding(pin(first), [first], 0);
    const follow = detector.estimate(frame, [moved], colors, 0.25, null);
    expect(follow).toEqual(pin(moved));
    expect(detector.confirmedAt(0.25)).toBe(false);
    expect(detector.estimate(frame, [{...moved, raised: true}], colors, 0.3, null)).toBeNull();
    expect(detector.estimate(frame, [moved], colors, 0.55, null)).toBeNull();
    expect(detector.estimate(frame, [moved], colors, 0.6, null)).toBeNull();
  });

  it('continues a dim pair behind the shaft and clears it on a departing streak', () => {
    const o = observation(6);
    const p = {x: o.rod.x, y: o.figures[0]! + 25};
    const detector = new OccludedBall(table, overhead);
    const bright = picture(overhead, p, 'shaft');
    const dim = picture(overhead, p, 'shaft');
    for (let i = 0; i < dim.data.length; i++) if (dim.data[i] === 205) dim.data[i] = 135;
    detector.estimate(bright, [o], colors, 0, null);
    expect(detector.estimate(bright, [o], colors, 0.05, null)).not.toBeNull();
    for (let i = 1; i <= 30; i++) {
      expect(detector.estimate(dim, [o], colors, i / 10, null)).not.toBeNull();
    }
    const empty = picture(overhead, p, 'glare');
    expect(detector.estimate(empty, [o], colors, 3.04, null, [{x: p.x - 100, y: p.y}])).toBeNull();
    expect(detector.estimate(empty, [o], colors, 3.05, null)).toBeNull();
  });

  it('requires an approach and repeated rim and shadow evidence beside a shaft', () => {
    const projection = new TableProjection(
      table,
      {
        ...calibration,
        rodEnds: rodEndPoints(table).map((p) => ({
          x: (p.x - 52) / table.length,
          y: p.y / table.width,
        })),
      },
      556,
      340,
    );
    const row = observation(6);
    const point = {x: row.rod.x, y: row.figures[0]! + table.ballDiameter * 0.7};
    const pivot = projection.rodToImage(point);
    const ball = projection.ballToTable(pivot);
    const detector = new OccludedBall(table, projection);
    const {width, height} = projection;
    const frame = {width, height, data: new Uint8ClampedArray(width * height * 4).fill(100)};
    const r = (projection.pixelsPerMm(ball) * table.ballDiameter) / 2;
    for (let j = 0; j < width * height; j++) {
      const dx = ((j % width) - pivot.x) / r;
      const dy = (Math.floor(j / width) - pivot.y) / r;
      if (Math.abs(dy) > 0.45) continue;
      if (dx > -1.13 && dx < -0.5) frame.data.fill(185, j * 4, j * 4 + 3);
      if (dx > 0.85 && dx < 1.48) frame.data.fill(35, j * 4, j * 4 + 3);
    }
    for (const t of [0, 0.02, 0.04])
      expect(detector.estimate(frame, [row], colors, t, null)).toBeNull();
    expect(detector.estimate(frame, [row], colors, 1, ball)).toBeNull();
    expect(detector.estimate(frame, [row], colors, 1.02, ball)?.x).toBeCloseTo(ball.x, 0);
    expect(detector.confirmedAt(1.02)).toBe(false);
  });

  it('rejects a newly exposed post while still following a real approach', () => {
    const candidates = vi.spyOn(BallDetector.prototype, 'detectCandidates');
    vi.spyOn(BallDetector.prototype, 'streaks').mockReturnValue([]);
    vi.spyOn(FigureLocator.prototype, 'locate').mockReturnValue([]);
    const frame = picture(overhead, pin(observation(2)), 'covered');
    const analyzer = new FrameAnalyzer(table, calibration, overhead.width, overhead.height);
    for (const sign of [-1, 1]) {
      analyzer.reset();
      const nearPost = (depth: number, t: number) => {
        const x = sign === 1 ? depth : table.length - depth;
        const y = table.width / 2 + sign * (table.goalWidth / 2 + 20);
        candidates.mockReturnValue([
          {...overhead.ballToImage({x, y}), area: 40, strong: true, sizeCost: 0},
        ]);
        return analyzer.process(frame, t).ball;
      };
      for (const t of [0, 0.02, 0.04]) expect(nearPost(42, t)).toBeNull();
      nearPost(83, 0.06);
      expect(nearPost(83, 0.08)).not.toBeNull();
      expect(nearPost(65, 0.1)).not.toBeNull();
      expect(nearPost(42, 0.12)).not.toBeNull();
    }
  });

  it('ignores something at rest that only looks like the ball for a while', () => {
    const spot = {x: 640, y: 420};
    const candidates = vi.spyOn(BallDetector.prototype, 'detectCandidates');
    vi.spyOn(BallDetector.prototype, 'streaks').mockReturnValue([]);
    vi.spyOn(FigureLocator.prototype, 'locate').mockReturnValue([]);
    const frame = picture(overhead, pin(observation(2)), 'covered');
    const analyzer = new FrameAnalyzer(table, calibration, overhead.width, overhead.height);
    const sees = (p: Point, from: number) => {
      candidates.mockReturnValue([
        {...overhead.ballToImage(p), area: 40, strong: true, sizeCost: 0},
      ]);
      analyzer.process(frame, from);
      return !!analyzer.process(frame, from + 0.02).ball;
    };
    expect(sees(spot, 0)).toBe(true);
    analyzer.ignore(spot, 0.04);
    expect(sees(spot, 0.04)).toBe(false);
    expect(sees({x: spot.x + 60, y: spot.y}, 0.08)).toBe(true);
    expect(sees(spot, 1)).toBe(false);
    analyzer.heed(spot);
    expect(sees(spot, 1.04)).toBe(true);
    analyzer.ignore(spot, 1.1);
    expect(sees(spot, 7)).toBe(true);
  });

  it('can finish confirming a shot across a late cut, but never scores from a cut alone', () => {
    const o = observation(2);
    vi.spyOn(FigureLocator.prototype, 'locate').mockReturnValue([o]);
    const raw = vi.spyOn(BallDetector.prototype, 'detectCandidates');
    const streaks = vi.spyOn(BallDetector.prototype, 'streaks').mockReturnValue([]);
    const frame = picture(overhead, pin(o), 'covered');
    const cut = {...frame, data: frame.data.map(() => 235)};
    for (const seen of [0.12, 0.38]) {
      const analyzer = new FrameAnalyzer(
        table,
        {...calibration, surfaceColor: {r: 80, g: 80, b: 80}},
        overhead.width,
        overhead.height,
      );
      raw.mockReturnValue([{...overhead.ballToImage(pin(o)), area: 40, strong: true, sizeCost: 0}]);
      for (let i = 0; i < 4; i++) analyzer.process(frame, i / 60);
      raw.mockReturnValue([]);
      for (const [i, x] of [205, 45].entries()) {
        streaks.mockReturnValueOnce([{...overhead.ballToImage({x, y: 340}), area: 12}]);
        analyzer.process(frame, (4 + i) / 60);
      }
      const at = 5 / 60;
      analyzer.process(frame, at + seen);
      const result = analyzer.process(cut, at + 0.41);
      expect(result.outsideView).toBe(true);
      expect(result.goal).toBe(seen > 0.3 ? 'away' : null);
      expect(result.ball).toBeNull();
      expect(analyzer.process(cut, at + 0.43).goal).toBeNull();
    }
  });

  it('waits for extra rebound observations with sparse input and still scores a real shot', () => {
    const o = observation(2);
    vi.spyOn(FigureLocator.prototype, 'locate').mockReturnValue([o]);
    const raw = vi.spyOn(BallDetector.prototype, 'detectCandidates');
    const streaks = vi.spyOn(BallDetector.prototype, 'streaks').mockReturnValue([]);
    const frame = picture(overhead, pin(o), 'covered');
    for (const fps of [30, 60]) {
      const analyzer = new FrameAnalyzer(table, calibration, overhead.width, overhead.height);
      raw.mockReturnValue([{...overhead.ballToImage(pin(o)), area: 40, strong: true, sizeCost: 0}]);
      for (let i = 0; i < 4; i++) analyzer.process(frame, i / fps);
      raw.mockReturnValue([]);
      streaks.mockReturnValueOnce([{...overhead.ballToImage({x: 205, y: 340}), area: 12}]);
      analyzer.process(frame, 4 / fps);
      streaks.mockReturnValueOnce([{...overhead.ballToImage({x: 45, y: 340}), area: 12}]);
      const at = 5 / fps;
      expect(analyzer.process(frame, at).event?.kind).toBe('shot');
      expect(analyzer.process(frame, at + 0.41).goal).toBe(fps === 60 ? 'away' : null);
      expect(analyzer.process(frame, at + 0.61).goal).toBe(fps === 30 ? 'away' : null);
    }
  });

  it('does not restore the old tracker position after a confirmed release', () => {
    const o = observation(2);
    vi.spyOn(FigureLocator.prototype, 'locate').mockReturnValue([o]);
    const raw = vi
      .spyOn(BallDetector.prototype, 'detectCandidates')
      .mockReturnValue([{...overhead.ballToImage(pin(o)), area: 40, strong: true, sizeCost: 0}]);
    const streaks = vi.spyOn(BallDetector.prototype, 'streaks').mockReturnValue([]);
    const frame = picture(overhead, pin(o), 'covered');
    const analyzer = new FrameAnalyzer(table, calibration, overhead.width, overhead.height);
    for (const t of [0, 0.02, 0.04]) analyzer.process(frame, t);
    raw.mockReturnValue([]);
    streaks.mockReturnValueOnce([{...overhead.ballToImage({x: 205, y: 340}), area: 12}]);
    analyzer.process(frame, 0.06);
    streaks.mockReturnValueOnce([{...overhead.ballToImage({x: 45, y: 340}), area: 12}]);
    expect(analyzer.process(frame, 0.09).event?.kind).toBe('shot');
    const next = analyzer.process(frame, 0.11);
    expect(next.tracked).toBeNull();
    expect(next.lanes).toBeNull();
    expect(next.holding).toBeUndefined();
  });

  it('keeps tactical lanes separate from measurements and marks only inferred set-ups', () => {
    const o = observation(2);
    vi.spyOn(FigureLocator.prototype, 'locate').mockReturnValue([o]);
    vi.spyOn(BallDetector.prototype, 'detectCandidates').mockReturnValue([]);
    const streaks = vi.spyOn(BallDetector.prototype, 'streaks').mockReturnValue([]);
    const analyzer = new FrameAnalyzer(table, calibration, overhead.width, overhead.height);
    const frame = picture(overhead, pin(o), 'foot');
    for (let i = 0; i <= 8; i++) {
      const result = analyzer.process(frame, i * 0.05);
      expect(result.ball).toBeNull();
      expect(result.event).toBeNull();
      expect(result.goal).toBeNull();
      expect(result.speed).toBe(0);
      if (i > 0) {
        expect(result.estimatedPin).toBe(true);
        expect(result.holding?.tilt).toBeCloseTo(0.6, 1);
        expect(result.lanes?.rod.index).toBe(o.rod.index);
        expect(result.positions?.best.some((option) => option.kind === 'shot')).toBe(true);
      }
    }
    streaks.mockReturnValueOnce([{...overhead.ballToImage({x: 205, y: 380}), area: 12}]);
    analyzer.process(frame, 0.45);
    streaks.mockReturnValueOnce([{...overhead.ballToImage({x: 45, y: 380}), area: 12}]);
    const release = analyzer.process(frame, 0.48);
    expect(release.tracked).toBeNull();
    expect(release.lanes).toBeNull();
    expect(release.estimatedPin).toBe(false);
    expect(release.holding).toBeUndefined();
    expect(release.event?.kind).toBe('shot');
    expect(shotStyleLabel(release.event!.style!)).toBe('≈ Pin-Pull · gerade');
  });
});

describe('roll after a blocked pass', () => {
  const midfield = observation(4);
  const x = midfield.rod.x;
  const vy = 200;

  it.each([overhead, rotated])(
    'uses a moving rim along the projected shaft and ignores a distant dot',
    (projection) => {
      const track = new CoveredTrack(table, projection);
      const p = {x, y: 180};
      const image = picture(projection, p, 'shaft');
      expect(track.estimate(image, [midfield], 0)).toBeNull();
      track.observe({x, y: 170}, {x: 0, y: vy}, 0);
      const result = track.estimate(image, [midfield], 0.05);
      expect(result).not.toBeNull();
      expect(Math.abs(result!.x - x)).toBeLessThan(5);
      expect(Math.abs(result!.y - 180)).toBeLessThan(5);
      const other = picture(projection, pin(observation(5)), 'foot', colors.home);
      const rods = [midfield, observation(5)];
      expect(track.estimate(other, rods, 0.1)?.x).toBeCloseTo(result!.x, -1);
      expect(track.estimate(other, rods, 0.25)).toBeNull();
      expect(track.estimate(image, rods, 0.29)).toBeNull();
    },
  );

  it('distinguishes a moving rim from a newly uncovered static marking', () => {
    const track = new CoveredTrack(table, overhead);
    const disk = picture(overhead, {x, y: 185}, 'shaft');
    const blank = picture(overhead, {x, y: 185}, 'covered');
    // A passing player hides the marking in the most recent view only.
    track.observe({x, y: 140}, {x: 0, y: 0}, 0, disk);
    track.observe({x, y: 185}, {x: 0, y: 0}, 0.25, blank);
    expect(track.estimate(disk, [midfield], 0.27)).toBeNull();
    track.reset();
    track.observe({x, y: 185}, {x: 0, y: 0}, 1, blank);
    expect(track.estimate(disk, [midfield], 1.02)).not.toBeNull();
  });

  it('does not place a lost ball outside the end wall', () => {
    const track = new CoveredTrack(table, overhead);
    const p = {x: 23, y: 90};
    track.observe(p, {x: -1200, y: 0}, 0);
    expect(track.estimate(picture(overhead, p, 'covered'), [observation(0)], 0.04)).toBeNull();
  });

  it('reflects at the physical wall, but cannot create or keep a ball in an empty image', () => {
    const p = {x, y: 22};
    const blank = picture(overhead, p, 'covered');
    const track = new CoveredTrack(table, overhead);
    track.observe(p, {x: 0, y: -350}, 1);
    const rebound = track.estimate(blank, [midfield], 1.05);
    expect(rebound!.y).toBeGreaterThan(table.ballDiameter / 2);
    expect(track.estimate(blank, [midfield], 1.14)).toBeNull();
    track.reset();
    expect(track.estimate(blank, [midfield], 1.05)).toBeNull();
    track.observe(p, {x: 0, y: 0}, 2);
    expect(track.estimate(blank, [midfield], 2.04)).toBeNull();
  });

  it.each([3, 4])(
    'follows the foot on midfield row %i only with a distinct rim after a roll',
    (index) => {
      const midfield = observation(index);
      const x = midfield.rod.x;
      const projection = new TableProjection(
        table,
        {
          ...calibration,
          rodEnds: rodEndPoints(table).map((p) => ({
            x: (p.x - 70) / table.length,
            y: p.y / table.width,
          })),
        },
        556,
        340,
      );
      const track = new CoveredTrack(table, projection);
      const y = midfield.figures[3]!;
      const pivot = projection.rodToImage({x, y});
      const p = projection.ballToTable(pivot);
      const approach = {...p, y: y - 12};
      track.observe({...p, y: y - 30}, {x: 0, y: 180}, 0);
      expect(track.estimate(picture(projection, approach, 'shaft'), [midfield], 0.1)).toBeTruthy();
      const partial = picture(projection, p, 'covered');
      const r = (projection.pixelsPerMm(p) * table.ballDiameter) / 2;
      for (let i = 0; i < partial.width; i++) {
        if (i < pivot.x + 0.78 * r || i > pivot.x + 1.3 * r) continue;
        for (let j = Math.floor(pivot.y - 0.6 * r); j < pivot.y + 0.6 * r; j++) {
          const at = 4 * (j * partial.width + i);
          partial.data.fill(172, at, at + 3);
        }
      }
      const contact = track.estimate(partial, [midfield], 0.15);
      expect(contact?.y).toBeCloseTo(y);
      expect(track.holding?.rod).toBe(midfield.rod.index);
      expect(track.holding?.tilt).toBeGreaterThan(0);
      const blank = picture(projection, p, 'covered');
      expect(track.estimate(blank, [observation(index, 8)], 0.22)?.y).toBeCloseTo(y + 8);
      track.estimate(blank, [{...midfield, raised: true}], 0.24);
      expect(track.holding).toBeUndefined();
      expect(track.estimate(partial, [midfield], 1)).toBeNull();
    },
  );
});
