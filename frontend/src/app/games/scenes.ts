import {formatNumber} from '../core/format';
import type {Game, GameLineup} from '../core/models';
import {gameParts} from '../core/player-data';
import {
  PASS_LINE_LABELS,
  ZONE_LABELS,
  type GoalieEvent,
  type OpeningEvent,
  type PassRecord,
  type ScoutingData,
  type ShotRecord,
  type Zone,
} from '../vision/scouting';
import {ROD_NAMES, type RodRole, type Team} from '../vision/table';

/** Shorter openings of a gap are no real chance; they are counted but not listed (s). */
export const MIN_OPENING = 0.3;

export type SceneKind = 'goal' | 'shot' | 'pass' | 'opening' | 'goalie' | 'marker';

/** A moment of a game worth looking at again. */
export interface Scene {
  gameId: string;
  /** Stream time (s). */
  time: number;
  kind: SceneKind;
  team: Team | null;
  /** The player it is about, from the lineup; null if the position was open. */
  playerId: string | null;
  label: string;
}

export const SCENE_KIND_LABELS: Record<SceneKind, string> = {
  goal: 'Tore',
  shot: 'Schüsse',
  pass: 'Pässe',
  opening: 'Lücken',
  goalie: 'Torwart',
  marker: 'Markierungen',
};

const zoneLabel = (zone: Zone | null) => (zone ? ZONE_LABELS[zone] : 'daneben');

/** Player of a team at a rod: 5-man and 3-man rod are the striker's, goalie and 2-man rod the defender's. */
export function playerAt(lineup: GameLineup, team: Team, role: RodRole): string | null {
  const front = role === 'attack' || role === 'midfield';
  if (team === 'home') {
    return front ? lineup.homeAttackId : lineup.homeDefenseId;
  }
  return front ? lineup.awayAttackId : lineup.awayDefenseId;
}

/**
 * Every moment of a game with a time, in order; after a position swap with the players of that
 * stretch. Older games without times have none.
 */
export function gameScenes(game: Game): Scene[] {
  const scenes: Scene[] = [];
  for (const part of gameParts(game)) {
    for (const team of ['home', 'away'] as const) {
      scenes.push(...teamScenes(game.id, part.lineup, team, part.teams[team]));
    }
  }
  for (const marker of game.data.markers ?? []) {
    scenes.push({
                  gameId: game.id,
                  time: marker.time,
                  kind: 'marker',
                  team: marker.team,
                  playerId: marker.playerId,
                  label: marker.label,
                });
  }
  return scenes.sort((a, b) => a.time - b.time);
}

/** Shots, passes, gaps and goalie runs of one team; goals are the shots that went in. */
export function teamScenes(
  gameId: string,
  lineup: GameLineup,
  team: Team,
  data: ScoutingData,
): Scene[] {
  const scenes: Scene[] = [];
  for (const shot of data.shots ?? []) {
    if (shot.time === undefined) {
      continue;
    }
    scenes.push({
                  gameId,
                  time: shot.time,
                  kind: shot.scored ? 'goal' : 'shot',
                  team,
                  playerId: playerAt(lineup, team, shot.role ?? 'attack'),
                  label: shotLabel(shot),
                });
  }
  for (const pass of data.passes) {
    if (pass.time === undefined) {
      continue;
    }
    scenes.push({
                  gameId,
                  time: pass.time,
                  kind: 'pass',
                  team,
                  playerId: playerAt(lineup, team, 'midfield'),
                  label: passLabel(pass),
                });
  }
  for (const opening of data.openingEvents ?? []) {
    if (opening.duration < MIN_OPENING) {
      continue;
    }
    scenes.push({
                  gameId,
                  time: opening.time,
                  kind: 'opening',
                  team,
                  playerId: playerAt(lineup, team, 'goalie'),
                  label: openingLabel(opening),
                });
  }
  for (const run of data.goalieRuns ?? []) {
    scenes.push({
                  gameId,
                  time: run.time,
                  kind: 'goalie',
                  team,
                  playerId: playerAt(lineup, team, 'goalie'),
                  label: goalieLabel(run),
                });
  }
  return scenes;
}

export function shotLabel(shot: ShotRecord): string {
  const role = shot.role ?? 'attack';
  const hold = shot.hold === undefined ? '' : ` · nach ${formatNumber(shot.hold)} s`;
  return `${shot.scored ? 'Tor' : 'Schuss'} ${ROD_NAMES[role]} · ${zoneLabel(shot.zone)} · ${formatNumber(shot.speedKmh)} km/h${hold}`;
}

export function passLabel(pass: PassRecord): string {
  const result = pass.success ? 'angekommen' : 'verloren';
  return `Pass 5 → 3 ${PASS_LINE_LABELS[pass.line]} ${ZONE_LABELS[pass.zone]} · ${result}`;
}

export function openingLabel(opening: OpeningEvent): string {
  return `Lücke ${ZONE_LABELS[opening.zone]} offen · ${formatNumber(opening.duration)} s`;
}

/** A goalie stop ("far") or run ("middle>far>middle"). */
export function goalieLabel(event: GoalieEvent): string {
  const zones = event.key.split('>').map((z) => ZONE_LABELS[z as Zone]);
  return zones.length > 1 ? `Torwart ${zones.join(' → ')}` : `Torwart steht ${zones[0]}`;
}

/** "12:34": time in the video, or since the start of the observation in a live game. */
export function sceneClock(game: Game, time: number): string {
  const video = game.data.video;
  const seconds = Math.max(
    0,
    Math.floor(video ? time * video.slowMotion : time - (game.data.start ?? 0)),
  );
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`;
}
