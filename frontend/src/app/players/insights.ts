import {formatNumber} from '../core/format';
import type {GameData, GameLineup, NoteKind} from '../core/models';
import {gameRole, playerCounts} from '../core/player-data';
import type {AutoNote} from '../core/scouting-store';
import {goalieLabel, MIN_OPENING, openingLabel, passLabel, shotLabel} from '../games/scenes';
import {
  isAttackShot,
  PASS_LINE_LABELS,
  confirmedMidfieldPass,
  scoutingReport,
  ZONE_LABELS,
  type PlayedPositions,
  type ScoutingData,
  type ShotRecord,
} from '../vision/scouting';
import type {TableProfile} from '../vision/table';

/** How far a finding can be trusted, from the number of scenes and how clear the value is. */
export type Certainty = 'unsicher' | 'wahrscheinlich' | 'deutlich';

/** A strength or weakness found in the counts; `key` names the rule. */
export interface Insight {
  key: string;
  kind: NoteKind;
  area: string;
  text: string;
  /** Scenes it rests on: shots, passes, goalie runs or seconds of defence. */
  n: number;
  certainty: Certainty;
}

/** A moment that shows a finding, at stream time `time` (s) of its game. */
export interface Evidence {
  time: number;
  label: string;
  /** The other team's scene, e.g. a shot the defender let in. */
  opponent: boolean;
}

/** Fewer shots, passes or goalie runs tell nothing yet. */
const MIN_SHOTS = 5;
const MIN_PASSES = 5;
const MIN_SEQUENCES = 3;
/** Seconds of defence needed before open gaps say something. */
const MIN_DEFENCE_SECONDS = 20;
/** Ball positions next to the goalie needed for "follows the ball". */
const MIN_FOLLOW_FRAMES = 60;

const STRONG_GOAL_RATE = 0.4;
const WEAK_GOAL_RATE = 0.15;
const HARD_SHOT_KMH = 30;
const SOFT_SHOT_KMH = 18;
/** One third of the goal with this share of the shots makes the striker predictable. */
const PREDICTABLE_SHARE = 0.6;
const WIDE_SHARE = 0.3;
/** Shot types count for variety from this share on. */
const VARIETY_SHARE = 0.15;
const SAFE_PASSES = 0.7;
const LOST_PASSES = 0.4;
const GOALIE_PATTERN_SHARE = 0.4;
/** A third of the goal open this share of the time is a weakness; all below the second share a strength. */
const OPEN_THIRD = 0.5;
const CLOSED_THIRDS = 0.15;
const FOLLOWS = 0.7;
const HARDLY_FOLLOWS = 0.35;
/** Stops or waiting times this regular (spread / mean) can be timed. */
const FIXED_RHYTHM = 0.25;
const DANGEROUS_FROM_BEHIND = 0.25;
const SAVES_MUCH = 0.2;
const CONCEDES_MUCH = 0.5;
/** A share this many standard errors from the rule's limit is clear, half as many likely. */
const CLEAR_Z = 2;
/** Averages (speed, waiting times, stops) count as clear or likely from this many values on. */
const CLEAR_COUNT = 15;
const LIKELY_COUNT = 8;
/** Seconds of defence for a clear or likely finding about open gaps. */
const CLEAR_SECONDS = 60;
const LIKELY_SECONDS = 30;
/** Most scenes listed per finding and game. */
const MAX_EVIDENCE = 12;

const percent = (share: number) => `${formatNumber(share * 100, 0)} %`;

/**
 * Strengths and weaknesses of a player from the counts of the rods they played (see
 * `slicePositions`). `opponent` are the other team's counts in the same games, for the goals a
 * defender let in; null for a recording of one team only.
 */
export function findInsights(
  data: ScoutingData,
  positions: PlayedPositions,
  opponent: ScoutingData | null,
  profile: TableProfile,
): Insight[] {
  const insights: Insight[] = [];
  const add = (
    kind: NoteKind,
    key: string,
    area: string,
    text: string,
    n: number,
    certainty: Certainty,
  ) => insights.push({key, kind, area, text, n, certainty});
  const report = scoutingReport(data, profile);
  const shots = data.shots ?? [];

  if (positions.attack) {
    const front = shots.filter(isAttackShot);
    const n = front.length;
    if (n >= MIN_SHOTS) {
      const rate = goals(front) / n;
      if (rate >= STRONG_GOAL_RATE) {
        add(
          'strength',
          'attack-goal-rate',
          'Schuss',
          `Trifft von der 3er sicher (${percent(rate)} von ${n} Schüssen)`,
          n,
          share(rate, STRONG_GOAL_RATE, n),
        );
      }
      else if (rate <= WEAK_GOAL_RATE) {
        add(
          'weakness',
          'attack-goal-rate',
          'Schuss',
          `Schwache Torquote von der 3er (${percent(rate)} von ${n} Schüssen)`,
          n,
          share(rate, WEAK_GOAL_RATE, n),
        );
      }
      const kmh = average(front.map((s) => s.speedKmh));
      if (kmh >= HARD_SHOT_KMH) {
        add(
          'strength',
          'attack-speed',
          'Schuss',
          `Harter Schuss (Ø ${formatNumber(kmh)} km/h)`,
          n,
          count(n),
        );
      }
      else if (kmh <= SOFT_SHOT_KMH) {
        add(
          'weakness',
          'attack-speed',
          'Schuss',
          `Langsamer Schuss (Ø ${formatNumber(kmh)} km/h)`,
          n,
          count(n),
        );
      }
      const zone = [...report.shotZones]
        .filter((z) => z.zone !== null)
        .sort((a, b) => b.count - a.count)[0];
      if (zone && zone.share >= PREDICTABLE_SHARE) {
        add(
          'weakness',
          'attack-predictable',
          'Schuss',
          `Ausrechenbar: ${percent(zone.share)} der Schüsse gehen ${ZONE_LABELS[zone.zone!]} (Sicht der Abwehr)`,
          n,
          share(zone.share, PREDICTABLE_SHARE, n),
        );
      }
      const wide = report.shotZones.find((z) => z.zone === null);
      if (wide && wide.share >= WIDE_SHARE) {
        add(
          'weakness',
          'attack-wide',
          'Schuss',
          `Viele Schüsse daneben (${percent(wide.share)})`,
          n,
          share(wide.share, WIDE_SHARE, n),
        );
      }
      const types = report.shotTypes.filter((t) => t.share >= VARIETY_SHARE);
      if (types.length >= 3) {
        add(
          'strength',
          'attack-variety',
          'Schuss',
          `Variabel: ${types.length} Schussarten (${types.map((t) => t.label).join(', ')})`,
          n,
          count(n),
        );
      }
      const holds = front.flatMap((s) => (s.hold === undefined ? [] : [s.hold]));
      if (holds.length >= MIN_SHOTS && variation(holds) <= FIXED_RHYTHM) {
        add(
          'weakness',
          'attack-rhythm',
          'Schuss',
          `Schießt im festen Rhythmus: nach etwa ${formatNumber(average(holds))} s an der 3er`,
          holds.length,
          count(holds.length),
        );
      }
    }
    const passes = report.passes;
    if (passes >= MIN_PASSES) {
      const rate = data.passes.filter((p) => confirmedMidfieldPass(p) && p.success).length / passes;
      if (rate >= SAFE_PASSES) {
        add(
          'strength',
          'pass-success',
          'Pass 5→3',
          `Sicheres Passspiel 5→3 (${percent(rate)} von ${passes})`,
          passes,
          share(rate, SAFE_PASSES, passes),
        );
      }
      else if (rate <= LOST_PASSES) {
        add(
          'weakness',
          'pass-success',
          'Pass 5→3',
          `Pässe 5→3 gehen oft verloren (${percent(rate)} angekommen)`,
          passes,
          share(rate, LOST_PASSES, passes),
        );
      }
      const option = report.passOptions[0];
      if (option && option.share >= PREDICTABLE_SHARE) {
        add(
          'weakness',
          'pass-predictable',
          'Pass 5→3',
          `Pass vorhersehbar: ${percent(option.share)} ${PASS_LINE_LABELS[option.line]} ${ZONE_LABELS[option.zone]}`,
          passes,
          share(option.share, PREDICTABLE_SHARE, passes),
        );
      }
    }
  }

  if (positions.defense) {
    const top = report.sequences[0];
    const runs = Object.values(data.sequences).reduce((a, b) => a + b, 0);
    if (top && top.count >= MIN_SEQUENCES && top.share >= GOALIE_PATTERN_SHARE) {
      const run = top.zones.map((z) => ZONE_LABELS[z]).join(' → ');
      add(
        'weakness',
        'goalie-pattern',
        'Torwart',
        `Torwart läuft oft gleich: ${run} (${percent(top.share)})`,
        runs,
        share(top.share, GOALIE_PATTERN_SHARE, runs),
      );
    }
    if (report.dwell && report.dwell.variation <= FIXED_RHYTHM) {
      const stops = data.dwellTimes.length;
      add(
        'weakness',
        'goalie-rhythm',
        'Torwart',
        `Torwart im festen Rhythmus (Stopps etwa alle ${formatNumber(report.dwell.mean)} s)`,
        stops,
        count(stops),
      );
    }
    if (report.followsBall !== null && data.followFrames >= MIN_FOLLOW_FRAMES) {
      const certainty = seconds(data.seconds);
      if (report.followsBall >= FOLLOWS) {
        add(
          'strength',
          'goalie-follows',
          'Torwart',
          `Torwart geht mit dem Ball (${percent(report.followsBall)} im Drittel des Balls)`,
          Math.round(data.seconds),
          certainty,
        );
      }
      else if (report.followsBall <= HARDLY_FOLLOWS) {
        add(
          'weakness',
          'goalie-follows',
          'Torwart',
          `Torwart reagiert kaum auf den Ball (${percent(report.followsBall)} im Drittel des Balls)`,
          Math.round(data.seconds),
          certainty,
        );
      }
    }
    if (data.seconds >= MIN_DEFENCE_SECONDS) {
      const thirds = thirdShares(report.open.map((o) => o.share));
      const widest = thirds.reduce((a, b) => (b.share > a.share ? b : a));
      const certainty = seconds(data.seconds);
      if (widest.share >= OPEN_THIRD) {
        add(
          'weakness',
          'defense-gap',
          'Abwehr',
          `Gerade Lücke ${ZONE_LABELS[widest.zone]} oft offen (${percent(widest.share)} der Zeit)`,
          Math.round(data.seconds),
          certainty,
        );
      }
      else if (thirds.every((t) => t.share <= CLOSED_THIRDS)) {
        add(
          'strength',
          'defense-gap',
          'Abwehr',
          'Deckt das Tor gut ab (jedes Drittel höchstens 15 % offen)',
          Math.round(data.seconds),
          certainty,
        );
      }
    }
    const back = shots.filter((s) => s.role === 'goalie' || s.role === 'defense');
    if (back.length >= MIN_SHOTS && goals(back) / back.length >= DANGEROUS_FROM_BEHIND) {
      const rate = goals(back) / back.length;
      add(
        'strength',
        'defense-shots',
        'Abwehr',
        `Gefährlich von hinten (${percent(rate)} Tore von Torwart und 2er)`,
        back.length,
        share(rate, DANGEROUS_FROM_BEHIND, back.length),
      );
    }
    const against = opponent?.shots ?? [];
    if (against.length >= MIN_SHOTS) {
      const n = against.length;
      const rate = goals(against) / n;
      if (rate <= SAVES_MUCH) {
        add(
          'strength',
          'defense-conceded',
          'Abwehr',
          `Hält viel: nur ${percent(rate)} der ${n} Schüsse drin`,
          n,
          share(rate, SAVES_MUCH, n),
        );
      }
      else if (rate >= CONCEDES_MUCH) {
        add(
          'weakness',
          'defense-conceded',
          'Abwehr',
          `Lässt viel durch: ${percent(rate)} der ${n} Schüsse drin`,
          n,
          share(rate, CONCEDES_MUCH, n),
        );
      }
    }
  }
  return insights;
}

/**
 * The scenes of one game that show a finding: e.g. the missed shots for a weak goal rate, the
 * gaps of the third that was often open, or the other team's goals for a defender who lets many
 * in. Only scenes with a time (recorded since scenes are kept) can be shown.
 */
export function insightEvidence(
  key: string,
  kind: NoteKind,
  data: ScoutingData,
  opponent: ScoutingData | null,
): Evidence[] {
  const own = (list: { time?: number }[], label: (item: never) => string): Evidence[] =>
    list.flatMap((item) =>
                   item.time === undefined
                   ? []
                   : [{time: item.time, label: label(item as never), opponent: false}],
    );
  const front = (data.shots ?? []).filter(isAttackShot);
  const strong = kind === 'strength';
  let evidence: Evidence[] = [];
  switch (key) {
    case 'attack-goal-rate':
      evidence = own(
        front.filter((s) => s.scored === strong),
        shotLabel,
      );
      break;
    case 'attack-speed':
      evidence = own(
        front.filter((s) => (strong ? s.speedKmh >= HARD_SHOT_KMH : s.speedKmh <= SOFT_SHOT_KMH)),
        shotLabel,
      );
      break;
    case 'attack-predictable': {
      const counts = new Map<string | null, number>();
      for (const s of front) {
        if (s.zone) {
          counts.set(s.zone, (counts.get(s.zone) ?? 0) + 1);
        }
      }
      const top = [...counts.entries()].sort((a, b) => b[1] - a[1])[0]?.[0];
      evidence = own(
        front.filter((s) => s.zone === top),
        shotLabel,
      );
      break;
    }
    case 'attack-wide':
      evidence = own(
        front.filter((s) => s.zone === null),
        shotLabel,
      );
      break;
    case 'attack-variety':
    case 'attack-rhythm':
      evidence = own(front, shotLabel);
      break;
    case 'pass-success':
      evidence = own(
        data.passes.filter((p) => confirmedMidfieldPass(p) && p.success === strong),
        passLabel,
      );
      break;
    case 'pass-predictable': {
      const counts = new Map<string, number>();
      for (const p of data.passes) {
        if (!confirmedMidfieldPass(p)) continue;
        const option = `${p.line}-${p.zone}`;
        counts.set(option, (counts.get(option) ?? 0) + 1);
      }
      const top = [...counts.entries()].sort((a, b) => b[1] - a[1])[0]?.[0];
      evidence = own(
        data.passes.filter((p) => confirmedMidfieldPass(p) && `${p.line}-${p.zone}` === top),
        passLabel,
      );
      break;
    }
    case 'goalie-pattern': {
      const top = Object.entries(data.sequences).sort((a, b) => b[1] - a[1])[0]?.[0];
      evidence = own(
        (data.goalieRuns ?? []).filter((r) => r.key === top),
        goalieLabel,
      );
      break;
    }
    case 'goalie-rhythm':
    case 'goalie-follows':
      evidence = own(data.goalieStops ?? [], goalieLabel);
      break;
    case 'defense-gap': {
      const openings = (data.openingEvents ?? []).filter((o) => o.duration >= MIN_OPENING);
      const totals = new Map<string, number>();
      for (const o of openings) {
        totals.set(o.zone, (totals.get(o.zone) ?? 0) + o.duration);
      }
      const widest = [...totals.entries()].sort((a, b) => b[1] - a[1])[0]?.[0];
      evidence = strong
                 ? []
                 : own(
          openings.filter((o) => o.zone === widest),
          openingLabel,
        );
      break;
    }
    case 'defense-shots':
      evidence = own(
        (data.shots ?? []).filter((s) => (s.role === 'goalie' || s.role === 'defense') && s.scored),
        shotLabel,
      );
      break;
    case 'defense-conceded':
      evidence = own(
        (opponent?.shots ?? []).filter((s) => s.scored !== strong),
        shotLabel,
      ).map((e) => ({...e, opponent: true}));
      break;
  }
  return evidence.sort((a, b) => a.time - b.time).slice(0, MAX_EVIDENCE);
}

/** What a game tells about each player in its lineup, to be saved with it. */
export function gameNotes(
  game: GameLineup & { data: GameData },
  profile: TableProfile,
): AutoNote[] {
  const players = new Set(
    [game.homeAttackId, game.homeDefenseId, game.awayAttackId, game.awayDefenseId].filter(
      (id): id is string => id !== null,
    ),
  );
  return [...players].flatMap((playerId) => {
    const role = gameRole(game, playerId)!;
    const {own, opponent} = playerCounts(game, playerId)!;
    return findInsights(own, role.positions, opponent, profile).map((insight) => ({
      playerId,
      kind: insight.kind,
      area: insight.area,
      text: insight.text,
      insightKey: insight.key,
    }));
  });
}

/** A share against the rule's limit: how many standard errors (at the limit) apart. */
function share(value: number, limit: number, n: number): Certainty {
  const z = Math.abs(value - limit) / Math.sqrt((limit * (1 - limit)) / n);
  return z >= CLEAR_Z ? 'deutlich' : z >= CLEAR_Z / 2 ? 'wahrscheinlich' : 'unsicher';
}

function count(n: number): Certainty {
  return n >= CLEAR_COUNT ? 'deutlich' : n >= LIKELY_COUNT ? 'wahrscheinlich' : 'unsicher';
}

function seconds(total: number): Certainty {
  return total >= CLEAR_SECONDS
         ? 'deutlich'
         : total >= LIKELY_SECONDS
           ? 'wahrscheinlich'
           : 'unsicher';
}

function goals(shots: ShotRecord[]): number {
  return shots.filter((s) => s.scored).length;
}

function average(values: number[]): number {
  return values.reduce((a, b) => a + b, 0) / values.length;
}

/** Spread relative to the mean. */
function variation(values: number[]): number {
  const mean = average(values);
  return Math.sqrt(average(values.map((v) => (v - mean) ** 2))) / mean;
}

/** Mean open share of the straight lines in each third of the goal, from near to far. */
function thirdShares(shares: number[]): { zone: 'near' | 'middle' | 'far'; share: number }[] {
  const n = shares.length;
  return (['near', 'middle', 'far'] as const).map((zone, i) => {
    const part = shares.slice(Math.floor((i * n) / 3), Math.floor(((i + 1) * n) / 3));
    return {zone, share: part.length > 0 ? average(part) : 0};
  });
}
