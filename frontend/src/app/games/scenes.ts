import { formatNumber } from '../core/format';
import type { Game, GameLineup } from '../core/models';
import { gameParts } from '../core/player-data';
import { playerZone, type Drill } from '../training/training';
import {
  confirmedMidfieldPass,
  confirmedPass,
  isAttackShot,
  PASS_LINE_LABELS,
  ZONE_LABELS,
  type GoalieEvent,
  type OpeningEvent,
  type PassRecord,
  type ScoutingData,
  type ShotRecord,
  type Zone,
} from '../vision/scouting';
import { ROD_NAMES, type RodRole, type Team } from '../vision/table';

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
  practice?: { drill: Drill; partner?: string | null; target?: Zone; line?: PassRecord['line'] };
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
  // A slow goal can be confirmed without any recognisable shot.
  for (const goal of game.data.goals ?? []) {
    if (
      !scenes.some(
        (s) => s.kind === 'goal' && s.team === goal.team && Math.abs(s.time - goal.time) < 1.5,
      )
    ) {
      scenes.push({
        gameId: game.id,
        time: goal.time,
        team: goal.team,
        kind: 'goal',
        playerId: null,
        label: 'Tor · Abschuss unklar',
      });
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
      practice:
        isAttackShot(shot) && !shot.estimated
          ? { drill: 'shot', target: playerZone(shot.zone) ?? undefined }
          : undefined,
    });
  }
  for (const pass of data.passes) {
    if (pass.time === undefined) {
      continue;
    }
    const defender = pass.fromRod === 'defense' && confirmedPass(pass);
    const drill = confirmedMidfieldPass(pass)
      ? '5-3'
      : defender && pass.targetRod === 'midfield'
        ? '2-5'
        : defender && pass.targetRod === 'attack'
          ? '2-3'
          : null;
    const playerId = playerAt(lineup, team, pass.fromRod ?? 'midfield');
    const receiver = playerAt(lineup, team, 'attack');
    scenes.push({
      gameId,
      time: pass.time,
      kind: 'pass',
      team,
      playerId,
      label: passLabel(pass),
      practice: drill
        ? { drill, line: pass.line, partner: receiver === playerId ? null : receiver }
        : undefined,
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
  const details = (shot.defence ?? []).map((d) => {
    const rhythm = d.interval ? ' · Wechsel etwa alle ' + formatNumber(d.interval, 2) + ' s' : '';
    const coverage = d.coversLine ? ' · Fuß auf geschätzter Schusslinie' : '';
    return (
      ROD_NAMES[d.role] +
      ' vor Abschuss ' +
      formatNumber(d.range / 10) +
      ' cm Hub · ' +
      d.reversals +
      ' Richtungswechsel' +
      rhythm +
      coverage
    );
  });
  const defence = details.length ? ' · ' + details.join(' · ') : '';
  return `${shot.scored ? 'Tor' : 'Schuss'} ${ROD_NAMES[role]} · ${zoneLabel(shot.zone)} · ${formatNumber(shot.speedKmh)} km/h${hold}${defence}`;
}

const PASS_RODS: Record<RodRole, string> = {
  goalie: 'Torwart',
  defense: '2',
  midfield: '5',
  attack: '3',
};

function passOutcome(pass: PassRecord): string {
  if (pass.success) return 'angekommen';
  if (pass.outcome === 'unseen') return 'Annahme unklar';
  const rod = pass.receivedBy ? ROD_NAMES[pass.receivedBy] : '';
  if (pass.returnedFromAttack) return 'kurz an der 3er, dann an der gegnerischen ' + rod;
  if (pass.outcome === 'blocked') {
    return pass.fromRod === 'midfield'
      ? 'an der gegnerischen 5er geblockt · Ball im Mittelfeld'
      : 'geblockt · Ball zwischen den Reihen';
  }
  if (pass.outcome === 'recovered') return 'geblockt · zurück an der eigenen ' + rod;
  if (pass.outcome === 'intercepted') return 'abgefangen von der gegnerischen ' + rod;
  return 'nicht angekommen';
}

export function passLabel(pass: PassRecord): string {
  const from = PASS_RODS[pass.fromRod ?? 'midfield'];
  const target = PASS_RODS[pass.targetRod ?? 'attack'];
  const route = `Pass ${from} → ${target}`;
  if (pass.inferred) return `Möglicher ${route} · ${passOutcome(pass)} · Flugbahn unklar`;
  // A blocked attempt has no observed landing zone at the intended row.
  const zone = pass.success ? ' ' + ZONE_LABELS[pass.zone] : '';
  return `${route} ${PASS_LINE_LABELS[pass.line]}${zone} · ${passOutcome(pass)}`;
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
