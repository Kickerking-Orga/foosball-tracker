import {colorDistance, type Rgb} from '../vision/color';
import type {FrameResult} from '../vision/frame-analyzer';
import type {Point} from '../vision/geometry';
import type {TableProfile, Team} from '../vision/table';
import {tilt} from './simulator-camera';

/** Detection and the video index use forward relative to the team. The
 * renderer instead turns the head around the world-space rod axis. */
export function observedTilt(row: FrameResult['rods'][number]): number {
  return row.tilt === undefined
    ? tilt(row.rod, !!row.raised, row.raisedForward)
    : row.tilt && row.tilt * tilt(row.rod, true, true);
}

/** A game situation as the simulator can set it up: where rods, raised rods and ball are. */
export interface Situation {
  /** Per rod: shift of its figures from the middle position (mm). */
  offsets: number[];
  raised: boolean[];
  /** A raised foot can point towards either goal. The default is towards its own goal. */
  raisedForward?: boolean[];
  /** Display interpolation in quarter turns. Positive turns the head towards +x. */
  tilts?: number[];
  /** A figure on this rod has image-supported contact with the ball. */
  heldRod?: number;
  ball: Point | null;
  /** The ball is out of sight. Its position is calculated and drawn half transparent. */
  estimated?: boolean;
  /** Rods none of whose figures was seen; centred in photos, last known position in live mode. */
  unknown: number[];
}

/**
 * The situation an analysed picture shows, e.g. a photo: each rod's shift is the mean distance of
 * its located figures from their middle positions. In live mode keep the analyser's remembered
 * rod positions through occlusions. Never turn a predicted trajectory into a visible ball.
 */
export function situationFrom(
  result: FrameResult,
  profile: TableProfile,
  mode: 'photo' | 'live' = 'photo',
): Situation {
  const observed = profile.rods.map((rod) =>
    result.rods.find(
      (o) =>
        o.rod.index === rod.index &&
        o.figures.length === rod.figures.length &&
        (mode === 'live' || o.seen.some(Boolean)),
    ),
  );
  // Visible edges of a covered ball are evidence. A plain tracker prediction is invisible live.
  const correction = result.ball && result.guess;
  const ball = result.goal
    ? null
    : (correction ??
      result.ball ??
      (mode === 'photo' || result.estimatedPin || result.coveredBall ? result.tracked : null) ??
      result.guess ??
      null);
  const holding = ball && !correction ? result.holding : undefined;
  const raised = observed.map((o, i) => i !== holding?.rod && !!o?.raised);
  const raisedForward = observed.map((o, i) => i !== holding?.rod && !!o?.raisedForward);
  return {
    offsets: profile.rods.map((rod, i) => {
      const figures = observed[i]?.figures;
      if (!figures) {
        return 0;
      }
      const shift = figures.reduce((sum, y, k) => sum + y - rod.figures[k]!, 0) / figures.length;
      return Math.max(-rod.travel, Math.min(rod.travel, shift));
    }),
    raised,
    raisedForward,
    heldRod: holding?.rod,
    tilts: observed.map((row, i) =>
      holding?.rod === i ? holding.tilt : row ? observedTilt(row) : 0,
    ),
    ball,
    estimated: !!ball && (!!result.reconstructed || ball === result.guess),
    unknown: profile.rods
      .filter((_, i) => !observed[i]?.seen.some(Boolean))
      .map((rod) => rod.index),
  };
}

/** The same situation seen from the other end: rods, raised rods and ball turned round, teams swapped. */
export function turnedRound(situation: Situation, profile: TableProfile): Situation {
  const n = profile.rods.length;
  const ball = situation.ball;
  return {
    offsets: situation.offsets.map((_, i) => -(situation.offsets[n - 1 - i] ?? 0)),
    raised: situation.raised.map((_, i) => situation.raised[n - 1 - i] ?? false),
    raisedForward: situation.raisedForward?.slice().reverse(),
    tilts: situation.tilts?.map((v) => -v).reverse(),
    heldRod: situation.heldRod === undefined ? undefined : n - 1 - situation.heldRod,
    ball: ball && {x: profile.length - ball.x, y: profile.width - ball.y},
    unknown: situation.unknown.map((index) => n - 1 - index),
  };
}

/**
 * Which team was "home" in a picture depends on how it was calibrated. Turned round if the
 * picture's teams look more like the simulator's teams the other way round, so a photo's green
 * team stays green.
 */
export function inSimulatorColors(
  situation: Situation,
  picture: Record<Team, Rgb>,
  simulator: Record<Team, Rgb>,
  profile: TableProfile,
): Situation {
  const distance = (a: Rgb, b: Rgb) => colorDistance(a.r, a.g, a.b, b);
  const same = distance(picture.home, simulator.home) + distance(picture.away, simulator.away);
  const swapped = distance(picture.home, simulator.away) + distance(picture.away, simulator.home);
  return swapped < same ? turnedRound(situation, profile) : situation;
}
