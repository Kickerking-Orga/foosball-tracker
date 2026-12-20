import type { Game, GameFormat } from '../core/models';
import { gameParts, roleIn } from '../core/player-data';
import type { ScoutingData } from '../vision/scouting';
import { attemptsFor, summary, type TrainingSession } from './training';

interface Match {
  game: Game;
  teams: ScoutingData[];
}

function period(matches: Match[], session: TrainingSession) {
  const attempts = matches.flatMap((match) =>
    match.teams.flatMap((data) => attemptsFor(data, session, 1, false)),
  );
  return {
    games: matches.map((match) => match.game),
    // Random cues have no equivalent in a match. Show conversion, never a made-up target.
    ...summary(
      session.randomTargets
        ? attempts.map((a) => ({ ...a, result: a.goal ? 'hit' : 'missed' }))
        : attempts,
    ),
  };
}

/**
 * Select by the role played, before looking at attempts. Games with no attempts
 * still belong to the window. A trained duo must play together in the same order.
 */
export function transfer(session: TrainingSession, games: Game[]) {
  const { playerId, partnerId, drill } = session;
  const participant = playerId ?? partnerId;
  if (!participant) return [];
  const start = Date.parse(session.date);
  // An unassigned passer leaves only the receiver to match on the front rods.
  const fromBack = playerId && (drill === '2-5' || drill === '2-3');
  const byFormat: Record<GameFormat, Match[]> = { '1v1': [], '2v2': [] };
  for (const game of games) {
    if (game.deleted || (partnerId && game.format !== '2v2')) continue;
    const eligible = gameParts(game).flatMap(({ lineup, teams }) => {
      const role = roleIn(lineup, participant);
      if (!role || !(fromBack ? role.positions.defense : role.positions.attack)) return [];
      if (playerId && partnerId) {
        const partner = roleIn(lineup, partnerId);
        if (!partner?.positions.attack || partner.team !== role.team) return [];
      }
      return [teams[role.team]];
    });
    if (eligible.length) byFormat[game.format].push({ game, teams: eligible });
  }

  return (['1v1', '2v2'] as const).flatMap((format) => {
    const matches = byFormat[format].sort(
      (a, b) => Date.parse(a.game.playedAt) - Date.parse(b.game.playedAt),
    );
    const before = matches.filter((m) => Date.parse(m.game.playedAt) < start).slice(-3);
    const after = matches.filter((m) => Date.parse(m.game.playedAt) > start).slice(0, 3);
    return before.length || after.length
      ? [{ format, before: period(before, session), after: period(after, session) }]
      : [];
  });
}
