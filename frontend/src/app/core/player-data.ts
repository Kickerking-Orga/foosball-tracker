import type {TrainingSession} from '../training/training';
import {
  mergeScoutingData,
  slicePositions,
  type PlayedPositions,
  type ScoutingData,
} from '../vision/scouting';
import type {Team} from '../vision/table';
import type {
  Game,
  GameData,
  GameLineup,
  GameSet,
  PlayerNote,
  ScoutedPlayer,
  ScoutingRecording,
} from './models';

/** Where a player stood in a game. */
export interface GameRole {
  team: Team;
  positions: PlayedPositions;
}

/** Everything the app holds about one player, as handed out on request (and before erasing). */
export interface PlayerExport {
  format: 'kicker-tracker-player';
  version: 1;
  exportedAt: string;
  player: Pick<ScoutedPlayer, 'id' | 'name' | 'position' | 'createdAt' | 'updatedAt'>;
  notes: Pick<PlayerNote, 'kind' | 'area' | 'text' | 'source' | 'gameId' | 'createdAt'>[];
  recordings: Pick<ScoutingRecording, 'id' | 'title' | 'team' | 'savedAt' | 'data'>[];
  /** Shared attempts without the other participant's identity or their private notes. */
  trainingSessions: (Omit<TrainingSession, 'playerId' | 'partnerId' | 'comment' | 'view'> & {
    role: 'player' | 'partner';
    comment?: string;
  })[];
  games: {
    id: string;
    title: string;
    playedAt: string;
    format: Game['format'];
    team: Team;
    positions: PlayedPositions;
    scoreHome: number;
    scoreAway: number;
    /** With sets, the score above counts the won ones. */
    sets?: GameSet[];
    /** Only the counts of the rods the player played, not those of the others. */
    counts: ScoutingData;
    markers: { time: number; label: string }[];
  }[];
}

const SLOTS: Record<Team, { attack: keyof GameLineup; defense: keyof GameLineup }> = {
  home: {attack: 'homeAttackId', defense: 'homeDefenseId'},
  away: {attack: 'awayAttackId', defense: 'awayDefenseId'},
};

/** A game with its lineup and counts. */
type GameWithData = GameLineup & { data: GameData };

/** A stretch of a game with the lineup and the counts of that stretch. */
export interface GamePart {
  /** Stream time it began (s); -Infinity for a game without position swaps. */
  from: number;
  lineup: GameLineup;
  teams: Record<Team, ScoutingData>;
}

/** What a player did in one stretch of a game. */
export interface PlayerShare extends GameRole {
  /** The counts of the player's own rods (see `slicePositions`). */
  own: ScoutingData;
  /** The other team's counts, e.g. the shots the player had to defend. */
  opponent: ScoutingData;
}

/** Team and rods of a player in a lineup, or null if it does not have them. */
export function roleIn(lineup: GameLineup, playerId: string): GameRole | null {
  for (const team of ['home', 'away'] as const) {
    const attack = lineup[SLOTS[team].attack] === playerId;
    const defense = lineup[SLOTS[team].defense] === playerId;
    if (attack || defense) {
      return {team, positions: {attack, defense}};
    }
  }
  return null;
}

/**
 * Team and rods of a player in a game, or null if they did not play in it. After a position swap
 * a player has played both positions.
 */
export function gameRole(
  game: GameLineup & { data?: GameData },
  playerId: string,
): GameRole | null {
  const lineups = game.data ? gameParts(game as GameWithData).map((p) => p.lineup) : [game];
  let team: Team | null = null;
  let attack = false;
  let defense = false;
  for (const lineup of lineups) {
    const found = roleIn(lineup, playerId);
    if (!found) {
      continue;
    }
    team = found.team;
    attack ||= found.positions.attack;
    defense ||= found.positions.defense;
  }
  return team ? {team, positions: {attack, defense}} : null;
}

/** The stretches of a game between position swaps, or the whole game as one. */
export function gameParts(game: GameWithData): GamePart[] {
  const segments = game.data.segments ?? [];
  if (segments.length === 0) {
    return [{from: -Infinity, lineup: game, teams: game.data.teams}];
  }
  return segments.map((s) => ({
    from: s.from,
    lineup: swappedLineup(game, s.swapped),
    teams: s.teams,
  }));
}

/** The lineup at a stream time: that of the stretch it falls into. */
export function lineupAt(game: GameWithData, time: number): GameLineup {
  const parts = gameParts(game);
  return [...parts].reverse().find((part) => part.from <= time)?.lineup ?? parts[0]!.lineup;
}

/** The lineup with attack and defence exchanged in the given teams. */
export function swappedLineup(lineup: GameLineup, teams: readonly Team[]): GameLineup {
  const result: GameLineup = {
    homeAttackId: lineup.homeAttackId,
    homeDefenseId: lineup.homeDefenseId,
    awayAttackId: lineup.awayAttackId,
    awayDefenseId: lineup.awayDefenseId,
  };
  for (const team of teams) {
    const {attack, defense} = SLOTS[team];
    result[attack] = lineup[defense];
    result[defense] = lineup[attack];
  }
  return result;
}

/** A player's part in a game, one share per stretch they played in. */
export function playerShares(game: GameWithData, playerId: string): PlayerShare[] {
  return gameParts(game).flatMap((part) => {
    const role = roleIn(part.lineup, playerId);
    if (!role) {
      return [];
    }
    const other = role.team === 'home' ? 'away' : 'home';
    return [
      {
        ...role,
        own: slicePositions(part.teams[role.team], role.positions),
        opponent: part.teams[other],
      },
    ];
  });
}

/**
 * A player's counts of a game added up over its stretches, and the other team's counts of the
 * stretches the player defended in (null if never).
 */
export function playerCounts(
  game: GameWithData,
  playerId: string,
): { own: ScoutingData; opponent: ScoutingData | null } | null {
  const shares = playerShares(game, playerId);
  const own = mergeScoutingData(shares.map((s) => s.own));
  if (!own) {
    return null;
  }
  return {
    own,
    opponent: mergeScoutingData(shares.filter((s) => s.positions.defense).map((s) => s.opponent)),
  };
}

/**
 * The data about one player: their notes, recordings and, of every game they played, only what
 * concerns them – the counts of their rods and the moments marked for them.
 */
export function playerExport(
  player: ScoutedPlayer,
  recordings: ScoutingRecording[],
  games: Game[],
  notes: PlayerNote[],
  exportedAt: string,
  trainingSessions: TrainingSession[] = [],
): PlayerExport {
  const own = <T extends { deleted: boolean }>(items: T[], ofPlayer: (item: T) => boolean) =>
    items.filter((item) => !item.deleted && ofPlayer(item));
  return {
    format: 'kicker-tracker-player',
    version: 1,
    exportedAt,
    player: {
      id: player.id,
      name: player.name,
      position: player.position,
      createdAt: player.createdAt,
      updatedAt: player.updatedAt,
    },
    notes: own(notes, (n) => n.playerId === player.id).map(
      ({kind, area, text, source, gameId, createdAt}) => ({
        kind,
        area,
        text,
        source,
        gameId,
        createdAt,
      }),
    ),
    recordings: own(recordings, (r) => r.playerId === player.id).map(
      ({id, title, team, savedAt, data}) => ({id, title, team, savedAt, data}),
    ),
    trainingSessions: trainingSessions
      .filter((s) => s.playerId === player.id || s.partnerId === player.id)
      .map(({playerId, partnerId, comment, view, ...session}) =>
        playerId === player.id
          ? {...session, role: 'player', comment}
          : {...session, role: 'partner'},
      ),
    games: own(games, () => true).flatMap((game) => {
      const role = gameRole(game, player.id);
      const markers = (game.data.markers ?? []).filter((m) => m.playerId === player.id);
      if (!role && markers.length === 0) {
        return [];
      }
      const team = role?.team ?? markers[0]!.team ?? 'home';
      const positions = role?.positions ?? {attack: false, defense: false};
      return [
        {
          id: game.id,
          title: game.title,
          playedAt: game.playedAt,
          format: game.format,
          team,
          positions,
          scoreHome: game.scoreHome,
          scoreAway: game.scoreAway,
          sets: game.data.sets,
          counts:
            playerCounts(game, player.id)?.own ?? slicePositions(game.data.teams[team], positions),
          markers: markers.map(({time, label}) => ({time, label})),
        },
      ];
    }),
  };
}

/**
 * The game without the player: their positions become open and the moments marked for them go.
 * Score and counts stay, they no longer point to anyone. Null if the game never mentioned them.
 */
export function withoutPlayer<T extends Game>(game: T, playerId: string): T | null {
  const lineup: Partial<GameLineup> = {};
  for (const slots of Object.values(SLOTS)) {
    for (const slot of [slots.attack, slots.defense]) {
      if (game[slot] === playerId) {
        lineup[slot] = null;
      }
    }
  }
  const markers = game.data.markers ?? [];
  const kept = markers.filter((m) => m.playerId !== playerId);
  if (Object.keys(lineup).length === 0 && kept.length === markers.length) {
    return null;
  }
  return {
    ...game,
    ...lineup,
    data: game.data.markers ? {...game.data, markers: kept} : game.data,
  };
}
