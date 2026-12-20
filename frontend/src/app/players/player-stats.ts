import type {Game} from '../core/models';
import {playerCounts} from '../core/player-data';
import {
  isAttackShot,
  confirmedMidfieldPass,
  scoutingReport,
  type ScoutingData,
  type ShotRecord,
  type Zone,
} from '../vision/scouting';
import type {ShotStyle} from '../vision/shot-style';
import type {TableProfile} from '../vision/table';

/** Rating everybody starts with, and how much one game can move it. */
export const START_RATING = 1500;
const RATING_K = 24;

/** Key figures of a player, from one game or from all data. Null where nothing was seen. */
export interface PlayerFigures {
  /** Goals per shot of the 3-man rod. */
  goalRate: number | null;
  shots: number;
  /** Mean speed of the 3-man rod's shots (km/h). */
  kmh: number | null;
  /** Mean waiting time at the 3-man rod before a shot (s). */
  holdShot: number | null;
  /** Passes 5 → 3 that arrived. */
  passRate: number | null;
  passes: number;
  /** Mean waiting time at the 5-man rod before a pass (s). */
  holdPass: number | null;
  /** Mean share of the time the straight lines past goalie and 2-man rod were open. */
  openShare: number | null;
  /** Goals per shot of the other team, for a defender. */
  concededRate: number | null;
}

export interface GameFigures extends PlayerFigures {
  game: Game;
  /** Rating after this game. */
  rating: number | null;
}

/**
 * Elo-like rating from the results of all games, oldest first: a team counts with the mean
 * rating of its players, and each player of a team gains or loses the same amount.
 */
export function ratings(
  games: Game[],
): Map<string, { rating: number; history: { gameId: string; rating: number }[] }> {
  const result = new Map<
    string,
    { rating: number; history: { gameId: string; rating: number }[] }
  >();
  const rating = (id: string) => result.get(id)?.rating ?? START_RATING;
  for (const game of [...games].sort((a, b) => a.playedAt.localeCompare(b.playedAt))) {
    const home = unique([game.homeAttackId, game.homeDefenseId]);
    const away = unique([game.awayAttackId, game.awayDefenseId]);
    if (home.length === 0 || away.length === 0) {
      continue;
    }
    const mean = (ids: string[]) => ids.reduce((sum, id) => sum + rating(id), 0) / ids.length;
    const expected = 1 / (1 + 10 ** ((mean(away) - mean(home)) / 400));
    const score = game.scoreHome > game.scoreAway ? 1 : game.scoreHome < game.scoreAway ? 0 : 0.5;
    const delta = RATING_K * (score - expected);
    for (const [ids, sign] of [
      [home, 1],
      [away, -1],
    ] as const) {
      for (const id of ids) {
        const entry = result.get(id) ?? {rating: START_RATING, history: []};
        entry.rating += sign * delta;
        entry.history.push({gameId: game.id, rating: entry.rating});
        result.set(id, entry);
      }
    }
  }
  return result;
}

/** Key figures from the counts of the rods a player played and the other team's counts. */
export function figures(
  data: ScoutingData,
  opponent: ScoutingData | null,
  profile: TableProfile,
): PlayerFigures {
  const report = scoutingReport(data, profile);
  const front = (data.shots ?? []).filter(isAttackShot);
  const against = opponent?.shots ?? [];
  const goals = (shots: ShotRecord[]) => shots.filter((s) => s.scored).length;
  return {
    goalRate: front.length > 0 ? goals(front) / front.length : null,
    shots: front.length,
    kmh: report.avgKmh,
    holdShot: report.avgHoldShot,
    passRate:
      report.passes > 0
      ? data.passes.filter((p) => confirmedMidfieldPass(p) && p.success).length / report.passes
      : null,
    passes: report.passes,
    holdPass: report.avgHoldPass,
    openShare:
      data.seconds > 0 ? report.open.reduce((a, o) => a + o.share, 0) / report.open.length : null,
    concededRate: against.length > 0 ? goals(against) / against.length : null,
  };
}

/** A player's figures game by game, oldest first, with the rating after each game. */
export function gameFigures(playerId: string, games: Game[], profile: TableProfile): GameFigures[] {
  const history = ratings(games).get(playerId)?.history ?? [];
  return [...games]
    .sort((a, b) => a.playedAt.localeCompare(b.playedAt))
    .flatMap((game) => {
      const counts = playerCounts(game, playerId);
      if (!counts) {
        return [];
      }
      const {own, opponent} = counts;
      return [
        {
          ...figures(own, opponent, profile),
          game,
          rating: history.find((h) => h.gameId === game.id)?.rating ?? null,
        },
      ];
    });
}

export type ShotLine = ShotStyle['line'];

/** Shots against a defender by third of the goal (null = wide) and line: how many went in. */
export function savesMap(
  shots: ShotRecord[],
): { zone: Zone | null; line: ShotLine; shots: number; goals: number }[] {
  const zones: (Zone | null)[] = ['near', 'middle', 'far', null];
  const lines: ShotLine[] = ['straight', 'angled', 'bank'];
  return zones.flatMap((zone) =>
                         lines.map((line) => {
                           const list = shots.filter((s) => s.zone === zone && s.line === line);
                           return {zone, line, shots: list.length, goals: list.filter((s) => s.scored).length};
                         }),
  );
}

function unique(ids: (string | null)[]): string[] {
  return [...new Set(ids.filter((id): id is string => id !== null))];
}
