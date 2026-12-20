import type { ScanRequest } from '../live/goal-chapters';
import type { TableAppearance } from '../live/table-styles';
import {
  confirmedPass,
  isAttackShot,
  PASS_LINE_LABELS,
  ZONE_LABELS,
  ZONES,
} from '../vision/scouting';
import type { Team } from '../vision/table';
import type { PassLine, ScoutingData, Zone } from '../vision/scouting';

export const DRILLS = {
  '5-3': 'Pass 5 → 3',
  '2-5': 'Pass 2 → 5',
  '2-3': 'Pass 2 → 3',
  shot: 'Zielschießen von der 3',
} as const;
export type Drill = keyof typeof DRILLS;
export const DEFENCES = { none: 'Ohne Deckung', fixed: 'Feste Deckung', active: 'Aktive Deckung' };
export const RESULTS = {
  received: 'Angenommen',
  blocked: 'Geblockt',
  recovered: 'Zurückgewonnen',
  intercepted: 'Gegner übernimmt',
  bounced: 'Annahme versprungen',
  missed: 'Verfehlt',
  hit: 'Ziel getroffen',
  unknown: 'Offen',
};
export type Outcome = keyof typeof RESULTS;
export interface Attempt {
  /** Media seconds, independent of playback speed. */
  time: number;
  result: Outcome;
  line?: PassLine;
  zone?: Zone | null;
  /** Requested third as seen by the shooter. The measured direction stays in zone. */
  target?: Zone;
  goal?: boolean;
  manual?: boolean;
}
export interface TrainingConfig {
  playerId: string | null;
  partnerId: string | null;
  team: Team;
  drill: Drill;
  defence: keyof typeof DEFENCES;
  target: Zone;
  randomTargets?: boolean;
  count: number;
  table: string;
}
export type TrainingView = Pick<
  ScanRequest,
  'calibration' | 'width' | 'height' | 'profile' | 'factor'
> & {
  appearance: TableAppearance;
};
export interface TrainingSession extends TrainingConfig {
  /** Media times when a new target was shown. Independent of which shots were detected. */
  cues?: TargetCue[];
  view?: TrainingView;
  id: string;
  date: string;
  source: 'camera' | 'stream' | 'file' | 'simulator';
  attempts: Attempt[];
  comment: string;
  duration: number;
  start: number;
  scanned: boolean;
  /** Decoded images in the recorded series. Absent for imports and unscanned takes. */
  recordedFrames?: number;
  hasVideo: boolean;
}

/** Mean over wall time includes interruptions even if the device advertised 60 fps. */
export function recordingRate(s: TrainingSession): number | null {
  return s.scanned && s.source !== 'file' && s.recordedFrames && s.duration >= 2
    ? Math.max(1, Math.round(s.recordedFrames / s.duration))
    : null;
}

export function configOf(s: TrainingConfig): TrainingConfig {
  const { playerId, partnerId, team, drill, defence, target, count, table } = s;
  const config: TrainingConfig = {
    playerId,
    partnerId,
    team,
    drill,
    defence,
    target,
    count,
    table,
  };
  if (drill === 'shot' && s.randomTargets) config.randomTargets = true;
  return config;
}

export interface TargetCue {
  time: number;
  target: Zone;
}

/** No immediate repetition so a change is visible even with sound disabled. */
export function randomTarget(previous?: Zone): Zone {
  const available = ZONES.filter((zone) => zone !== previous);
  return available[Math.floor(Math.random() * available.length)]!;
}

/** Match by release time, never by ordinal. Skipped cues or missing detections are allowed. */
export function targetAt(cues: TargetCue[] | undefined, time: number): Zone | undefined {
  if (!cues) return undefined;
  let low = 0;
  let high = cues.length;
  while (low < high) {
    const mid = Math.floor((low + high) / 2);
    if (cues[mid]!.time <= time) low = mid + 1;
    else high = mid;
  }
  return cues[low - 1]?.target;
}

export function directionResult(target: Zone | undefined, zone: Attempt['zone']): Outcome {
  if (!target || zone === undefined) return 'unknown';
  return target === zone ? 'hit' : 'missed';
}

/** Scouting reports describe the opponent from the observer's side of the table. */
export function playerZone(zone: Zone | null): Zone | null {
  return zone === 'near' ? 'far' : zone === 'far' ? 'near' : zone;
}

export function attemptsFor(
  data: ScoutingData,
  config: TrainingConfig & Pick<TrainingSession, 'cues'>,
  factor = 1,
  prescribed = true,
): Attempt[] {
  const result: Attempt[] = [];
  if (config.drill === 'shot') {
    for (const shot of data.shots ?? []) {
      if (!isAttackShot(shot) || shot.time === undefined) continue;
      const zone = playerZone(shot.zone);
      const time = shot.time * factor;
      const target = config.randomTargets
        ? prescribed
          ? targetAt(config.cues, time)
          : undefined
        : config.target;
      result.push({
        time,
        zone,
        target,
        line: shot.line,
        goal: shot.scored,
        result: directionResult(target, zone),
      });
    }
  } else {
    const from = config.drill === '5-3' ? 'midfield' : 'defense';
    const target = config.drill === '2-5' ? 'midfield' : 'attack';
    for (const pass of data.passes) {
      if ((pass.fromRod ?? 'midfield') !== from || pass.time === undefined) continue;
      const correct = (pass.targetRod ?? 'attack') === target;
      // A defender's early block may be assigned the nearest rod by scouting.
      // Only a prescribed drill tells us which row the player intended to reach.
      if (!correct && !prescribed) continue;
      let outcome: Outcome = 'unknown';
      if (confirmedPass(pass)) {
        if (pass.success) outcome = correct ? 'received' : 'missed';
        else if (pass.returnedFromAttack && target === 'attack') outcome = 'bounced';
        else if (
          pass.outcome === 'blocked' ||
          pass.outcome === 'intercepted' ||
          pass.outcome === 'recovered'
        )
          outcome = pass.outcome;
        else outcome = 'missed';
      }
      result.push({
        time: pass.time * factor,
        line: pass.line,
        zone: playerZone(pass.zone),
        result: outcome,
      });
    }
  }
  return result.sort((a, b) => a.time - b.time);
}

export function summary(attempts: Attempt[]) {
  const total = attempts.length;
  const unknown = attempts.filter((a) => a.result === 'unknown').length;
  const known = total - unknown;
  const success = attempts.filter((a) => a.result === 'received' || a.result === 'hit').length;
  return {
    total,
    known,
    success,
    unknown,
    rate: known ? Math.round((100 * success) / known) : null,
  };
}

/** Each attempt is counted once. A live-only detection is a question for the player. */
export function reconcile(live: Attempt[], scanned: Attempt[]): Attempt[] {
  const matched = new Set<number>();
  const result = [...scanned];
  for (const old of live) {
    let candidate = -1;
    let distance = 0.45;
    for (const [i, entry] of scanned.entries()) {
      if (matched.has(i)) continue;
      const gap = Math.abs(entry.time - old.time);
      if (gap < distance) {
        candidate = i;
        distance = gap;
      }
    }
    if (candidate < 0) {
      result.push({ time: old.time, line: old.line, target: old.target, result: 'unknown' });
    } else {
      matched.add(candidate);
      // The more precise scan can move the detected release across the *following*
      // cue. Keep the target under which this shot actually triggered that change.
      const shot = scanned[candidate]!;
      if (old.target && old.target !== shot.target) {
        result[candidate] = {
          ...shot,
          target: old.target,
          result: directionResult(old.target, shot.zone),
        };
      }
    }
  }
  return result.sort((a, b) => a.time - b.time);
}

/** Prefer a matching route so the player can compare their catch on two similar passes. */
export function comparison(attempts: Attempt[]) {
  const rows = attempts.map((a, index) => ({ ...a, number: index + 1 }));
  const good = rows.filter((a) => a.result === 'received' || a.result === 'hit');
  const misses = rows.filter((a) => !['unknown', 'hit', 'received'].includes(a.result));
  if (!good.length || !misses.length) return null;
  for (const miss of misses) {
    const same = miss.target && good.find((a) => a.target === miss.target);
    if (same) return { miss, success: same };
  }
  for (const miss of misses) {
    const same = miss.line && good.find((a) => a.line === miss.line);
    if (same) return { miss, success: same };
  }
  return { miss: misses[0]!, success: good[0]! };
}

export function coach(session: TrainingSession): string {
  const { attempts, drill } = session;
  const stats = summary(attempts);
  if (!stats.total)
    return 'Prüfe Seite und Stangen im Bild. Fehlende Versuche kannst du am Abspiel ergänzen.';
  if (!stats.known || stats.unknown > stats.known)
    return 'Prüfe zuerst die offenen Versuche. Achte beim nächsten Durchgang darauf, dass Start und Ziel im Kamerabild gut sichtbar sind.';
  if (stats.known < 3)
    return 'Spiele noch einige Versuche unter denselben Bedingungen. Vergleiche dabei die Stellung der Figuren beim Abspiel.';
  const misses = attempts.filter((a) => !['unknown', 'hit', 'received'].includes(a.result));
  if (drill === 'shot' && session.randomTargets) {
    if (!misses.length)
      return 'Alle auswertbaren Schüsse gingen ins angesagte Drittel. Wiederhole die Serie mit wechselnder Deckung.';
    const frequent = ZONES.map((target) => ({
      target,
      count: misses.filter((a) => a.target === target).length,
    })).sort((a, b) => b.count - a.count)[0]!;
    if (frequent.count)
      return (
        'Du hast das Ziel „' +
        ZONE_LABELS[frequent.target] +
        '“ ' +
        frequent.count +
        ' × verfehlt. Übe dieses Drittel fünfmal aus derselben Position. Wechsel dann wieder zu zufälligen Zielen.'
      );
    return 'Prüfe zuerst die Ziele deiner Schüsse im Replay.';
  }
  if (!misses.length)
    return drill === 'shot'
      ? 'Alle auswertbaren Schüsse gingen in die gewählte Richtung. Probiere das nächste Tordrittel aus derselben Ausgangsposition.'
      : session.defence === 'active'
        ? 'Alle auswertbaren Pässe kamen an. Wechsle im nächsten Durchgang zwischen Innenbahn und Bande.'
        : 'Alle auswertbaren Pässe kamen an. Wiederhole die Serie gegen bewegliche Deckung.';
  if (drill === 'shot') {
    const outside = misses.filter((a) => a.zone === null).length;
    return (
      (outside === 1
        ? 'Ein Schuss ging am Tor vorbei. '
        : outside
          ? outside + ' Schüsse gingen am Tor vorbei. '
          : '') +
      'Spiele fünf ruhige Schüsse ins Drittel „' +
      ZONE_LABELS[session.target] +
      '“. ' +
      (stats.success
        ? 'Vergleiche die Ballposition beim Abschuss mit einem gelungenen Versuch.'
        : 'Halte die Ausgangsposition dabei möglichst konstant.')
    );
  }
  const bounces = misses.filter((a) => a.result === 'bounced').length;
  const blocks = misses.filter((a) => a.result === 'blocked' || a.result === 'recovered');
  if (bounces >= 2 && bounces >= blocks.length)
    return (
      'Bei ' +
      bounces +
      ' Versuchen sprang der Ball von der Zielreihe zurück. Übe fünf langsamere Zuspiele auf dieselbe Figur und stoppe den Ball vor dem nächsten Pass.'
    );
  if (blocks.length >= 2) {
    const line = blocks[0]?.line;
    const route =
      line && blocks.every((a) => a.line === line)
        ? ' auf der Route „' + PASS_LINE_LABELS[line] + '“'
        : '';
    return (
      blocks.length +
      ' Blocks oder Rückgewinne' +
      route +
      '. Prüfe die gegnerische Reihe beim Abspiel. Spiele fünfmal im Wechsel über Bande und Innenbahn.'
    );
  }
  if (misses.filter((a) => a.result === 'intercepted').length >= 2)
    return 'Mehrfach übernahm der Gegner. Prüfe, welche Reihe den Ball zuerst erreicht. Wiederhole den Weg bei fester Deckung, dann bei wechselnder.';
  return (
    'Wiederhole fünfmal denselben Passweg. ' +
    (stats.success
      ? 'Vergleiche die Position der Zielfigur bei einem gelungenen und einem misslungenen Versuch.'
      : 'Spiele langsam und stelle die Zielfigur schon vor dem Abspiel in die Passbahn.')
  );
}
