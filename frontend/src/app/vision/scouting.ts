import type {FrameResult} from './frame-analyzer';
import {INNER_POST_FACTOR} from './lanes';
import {shotCrossing, type ShotEvent} from './shot-detector';
import {shotStyleLabel, type ShotStyle} from './shot-style';
import {goalMouth, type RodRole, type TableProfile, type Team} from './table';

/** Resolution of the goal mouth and goalie position histograms (mm). */
const GAP_BIN = 5;
const GOALIE_BIN = 10;
/** Longer gaps between counted frames (pauses, the ball elsewhere) do not count as time (s). */
const MAX_FRAME_TIME = 0.1;
/** The goalie stands still while it stays within this distance (mm) ... */
const STILL_RANGE = 8;
/** ... for at least this long (s); then the position counts as a stop. */
const STOP_MIN = 0.2;
/** A pass that is not under control at the 3-man rod this long after it was played failed (s). */
const PASS_WINDOW = 2;
/** A slower ball is under control (mm/s). */
const CONTROL_SPEED = 600;
/** Ball this far from the rod axis is not at the rod's figures (mm). */
const AT_ROD = 60;
/** tan(6°): flatter passes count as straight. */
const STRAIGHT_SLOPE = 0.105;
const TOP_SEQUENCES = 3;
/** A goal recognised this long after a shot counts for it (s). */
const SHOT_GOAL_WAIT = 1.5;
/** A rod keeps the ball while it comes back within this time, e.g. after a short pull (s). */
const CONTROL_GAP = 0.5;
/** A third of the goal counts as open when at least this share of its straight lines is free. */
const ZONE_OPEN_SHARE = 0.5;

/** Thirds seen from the observer, the other team: "near" is the observer's handle side. */
export type Zone = 'near' | 'middle' | 'far';
export const ZONES: Zone[] = ['near', 'middle', 'far'];
export const ZONE_LABELS: Record<Zone, string> = {near: 'nah', middle: 'Mitte', far: 'fern'};

export type PassLine = 'straight' | 'angled' | 'bank';
export const PASS_LINE_LABELS: Record<PassLine, string> = {
  straight: 'gerade',
  angled: 'schräg',
  bank: 'Bande',
};

export interface PassOption {
  line: PassLine;
  /** Where across the table the pass arrived at the 3-man rod. */
  zone: Zone;
  count: number;
  share: number;
  successes: number;
}

export interface ScoutingReport {
  /** Team that is scouted. */
  team: Team;
  /** Seconds counted for the defence, i.e. with the ball at the other team's 3-man rod. */
  seconds: number;
  /**
   * Per ball position across the goal mouth, from the observer's near side: share of the time a
   * straight shot there would have passed goalie and 2-man rod. y is the distance from the
   * observer's side wall.
   */
  open: { y: number; share: number }[];
  /** Per goalie position, from near to far: share of the time it stood there. */
  goalie: { y: number; share: number }[];
  /** Times the goalie went from one zone to another. */
  goalieMoves: number;
  /** Most frequent runs of three goalie zones, e.g. middle → far → middle. */
  sequences: { zones: Zone[]; count: number; share: number }[];
  /** How often the goalie went from one zone (first key) to another (second key). */
  transitions: Record<Zone, Record<Zone, number>>;
  /** How long the goalie stays put (s) and how regular that is (spread / mean). */
  dwell: { mean: number; variation: number } | null;
  /** Share of the time the goalie stood in the zone the ball was in. */
  followsBall: number | null;
  /** How often a straight gap opened in each third of the goal and how long it stayed open (s). */
  gapOpenings: { zone: Zone; count: number; meanDuration: number }[];
  passes: number;
  /** Pass options of the scouted 5-man rod, most frequent first. */
  passOptions: PassOption[];
  /** Where on the 5-man rod the passes started. */
  passFrom: { zone: Zone; share: number }[];
  shots: number;
  goals: number;
  /** Where the shots of the 3-man rod went (thirds from near to far, null = wide). */
  shotZones: { zone: Zone | null; count: number; share: number; goals: number }[];
  /** Shot types, most frequent first. */
  shotTypes: ShotType[];
  /** How the shots were set up: pulled, pushed or from standing. */
  shotSetups: { setup: ShotStyle['setup']; share: number }[];
  avgKmh: number | null;
  maxKmh: number | null;
  /** How long the 3-man rod held the ball before a shot, on average (s). */
  avgHoldShot: number | null;
  /** How long the 5-man rod held the ball before a pass, on average (s). */
  avgHoldPass: number | null;
}

export interface PassRecord {
  from: Zone;
  line: PassLine;
  zone: Zone;
  success: boolean;
  /** Stream time of the pass (s); missing in older recordings. */
  time?: number;
  /** How long the 5-man rod had the ball before (s), if it was seen. */
  hold?: number;
}

/** A shot of the scouted team. */
export interface ShotRecord {
  /** Rod it came from; missing in recordings made when only the 3-man rod was scouted. */
  role?: RodRole;
  /** Third of the goal it went at, seen from the observer; null if wide. */
  zone: Zone | null;
  setup: ShotStyle['setup'];
  pinned: boolean;
  line: ShotStyle['line'];
  speedKmh: number;
  scored: boolean;
  /** Stream time of the shot (s); missing in older recordings. */
  time?: number;
  /** How long the rod had the ball before it shot (s), if it was seen. */
  hold?: number;
}

/** A moment worth looking at again, at stream time `time` (s). */
export interface OpeningEvent {
  zone: Zone;
  time: number;
  /** How long the gap stayed open (s). */
  duration: number;
}

export interface GoalieEvent {
  /** Zone the goalie stopped in, or the run of three zones it completed ("middle>far>middle"). */
  key: string;
  time: number;
}

export interface ShotType {
  label: string;
  count: number;
  share: number;
  goals: number;
  avgKmh: number;
}

/**
 * Raw counts of one or more recordings of a team, all seen from the observer: the histograms run
 * from the observer's near side to the far side, so recordings from either side of the table add
 * up. Plain data, ready to be saved.
 */
export interface ScoutingData {
  /** Side the scouted player played on (of the first recording). */
  team: Team;
  seconds: number;
  /** Seconds each straight shot line was open, from near to far (GAP_BIN apart). */
  openTime: number[];
  /** Seconds the goalie stood at each position, from near to far (GOALIE_BIN apart). */
  goalieTime: number[];
  transitions: Record<Zone, Record<Zone, number>>;
  /** Runs of three goalie zones ("middle>far>middle") and how often they occurred. */
  sequences: Record<string, number>;
  dwellTimes: number[];
  followFrames: number;
  sameZoneFrames: number;
  /** Per zone (near, middle, far): how long each opening of a straight gap lasted (s). */
  openings: number[][];
  passes: PassRecord[];
  /** Missing in recordings made before shots were scouted. */
  shots?: ShotRecord[];
  /** When each gap opened; missing in older recordings, as the following. */
  openingEvents?: OpeningEvent[];
  /** When the goalie stopped in a zone. */
  goalieStops?: GoalieEvent[];
  /** When the goalie completed a run of three zones. */
  goalieRuns?: GoalieEvent[];
}

/**
 * Scouts one team, e.g. an opponent filmed in a match: how its defence leaves straight shots
 * open while the other team's 3-man rod has the ball – including the goalie's habits: where it
 * stops, in which order and rhythm it moves, whether it follows the ball –, which options
 * its 5-man rod uses to pass to the 3-man rod, and the shots of all its rods.
 */
export class Scouting {
  private team: Team = 'away';
  private openTime = new Float64Array(0);
  private goalieTime = new Float64Array(0);
  private seconds = 0;
  private lastTime: number | null = null;
  private gapFrom = 0;
  private goalieFrom = 0;
  private goalieRange = 0;

  // Goalie stops and moves
  private anchor: { y: number; since: number; stop: boolean } | null = null;
  private run: Zone[] = [];
  private transitions = emptyTransitions();
  private sequences = new Map<string, number>();
  private dwellTimes: number[] = [];
  private followFrames = 0;
  private sameZoneFrames = 0;
  private goalieStops: GoalieEvent[] = [];
  private goalieRuns: GoalieEvent[] = [];

  // Gaps opening per third of the goal
  private openSince: (number | null)[] = [null, null, null];
  private openings: number[][] = [[], [], []];
  private openingEvents: OpeningEvent[] = [];

  /** Which of the team's rods has the ball, since when, and when it was last there. */
  private control: { role: RodRole; since: number; last: number } | null = null;

  // Passes from the 5-man rod
  private pendingPass: (Omit<PassRecord, 'success'> & { until: number | null }) | null = null;
  private passRecords: PassRecord[] = [];

  // Shots of the 3-man rod
  private pendingShot: { record: ShotRecord; until: number | null } | null = null;
  private shotRecords: ShotRecord[] = [];

  constructor(
    private readonly profile: TableProfile,
    team: Team = 'away',
  ) {
    this.reset(team);
  }

  get scoutedTeam(): Team {
    return this.team;
  }

  /** Starts over, optionally with the other team. */
  reset(team: Team = this.team): void {
    this.team = team;
    const mouth = goalMouth(this.profile);
    const inset = (this.profile.ballDiameter / 2) * INNER_POST_FACTOR;
    this.gapFrom = mouth.min + inset;
    this.openTime = new Float64Array(Math.ceil((mouth.max - inset - this.gapFrom) / GAP_BIN) + 1);
    const goalie = this.profile.rods.find((r) => r.team === team && r.role === 'goalie')!;
    this.goalieFrom = Math.min(...goalie.figures) - goalie.travel;
    this.goalieRange = 2 * goalie.travel;
    this.goalieTime = new Float64Array(Math.ceil(this.goalieRange / GOALIE_BIN) + 1);
    this.seconds = 0;
    this.lastTime = null;
    this.anchor = null;
    this.run = [];
    this.transitions = emptyTransitions();
    this.sequences.clear();
    this.dwellTimes = [];
    this.followFrames = 0;
    this.sameZoneFrames = 0;
    this.openSince = [null, null, null];
    this.openings = [[], [], []];
    this.openingEvents = [];
    this.goalieStops = [];
    this.goalieRuns = [];
    this.control = null;
    this.pendingPass = null;
    this.passRecords = [];
    this.pendingShot = null;
    this.shotRecords = [];
  }

  add(result: FrameResult): void {
    this.trackControl(result);
    this.trackPass(result);
    this.trackShot(result);

    const shooter = result.lanes?.rod;
    const counts = shooter?.role === 'attack' && shooter.team !== this.team;
    const dt = this.lastTime === null ? 0 : result.time - this.lastTime;
    const previous = this.lastTime;
    this.lastTime = counts ? result.time : null;
    if (!counts || dt <= 0 || dt > MAX_FRAME_TIME) {
      // A new possession: goalie runs and open gaps start afresh.
      this.endRun(previous);
      return;
    }

    const defence = result.rods.filter(
      (o) => o.rod.team === this.team && (o.rod.role === 'goalie' || o.rod.role === 'defense'),
    );
    if (!defence.some((o) => o.seen.some(Boolean))) {
      return;
    }
    const figures = defence.flatMap((o) => o.figures);
    const block = this.profile.figureWidth / 2 + this.profile.ballDiameter / 2;
    const openBins = [0, 0, 0];
    const bins = [0, 0, 0];
    const gapTo = this.gapFrom + this.openTime.length * GAP_BIN;
    for (let i = 0; i < this.openTime.length; i++) {
      const y = this.gapFrom + i * GAP_BIN;
      const zone = ZONES.indexOf(this.zoneIn(y, this.gapFrom, gapTo));
      bins[zone]!++;
      if (figures.every((f) => Math.abs(f - y) >= block)) {
        this.openTime[i]! += dt;
        openBins[zone]!++;
      }
    }
    this.trackOpenings(
      bins.map((total, zone) => total > 0 && openBins[zone]! / total >= ZONE_OPEN_SHARE),
      result.time,
    );

    const goalie = defence.find((o) => o.rod.role === 'goalie');
    if (goalie?.seen[0]) {
      const y = goalie.figures[0]!;
      const bin = Math.round((y - this.goalieFrom) / GOALIE_BIN);
      if (bin >= 0 && bin < this.goalieTime.length) {
        this.goalieTime[bin]! += dt;
      }
      this.trackGoalie(y, result.time);
      const ball = result.ball ?? result.tracked;
      if (ball) {
        const mouth = goalMouth(this.profile);
        this.followFrames++;
        if (this.zoneIn(ball.y, mouth.min, mouth.max) === this.goalieZone(y)) {
          this.sameZoneFrames++;
        }
      }
    }
    this.seconds += dt;
  }

  /** Raw counts so far, seen from the observer; recordings can be added up and saved. */
  snapshot(): ScoutingData {
    // Observer home: handles at y = 0, so low y is near; for an observer away the bins turn round.
    const fromObserver = (values: Float64Array) =>
      this.team === 'away' ? [...values] : [...values].reverse();
    return {
      team: this.team,
      seconds: this.seconds,
      openTime: fromObserver(this.openTime),
      goalieTime: fromObserver(this.goalieTime),
      transitions: structuredClone(this.transitions),
      sequences: Object.fromEntries(this.sequences),
      dwellTimes: [...this.dwellTimes],
      followFrames: this.followFrames,
      sameZoneFrames: this.sameZoneFrames,
      openings: this.openings.map((list) => [...list]),
      passes: [...this.passRecords],
      // The last shot counts already while its goal may still come, e.g. when saving right after it.
      shots: [...this.shotRecords, ...(this.pendingShot ? [{...this.pendingShot.record}] : [])],
      openingEvents: [...this.openingEvents],
      goalieStops: [...this.goalieStops],
      goalieRuns: [...this.goalieRuns],
    };
  }

  report(): ScoutingReport {
    return scoutingReport(this.snapshot(), this.profile);
  }

  /** Stops of the goalie: a new zone after a stop counts as a move. */
  private trackGoalie(y: number, time: number): void {
    const anchor = this.anchor;
    if (!anchor || Math.abs(y - anchor.y) > STILL_RANGE) {
      if (anchor?.stop) {
        this.dwellTimes.push(time - anchor.since);
      }
      this.anchor = {y, since: time, stop: false};
      return;
    }
    if (anchor.stop || time - anchor.since < STOP_MIN) {
      return;
    }
    anchor.stop = true;
    const zone = this.goalieZone(anchor.y);
    this.goalieStops.push({key: zone, time: anchor.since});
    const last = this.run[this.run.length - 1];
    if (last === zone) {
      return;
    }
    if (last) {
      this.transitions[last][zone]++;
    }
    this.run.push(zone);
    if (this.run.length >= 3) {
      const key = this.run.slice(-3).join('>');
      this.sequences.set(key, (this.sequences.get(key) ?? 0) + 1);
      this.goalieRuns.push({key, time});
    }
  }

  private trackOpenings(open: boolean[], time: number): void {
    open.forEach((isOpen, i) => {
      const since = this.openSince[i];
      if (isOpen && since === null) {
        this.openSince[i] = time;
      }
      if (!isOpen && since !== null && since !== undefined) {
        this.closeOpening(i, since, time);
        this.openSince[i] = null;
      }
    });
  }

  private closeOpening(zone: number, since: number, time: number): void {
    this.openings[zone]!.push(time - since);
    this.openingEvents.push({zone: ZONES[zone]!, time: since, duration: time - since});
  }

  /**
   * Which rod of the team has the ball: it counts from the moment the ball is under control at
   * the rod and lasts while the ball stays there – pulls and pushes included.
   */
  private trackControl(result: FrameResult): void {
    const ball = result.ball ?? result.tracked;
    const rod = result.lanes?.rod;
    if (!ball || !rod || rod.team !== this.team || Math.abs(ball.x - rod.x) > AT_ROD) {
      return;
    }
    const control = this.control;
    if (!control || control.role !== rod.role || result.time - control.last > CONTROL_GAP) {
      if (result.speed < CONTROL_SPEED) {
        this.control = {role: rod.role, since: result.time, last: result.time};
      }
      return;
    }
    control.last = result.time;
  }

  /** How long the rod that played the ball had it before, if that was seen. */
  private holdFor(event: ShotEvent): number | undefined {
    const control = this.control;
    if (
      !control ||
      control.role !== event.rod?.role ||
      event.time < control.since ||
      event.time - control.last > CONTROL_GAP
    ) {
      return undefined;
    }
    this.control = null;
    return event.time - control.since;
  }

  private endRun(lastTime: number | null): void {
    if (lastTime !== null) {
      this.openSince.forEach((since, i) => {
        if (since !== null) {
          this.closeOpening(i, since, lastTime);
        }
      });
    }
    this.openSince = [null, null, null];
    this.anchor = null;
    this.run = [];
  }

  /** Shots of every rod of the team: where they went, how they were played, goal or not. */
  private trackShot(result: FrameResult): void {
    const event = result.event;
    const rod = event?.rod;
    if (event?.kind === 'shot' && rod?.team === this.team) {
      this.finishShot();
      const mouth = goalMouth(this.profile);
      const r = this.profile.ballDiameter / 2;
      const y = shotCrossing(this.profile, event);
      const inside = y !== null && y >= mouth.min - r && y <= mouth.max + r;
      const style = event.style;
      this.pendingShot = {
        record: {
          role: rod.role,
          zone: inside
                ? this.zoneIn(Math.min(mouth.max, Math.max(mouth.min, y)), mouth.min, mouth.max)
                : null,
          setup: style?.setup ?? 'stand',
          pinned: style?.pinned ?? false,
          line: style?.line ?? 'straight',
          speedKmh: event.speedKmh,
          scored: false,
          time: event.time,
          hold: this.holdFor(event),
        },
        until: null,
      };
      return;
    }
    const pending = this.pendingShot;
    if (!pending) {
      return;
    }
    pending.until ??= result.time + SHOT_GOAL_WAIT;
    if (result.goal === this.team) {
      pending.record.scored = true;
    }
    if (result.goal === this.team || result.time >= pending.until) {
      this.finishShot();
    }
  }

  private finishShot(): void {
    if (this.pendingShot) {
      this.shotRecords.push(this.pendingShot.record);
    }
    this.pendingShot = null;
  }

  /** Passes of the scouted 5-man rod and whether its 3-man rod got the ball. */
  private trackPass(result: FrameResult): void {
    const event = result.event;
    if (
      event &&
      event.kind !== 'move' &&
      event.rod?.team === this.team &&
      event.rod.role === 'midfield'
    ) {
      this.pendingPass = {
        ...this.describePass(event),
        time: event.time,
        hold: this.holdFor(event),
        until: null,
      };
      return;
    }
    const pending = this.pendingPass;
    if (!pending) {
      return;
    }
    pending.until ??= result.time + PASS_WINDOW;
    const ball = result.ball ?? result.tracked;
    const rod = result.lanes?.rod;
    const controlled =
      !!ball && !!rod && result.speed < CONTROL_SPEED && Math.abs(ball.x - rod.x) <= AT_ROD;
    if (controlled || result.time >= pending.until) {
      this.passRecords.push({
                              from: pending.from,
                              line: pending.line,
                              zone: pending.zone,
                              success: controlled && rod!.team === this.team && rod!.role === 'attack',
                              time: pending.time,
                              hold: pending.hold,
                            });
      this.pendingPass = null;
    }
  }

  private describePass(event: ShotEvent): Omit<PassRecord, 'success'> {
    const W = this.profile.width;
    const attack = this.profile.rods.find((r) => r.team === this.team && r.role === 'attack')!;
    const dx = event.to.x - event.from.x;
    const slope = Math.abs(event.to.y - event.from.y) / Math.max(1, Math.abs(dx));
    // A bank pass ends where the ball went after the wall; a direct one is followed to the 3-man rod.
    const target =
      event.bank || dx === 0
      ? event.to.y
      : event.from.y + ((event.to.y - event.from.y) * (attack.x - event.from.x)) / dx;
    return {
      from: this.zoneIn(event.from.y, 0, W),
      line: event.bank ? 'bank' : slope <= STRAIGHT_SLOPE ? 'straight' : 'angled',
      zone: this.zoneIn(Math.min(W, Math.max(0, target)), 0, W),
    };
  }

  private goalieZone(y: number): Zone {
    return this.zoneIn(y, this.goalieFrom, this.goalieFrom + this.goalieRange);
  }

  /** Third of [lo, hi] seen from the observer, whose handles are opposite the scouted team's. */
  private zoneIn(y: number, lo: number, hi: number): Zone {
    const t = (y - lo) / (hi - lo);
    const index = t < 1 / 3 ? 0 : t < 2 / 3 ? 1 : 2;
    // Observer home: handles at y = 0, so low y is near.
    return ZONES[this.team === 'away' ? index : 2 - index]!;
  }
}

function emptyTransitions(): Record<Zone, Record<Zone, number>> {
  const row = () => ({near: 0, middle: 0, far: 0});
  return {near: row(), middle: row(), far: row()};
}

function average(values: number[]): number {
  return values.length > 0 ? values.reduce((a, b) => a + b, 0) / values.length : 0;
}

function dwellOf(times: number[]): { mean: number; variation: number } | null {
  if (times.length < 3) {
    return null;
  }
  const mean = average(times);
  const spread = Math.sqrt(average(times.map((t) => (t - mean) ** 2)));
  return {mean, variation: spread / mean};
}

/** Adds up recordings, e.g. all videos of one player. */
export function mergeScoutingData(list: ScoutingData[]): ScoutingData | null {
  if (list.length === 0) {
    return null;
  }
  const sum = (arrays: number[][]) =>
    arrays[0]!.map((_, i) => arrays.reduce((total, a) => total + (a[i] ?? 0), 0));
  const transitions = emptyTransitions();
  const sequences: Record<string, number> = {};
  for (const data of list) {
    for (const from of ZONES) {
      for (const to of ZONES) {
        transitions[from][to] += data.transitions[from][to];
      }
    }
    for (const [key, count] of Object.entries(data.sequences)) {
      sequences[key] = (sequences[key] ?? 0) + count;
    }
  }
  return {
    team: list[0]!.team,
    seconds: list.reduce((total, d) => total + d.seconds, 0),
    openTime: sum(list.map((d) => d.openTime)),
    goalieTime: sum(list.map((d) => d.goalieTime)),
    transitions,
    sequences,
    dwellTimes: list.flatMap((d) => d.dwellTimes),
    followFrames: list.reduce((total, d) => total + d.followFrames, 0),
    sameZoneFrames: list.reduce((total, d) => total + d.sameZoneFrames, 0),
    openings: ZONES.map((_, i) => list.flatMap((d) => d.openings[i] ?? [])),
    passes: list.flatMap((d) => d.passes),
    shots: list.flatMap((d) => d.shots ?? []),
    openingEvents: list.flatMap((d) => d.openingEvents ?? []),
    goalieStops: list.flatMap((d) => d.goalieStops ?? []),
    goalieRuns: list.flatMap((d) => d.goalieRuns ?? []),
  };
}

/** Shares, habits and pass options from raw counts. */
export function scoutingReport(data: ScoutingData, profile: TableProfile): ScoutingReport {
  // In observer coordinates (distance from the observer's side wall); the goal and the goalie's
  // range are symmetric, so the table values fit both sides.
  const mouth = goalMouth(profile);
  const gapFrom = mouth.min + (profile.ballDiameter / 2) * INNER_POST_FACTOR;
  const goalie = profile.rods.find((r) => r.role === 'goalie')!;
  const goalieFrom = Math.min(...goalie.figures) - goalie.travel;
  const goalieTotal = data.goalieTime.reduce((a, b) => a + b, 0);
  const sequenceTotal = Object.values(data.sequences).reduce((a, b) => a + b, 0);
  const passes = data.passes;
  const options = new Map<string, PassOption>();
  for (const pass of passes) {
    const key = `${pass.line}-${pass.zone}`;
    const option = options.get(key) ?? {
      line: pass.line,
      zone: pass.zone,
      count: 0,
      share: 0,
      successes: 0,
    };
    option.count++;
    if (pass.success) {
      option.successes++;
    }
    options.set(key, option);
  }
  return {
    team: data.team,
    seconds: data.seconds,
    open: data.openTime.map((time, i) => ({
      y: gapFrom + i * GAP_BIN,
      share: data.seconds > 0 ? time / data.seconds : 0,
    })),
    goalie: data.goalieTime.map((time, i) => ({
      y: goalieFrom + i * GOALIE_BIN,
      share: goalieTotal > 0 ? time / goalieTotal : 0,
    })),
    goalieMoves: ZONES.reduce(
      (sum, from) => sum + ZONES.reduce((s, to) => s + data.transitions[from][to], 0),
      0,
    ),
    sequences: Object.entries(data.sequences)
      .sort((a, b) => b[1] - a[1])
      .slice(0, TOP_SEQUENCES)
      .map(([key, count]) => ({
        zones: key.split('>') as Zone[],
        count,
        share: count / sequenceTotal,
      })),
    transitions: structuredClone(data.transitions),
    dwell: dwellOf(data.dwellTimes),
    followsBall: data.followFrames > 0 ? data.sameZoneFrames / data.followFrames : null,
    gapOpenings: ZONES.map((zone, i) => ({
      zone,
      count: data.openings[i]!.length,
      meanDuration: average(data.openings[i]!),
    })),
    passes: passes.length,
    passOptions: [...options.values()]
      .map((o) => ({...o, share: o.count / passes.length}))
      .sort((a, b) => b.count - a.count),
    passFrom: ZONES.map((zone) => ({
      zone,
      share: passes.length > 0 ? passes.filter((p) => p.from === zone).length / passes.length : 0,
    })),
    ...shotStats((data.shots ?? []).filter(isAttackShot)),
    avgHoldShot: averageOf(
      (data.shots ?? [])
        .filter(isAttackShot)
        .flatMap((s) => (s.hold === undefined ? [] : [s.hold])),
    ),
    avgHoldPass: averageOf(passes.flatMap((p) => (p.hold === undefined ? [] : [p.hold]))),
  };
}

function averageOf(values: number[]): number | null {
  return values.length > 0 ? average(values) : null;
}

/** The scouting views show the 3-man rod; older recordings only have its shots. */
export function isAttackShot(shot: ShotRecord): boolean {
  return (shot.role ?? 'attack') === 'attack';
}

/** Which rods a player played in a game: attack = 5-man and 3-man rod, defence = goalie and 2-man rod. */
export interface PlayedPositions {
  attack: boolean;
  defense: boolean;
}

export function playsRole(positions: PlayedPositions, role: RodRole): boolean {
  return role === 'midfield' || role === 'attack' ? positions.attack : positions.defense;
}

/**
 * The part of a team's counts that belongs to one player: in 2 gegen 2 the striker gets passes
 * and shots of the front rods, the defender the goalie's habits, the gaps and the shots from the
 * back.
 */
export function slicePositions(data: ScoutingData, positions: PlayedPositions): ScoutingData {
  const shots = (data.shots ?? []).filter((shot) => playsRole(positions, shot.role ?? 'attack'));
  const passes = positions.attack ? data.passes : [];
  if (positions.defense) {
    return {...data, passes, shots};
  }
  return {
    ...data,
    seconds: 0,
    openTime: data.openTime.map(() => 0),
    goalieTime: data.goalieTime.map(() => 0),
    transitions: emptyTransitions(),
    sequences: {},
    dwellTimes: [],
    followFrames: 0,
    sameZoneFrames: 0,
    openings: ZONES.map(() => []),
    passes,
    shots,
    openingEvents: [],
    goalieStops: [],
    goalieRuns: [],
  };
}

function shotStats(
  shots: ShotRecord[],
): Pick<
  ScoutingReport,
  'shots' | 'goals' | 'shotZones' | 'shotTypes' | 'shotSetups' | 'avgKmh' | 'maxKmh'
> {
  const speeds = shots.map((s) => s.speedKmh);
  const types = new Map<string, ShotRecord[]>();
  for (const shot of shots) {
    const label = shotStyleLabel(shot);
    types.set(label, [...(types.get(label) ?? []), shot]);
  }
  return {
    shots: shots.length,
    goals: shots.filter((s) => s.scored).length,
    shotZones: [...ZONES, null].map((zone) => {
      const list = shots.filter((s) => s.zone === zone);
      return {
        zone,
        count: list.length,
        share: shots.length > 0 ? list.length / shots.length : 0,
        goals: list.filter((s) => s.scored).length,
      };
    }),
    shotTypes: [...types.entries()]
      .map(([label, list]) => ({
        label,
        count: list.length,
        share: list.length / shots.length,
        goals: list.filter((s) => s.scored).length,
        avgKmh: average(list.map((s) => s.speedKmh)),
      }))
      .sort((a, b) => b.count - a.count),
    shotSetups: (['pull', 'push', 'stand'] as const).map((setup) => ({
      setup,
      share: shots.length > 0 ? shots.filter((s) => s.setup === setup).length / shots.length : 0,
    })),
    avgKmh: speeds.length > 0 ? average(speeds) : null,
    maxKmh: speeds.length > 0 ? Math.max(...speeds) : null,
  };
}
