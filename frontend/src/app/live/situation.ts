import {colorDistance, type Rgb} from '../vision/color';
import type {FrameResult} from '../vision/frame-analyzer';
import type {Point} from '../vision/geometry';
import type {TableProfile, Team} from '../vision/table';

/** A game situation as the simulator can set it up: where rods, raised rods and ball are. */
export interface Situation {
  /** Per rod: shift of its figures from the middle position (mm). */
  offsets: number[];
  raised: boolean[];
  ball: Point | null;
  /** Rods none of whose figures was seen; they stand in the middle. */
  unknown: number[];
}

/**
 * The situation an analysed picture shows, e.g. a photo: each rod's shift is the mean distance of
 * its located figures from their middle positions. A rod none of whose figures was seen stays in
 * the middle.
 */
export function situationFrom(result: FrameResult, profile: TableProfile): Situation {
  const observed = profile.rods.map((rod) =>
                                      result.rods.find(
                                        (o) =>
                                          o.rod.index === rod.index &&
                                          o.figures.length === rod.figures.length &&
                                          o.seen.some(Boolean),
                                      ),
  );
  return {
    offsets: profile.rods.map((rod, i) => {
      const figures = observed[i]?.figures;
      if (!figures) {
        return 0;
      }
      const shift = figures.reduce((sum, y, k) => sum + y - rod.figures[k]!, 0) / figures.length;
      return Math.max(-rod.travel, Math.min(rod.travel, shift));
    }),
    raised: observed.map((o) => o?.raised ?? false),
    ball: result.ball ?? result.tracked ?? null,
    unknown: profile.rods.filter((_, i) => !observed[i]).map((rod) => rod.index),
  };
}

/** The same situation seen from the other end: rods, raised rods and ball turned round, teams swapped. */
export function turnedRound(situation: Situation, profile: TableProfile): Situation {
  const n = profile.rods.length;
  const ball = situation.ball;
  return {
    offsets: situation.offsets.map((_, i) => -(situation.offsets[n - 1 - i] ?? 0)),
    raised: situation.raised.map((_, i) => situation.raised[n - 1 - i] ?? false),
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
