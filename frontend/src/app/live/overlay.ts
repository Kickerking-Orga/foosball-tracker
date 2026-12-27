import { formatNumber } from '../core/format';
import { tableCorners } from '../vision/calibration';
import type { Rgb } from '../vision/color';
import { toCss } from '../vision/color';
import type { FrameResult, TableProjection } from '../vision/frame-analyzer';
import type { Point } from '../vision/geometry';
import type { Lane, LaneKind } from '../vision/lanes';
import type { TableProfile, Team } from '../vision/table';

/** Match rings on the table to the hint list even where several lane colours overlap. */
export const LANE_CODES: Record<LaneKind, string> = {shot: 'S', bank: 'B', pass: 'P'};

const LANE_COLORS: Record<LaneKind, { fill: string; stroke: string }> = {
  shot: {fill: 'rgba(46, 204, 113, 0.35)', stroke: 'rgba(46, 204, 113, 0.9)'},
  bank: {fill: 'rgba(241, 196, 15, 0.25)', stroke: 'rgba(241, 196, 15, 0.85)'},
  pass: {fill: 'rgba(52, 152, 219, 0.3)', stroke: 'rgba(52, 152, 219, 0.9)'},
};

/** Further best positions are drawn fainter than the best one of their kind. */
const ALTERNATIVE_ALPHA = 0.55;

export interface OverlayInput {
  result: FrameResult;
  projection: TableProjection;
  profile: TableProfile;
  colors: Record<Team, Rgb>;
  trail: Point[];
  /** Lanes and best positions; off leaves the field and rod axes. Default on. */
  lanes?: boolean;
  /** Circles around detected figures and the ball. Default off. */
  showDetectionCircles?: boolean;
}

/**
 * Draws the analysis on top of the video. The canvas has the same aspect ratio as the
 * processed frame; everything is drawn in frame pixels and scaled.
 */
export function drawOverlay(ctx: CanvasRenderingContext2D, input: OverlayInput): void {
  const {
    result,
    projection,
    profile,
    colors,
    trail,
    lanes = true,
    showDetectionCircles = false,
  } = input;
  const canvas = ctx.canvas;
  const scale = canvas.width / projection.width;
  const px = (p: Point) => projection.toImage(p);
  const rodPx = (p: Point) => projection.rodToImage(p);
  const ballPx = (p: Point) => projection.ballToImage(p);
  const ballRadius = profile.ballDiameter / 2;

  ctx.clearRect(0, 0, canvas.width, canvas.height);
  ctx.save();
  ctx.scale(scale, scale);
  const line = (width: number) => width / scale;

  // Field outline
  ctx.strokeStyle = 'rgba(255, 255, 255, 0.35)';
  ctx.lineWidth = line(1.5);
  polygon(
    ctx,
    [
      {x: 0, y: 0},
      {x: profile.length, y: 0},
      {x: profile.length, y: profile.width},
      {x: 0, y: profile.width},
    ].map(px),
  );
  ctx.stroke();

  // Open lanes as shot channels: one ball wide at the ball, as wide as the open gap at the
  // target – the area the ball covers on any open path. The thin line is the safest path through
  // the middle. Built on the field so it stays true under perspective.
  // Width labels are drawn last so figures never cover them.
  const labels: { value: string; at: Point; color: string }[] = [];
  for (const lane of lanes ? visibleLanes(result.lanes?.lanes ?? []) : []) {
    const colors = LANE_COLORS[lane.kind];
    ctx.fillStyle = colors.fill;
    ctx.strokeStyle = colors.stroke;
    ctx.lineWidth = line(1.5);
    polygon(ctx, channel(lane, ballRadius).map(px));
    ctx.fill();
    ctx.stroke();

    ctx.lineWidth = line(2);
    if (lane.kind === 'pass') ctx.setLineDash([line(2), line(4)]);
    ctx.beginPath();
    lane.center.map(px).forEach((p, i) => (i === 0 ? ctx.moveTo(p.x, p.y) : ctx.lineTo(p.x, p.y)));
    ctx.stroke();

    ctx.setLineDash([]);

    // Bank lanes end in the same goal as straight shots; their labels would collide.
    if (lane.kind === 'bank') {
      continue;
    }
    const target = lane.center[lane.center.length - 1]!;
    const before = lane.center[lane.center.length - 2]!;
    // On the path shortly before the target, away from the target rod's figures.
    labels.push({
                  value: `${formatNumber(lane.width / 10)} cm`,
                  at: px({
                           x: before.x + (target.x - before.x) * 0.8,
                           y: before.y + (target.y - before.y) * 0.8,
                         }),
                  color: colors.stroke,
                });
  }

  // Lanes from the best ball positions along the rod: outlined only and dashed, so they do not
  // mix with the lanes from where the ball is now.
  const best = lanes ? (result.positions?.best ?? []) : [];
  ctx.setLineDash([line(6), line(4)]);
  ctx.lineWidth = line(1.5);
  for (const position of best) {
    ctx.globalAlpha = position.rank === 0 ? 1 : ALTERNATIVE_ALPHA;
    ctx.strokeStyle = LANE_COLORS[position.kind].stroke;
    polygon(ctx, channel(position.lane, ballRadius).map(px));
    ctx.stroke();
  }
  ctx.globalAlpha = 1;
  ctx.setLineDash([]);

  // Stop projected axes at the inside of the raised rim. Keep the observation markers
  // separate so a tilted view cannot cut off a figure's status ring.
  ctx.save();
  polygon(
    ctx,
    tableCorners(profile).map((p) => projection.toImageAtHeight(p, profile.cabinet.wallHeight)),
  );
  ctx.clip();
  for (const observation of result.rods) {
    const {rod} = observation;
    const active = result.lanes?.rod.index === rod.index;
    ctx.strokeStyle = active ? toCss(colors[rod.team]) : 'rgba(220, 220, 220, 0.35)';
    ctx.lineWidth = line(active ? 4 : 1);
    const a = rodPx({x: rod.x, y: 0});
    const b = rodPx({x: rod.x, y: profile.width});
    // A raised rod is dashed, its figures hollow: they block nothing.
    if (observation.raised) {
      ctx.setLineDash([line(8), line(5)]);
    }
    ctx.beginPath();
    ctx.moveTo(a.x, a.y);
    ctx.lineTo(b.x, b.y);
    ctx.stroke();
    ctx.setLineDash([]);
  }
  ctx.restore();

  if (showDetectionCircles) {
    for (const observation of result.rods) {
      const { rod } = observation;
      observation.figures.forEach((y, i) => {
        const p = rodPx({ x: rod.x, y });
        const figureRadius = (profile.figureWidth / 2) * projection.pixelsPerMm({ x: rod.x, y });
        ctx.beginPath();
        ctx.arc(p.x, p.y, figureRadius, 0, Math.PI * 2);
        ctx.lineWidth = line(2);
        ctx.strokeStyle = 'white';
        if (observation.seen[i] && !observation.raised) {
          ctx.fillStyle = toCss(colors[rod.team]);
          ctx.fill();
        } else {
          ctx.setLineDash([line(4), line(3)]);
        }
        ctx.stroke();
        ctx.setLineDash([]);
      });
    }
  }

  // Ball trail and ball
  if (trail.length > 1) {
    ctx.strokeStyle = 'rgba(255, 159, 67, 0.7)';
    ctx.lineWidth = line(2);
    ctx.beginPath();
    trail.map(ballPx).forEach((p, i) => (i === 0 ? ctx.moveTo(p.x, p.y) : ctx.lineTo(p.x, p.y)));
    ctx.stroke();
  }
  // A confirmed alternative replaces a doubtful circle only in the overlay.
  const ball = result.ball && result.guess ? null : result.ball ?? result.tracked;
  if (ball) {
    const p = ballPx(ball);
    if (showDetectionCircles) {
      ctx.beginPath();
      ctx.arc(p.x, p.y, ballRadius * projection.pixelsPerMm(ball) + line(3), 0, Math.PI * 2);
      ctx.strokeStyle =
        result.ball || result.estimatedPin || result.coveredBall
          ? '#ff9f43'
          : 'rgba(255, 159, 67, 0.5)';
      ctx.lineWidth = line(3);
      if (!result.ball) {
        ctx.setLineDash([line(4), line(3)]);
      }
      ctx.stroke();
      ctx.setLineDash([]);
    }
    if (result.estimatedPin || result.coveredBall) {
      text(ctx, '≈', p, line(13), '#ffd089');
    }
  }
  if (result.guess) text(ctx, '≈', ballPx(result.guess), line(13), 'rgba(255, 208, 137, 0.6)');
  const numbers =
    lanes && ball && result.positions ? drawBestPositions(ctx, input, ball, line) : [];
  for (const {value, at, color} of separateLabels(ctx, labels, line(13))) {
    text(ctx, value, at, line(13), color);
  }
  for (const {value, at, color} of separateLabels(ctx, numbers, line(11))) {
    text(ctx, value, at, line(11), color);
  }
  ctx.restore();
}

/**
 * The way the figure at the ball can carry it (white line) and a ring for each best position with
 * an arrow from the ball. The heads-up display names the plays in the same colours; with several
 * options per play both carry the same numbers.
 */
function drawBestPositions(
  ctx: CanvasRenderingContext2D,
  input: OverlayInput,
  ball: Point,
  line: (width: number) => number,
): { value: string; at: Point; color: string }[] {
  const {result, projection, profile} = input;
  const analysis = result.positions!;
  const ballPx = (p: Point) => projection.ballToImage(p);
  const ballRadius = profile.ballDiameter / 2;
  const x = analysis.best[0]?.from.x ?? ball.x;

  const [lo, hi] = analysis.range.map((y) => ballPx({x, y}));
  ctx.strokeStyle = 'rgba(255, 255, 255, 0.55)';
  ctx.lineWidth = line(2);
  ctx.lineCap = 'round';
  ctx.beginPath();
  ctx.moveTo(lo!.x, lo!.y);
  ctx.lineTo(hi!.x, hi!.y);
  ctx.stroke();

  const numbered = analysis.best.some((position) => position.rank > 0);
  const numbers: { value: string; at: Point; color: string }[] = [];
  // Best ones last, so they lie on top.
  const order = [...analysis.best].sort((a, b) => b.rank - a.rank);
  for (const position of order) {
    const color = LANE_COLORS[position.kind].stroke;
    const to = ballPx(position.from);
    const from = ballPx({x, y: ball.y});
    const radius = ballRadius * projection.pixelsPerMm(position.from);
    ctx.globalAlpha = position.rank === 0 ? 1 : ALTERNATIVE_ALPHA;
    ctx.strokeStyle = color;
    ctx.lineWidth = line(position.rank === 0 ? 2.5 : 1.5);
    if (Math.hypot(to.x - from.x, to.y - from.y) > radius * 1.5) {
      arrow(ctx, from, to, radius, line(position.rank === 0 ? 9 : 6));
    }
    ctx.beginPath();
    ctx.arc(to.x, to.y, radius, 0, Math.PI * 2);
    ctx.stroke();
    ctx.globalAlpha = 1;
    const at = {x: to.x + radius + line(6), y: to.y - radius - line(2)};
    const value = LANE_CODES[position.kind] + (numbered ? position.rank + 1 : '');
    numbers.push({value, at, color});
  }
  ctx.lineCap = 'butt';
  // Drawn by the caller, apart from each other: the rings often lie close together.
  return numbers;
}

/** Line from `from` to the edge of the circle around `to`, with an arrow head. */
function arrow(
  ctx: CanvasRenderingContext2D,
  from: Point,
  to: Point,
  radius: number,
  head: number,
): void {
  const length = Math.hypot(to.x - from.x, to.y - from.y);
  const ux = (to.x - from.x) / length;
  const uy = (to.y - from.y) / length;
  const tip = {x: to.x - ux * radius, y: to.y - uy * radius};
  ctx.beginPath();
  ctx.moveTo(from.x, from.y);
  ctx.lineTo(tip.x, tip.y);
  ctx.moveTo(tip.x - ux * head - uy * head * 0.6, tip.y - uy * head + ux * head * 0.6);
  ctx.lineTo(tip.x, tip.y);
  ctx.lineTo(tip.x - ux * head + uy * head * 0.6, tip.y - uy * head - ux * head * 0.6);
  ctx.stroke();
}

/** All straight shots and passes, but only the widest bank shot per side wall to keep the view readable. */
function visibleLanes(lanes: Lane[]): Lane[] {
  const widestBank = new Map<number, Lane>();
  for (const lane of lanes) {
    if (lane.kind !== 'bank') {
      continue;
    }
    const wallY = lane.edges[0][1]!.y;
    const current = widestBank.get(wallY);
    if (!current || lane.width > current.width) {
      widestBank.set(wallY, lane);
    }
  }
  return [...lanes.filter((lane) => lane.kind !== 'bank'), ...widestBank.values()];
}

/**
 * Moves labels down until they no longer overlap earlier ones. From behind a goal the gaps sit
 * close together in the image and their labels would otherwise be drawn on top of each other.
 */
function separateLabels<T extends { value: string; at: Point }>(
  ctx: CanvasRenderingContext2D,
  labels: T[],
  size: number,
): T[] {
  ctx.font = `600 ${size}px system-ui, sans-serif`;
  const placed: { x: number; y: number; width: number }[] = [];
  return labels.map((label) => {
    const width = ctx.measureText(label.value).width + size * 0.5;
    let y = label.at.y;
    const overlaps = () =>
      placed.some(
        (p) => Math.abs(p.x - label.at.x) < (p.width + width) / 2 && Math.abs(p.y - y) < size * 1.2,
      );
    while (overlaps()) {
      y += size * 1.2;
    }
    placed.push({x: label.at.x, y, width});
    return {...label, at: {x: label.at.x, y}};
  });
}

/**
 * Shot channel in table coordinates: both boundary paths of the ball centre, each pushed one
 * ball radius outwards. Both start at the ball, so the channel is ball-wide there.
 */
function channel(lane: Lane, ballRadius: number): Point[] {
  const [a, b] = lane.edges;
  return [...offsetPath(a, b, ballRadius), ...offsetPath(b, a, ballRadius).reverse()];
}

/** Offsets a path sideways by `distance`, on the side facing away from `other` (same length). */
function offsetPath(path: Point[], other: Point[], distance: number): Point[] {
  const normals: Point[] = [];
  for (let i = 1; i < path.length; i++) {
    const p0 = path[i - 1]!;
    const p1 = path[i]!;
    const length = Math.hypot(p1.x - p0.x, p1.y - p0.y) || 1;
    let n = {x: -(p1.y - p0.y) / length, y: (p1.x - p0.x) / length};
    const q = other[i]!;
    if ((q.x - p1.x) * n.x + (q.y - p1.y) * n.y > 0) {
      n = {x: -n.x, y: -n.y};
    }
    normals.push(n);
  }
  return path.map((p, i) => {
    const before = normals[Math.max(0, i - 1)]!;
    const after = normals[Math.min(normals.length - 1, i)]!;
    // Mitre joint at a bounce point, limited so sharp angles do not shoot out.
    const mx = before.x + after.x;
    const my = before.y + after.y;
    const m = Math.hypot(mx, my) || 1;
    const scale = distance / Math.max(0.3, (mx * before.x + my * before.y) / m);
    return {x: p.x + (mx / m) * scale, y: p.y + (my / m) * scale};
  });
}

function polygon(ctx: CanvasRenderingContext2D, points: Point[]): void {
  ctx.beginPath();
  points.forEach((p, i) => (i === 0 ? ctx.moveTo(p.x, p.y) : ctx.lineTo(p.x, p.y)));
  ctx.closePath();
}

function text(
  ctx: CanvasRenderingContext2D,
  value: string,
  at: Point,
  size: number,
  color: string,
): void {
  ctx.font = `600 ${size}px system-ui, sans-serif`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.lineWidth = size / 4;
  ctx.strokeStyle = 'rgba(0, 0, 0, 0.7)';
  ctx.strokeText(value, at.x, at.y);
  ctx.fillStyle = color;
  ctx.fillText(value, at.x, at.y);
  ctx.textAlign = 'start';
}
