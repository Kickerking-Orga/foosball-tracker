import {DefenceMotion, type DefencePattern} from './defence-motion';
import type {FrameResult} from './frame-analyzer';
import type {Point} from './geometry';
import {INNER_POST_FACTOR} from './lanes';
import {PossessionLog, type Possession} from './possession';
import {shotCrossing, type ShotEvent} from './shot-detector';
import {shotStyleLabel, type ShotStyle} from './shot-style';
import {
  attackDirection,
  goalMouth,
  type Rod,
  type RodRole,
  type TableProfile,
  type Team,
} from './table';

/** Keep image timing and rod observations when a position is for display only. */
export function forStatistics(frame: FrameResult): FrameResult {
  return frame.reconstructed
    ? {
        ...frame,
        reconstructed: false,
        coveredBall: false,
        tracked: null,
        holding: undefined,
        lanes: null,
      }
    : frame;
}

/** Resolution of the goal mouth and goalie position histograms (mm). */
const GAP_BIN = 5;
const GOALIE_BIN = 10;
/** Longer gaps between counted frames (pauses, the ball elsewhere) do not count as time (s). */
const MAX_FRAME_TIME = 0.1;
/** The goalie stands still while it stays within this distance (mm) ... */
const STILL_RANGE = 8;
/** ... for at least this long (s); then the position counts as a stop. */
const STOP_MIN = 0.2;
/** After this long without a reception, leave the outcome unknown (s). */
const PASS_WINDOW = 2;
/** A possession change on its own is weaker evidence than a measured pass. */
const TRANSFER_WINDOW = 1;
/** Two positions further apart in time cannot establish the direction of a kick. */
const KICK_GAP = 0.16;
/** A rod must keep the ball this long to distinguish a catch from a deflection. */
const RECEPTION_TIME = 0.13;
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
  open: {y: number; share: number}[];
  /** Per goalie position, from near to far: share of the time it stood there. */
  goalie: {y: number; share: number}[];
  /** Times the goalie went from one zone to another. */
  goalieMoves: number;
  /** Most frequent runs of three goalie zones, e.g. middle → far → middle. */
  sequences: {zones: Zone[]; count: number; share: number}[];
  /** How often the goalie went from one zone (first key) to another (second key). */
  transitions: Record<Zone, Record<Zone, number>>;
  /** How long the goalie stays put (s) and how regular that is (spread / mean). */
  dwell: {mean: number; variation: number} | null;
  /** Share of the time the goalie stood in the zone the ball was in. */
  followsBall: number | null;
  /** How often a straight gap opened in each third of the goal and how long it stayed open (s). */
  gapOpenings: {zone: Zone; count: number; meanDuration: number}[];
  /** All routes, including attempts awaiting review. */
  passAttempts: number;
  /** Confirmed 5 → 3 attempts only, like passOptions and passFrom. */
  passes: number;
  /** Pass options of the scouted 5-man rod, most frequent first. */
  passOptions: PassOption[];
  /** Where on the 5-man rod the passes started. */
  passFrom: {zone: Zone; share: number}[];
  shots: number;
  goals: number;
  /** Where the shots of the 3-man rod went (thirds from near to far, null = wide). */
  shotZones: {zone: Zone | null; count: number; share: number; goals: number}[];
  /** Shot types, most frequent first. */
  shotTypes: ShotType[];
  /** How the shots were set up: pulled, pushed or from standing. */
  shotSetups: {setup: ShotStyle['setup']; share: number}[];
  avgKmh: number | null;
  maxKmh: number | null;
  /** How long the 3-man rod held the ball before a shot, on average (s). */
  avgHoldShot: number | null;
  /** How long the 5-man rod held the ball before a pass, on average (s). */
  avgHoldPass: number | null;
}

export interface PassRecord {
  /** Older recordings contain only midfield → attack. */
  fromRod?: RodRole;
  targetRod?: RodRole;
  outcome?: 'received' | 'intercepted' | 'recovered' | 'blocked' | 'unseen' | 'missed';
  /** Possession or a deflection suggests a pass whose flight could not be verified. */
  inferred?: boolean;
  /** A short touch at the attack rod was followed by possession at the opposing midfield. */
  returnedFromAttack?: boolean;
  receivedBy?: RodRole;
  from: Zone;
  line: PassLine;
  zone: Zone;
  success: boolean;
  /** Stream time of the pass (s); missing in older recordings. */
  time?: number;
  /** How long the passing rod had the ball before (s), if it was seen. */
  hold?: number;
}

interface PassOrigin extends Point {
  rod: Rod;
  since: number;
  last: number;
  /** Furthest measured point in the initial forward movement, before a possible rebound. */
  flight?: {point: Point; time: number; measured: boolean};
  /** Lateral reversal measured at a side wall during forward travel. */
  bank?: boolean;
  coveredAtOpponent?: number;
  cover?: {point: Point; time: number; seen: number; returning: number};
  deflected?: boolean;
  blocked?: boolean;
  attackContact?: number;
  event?: ShotEvent;
}

/** A shot of the scouted team. */
export interface ShotRecord {
  defence?: DefencePattern[];
  /** Rod it came from; missing in recordings made when only the 3-man rod was scouted. */
  role?: RodRole;
  /** Third of the goal it went at, seen from the observer; null if wide. */
  zone: Zone | null;
  estimated?: boolean;
  setup: ShotStyle['setup'];
  pinned: boolean;
  pin?: ShotStyle['pin'];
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
  /** Absent in older games. A break separates two stretches of visible play. */
  possessions?: Possession[];
  breaks?: number[];
  /** A hard boundary (goal, camera cut or missing frames), even if the ball was already lost. */
  cuts?: number[];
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
  private readonly defenceMotion = new DefenceMotion();
  private team: Team = 'away';
  private possession!: PossessionLog;
  private openTime = new Float64Array(0);
  private goalieTime = new Float64Array(0);
  private seconds = 0;
  private lastTime: number | null = null;
  private gapFrom = 0;
  private goalieFrom = 0;
  private goalieRange = 0;

  // Goalie stops and moves
  private anchor: {y: number; since: number; stop: boolean} | null = null;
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
  private control: {role: RodRole; since: number; last: number} | null = null;

  // Forward passes between own rods
  private origin: PassOrigin | null = null;
  private passRecords: PassRecord[] = [];
  private reception: {since: number; last: number; rod: number; x: number} | null = null;

  // Shots of the 3-man rod
  private pendingShot: {record: ShotRecord; until: number | null} | null = null;
  private shotRecords: ShotRecord[] = [];

  constructor(
    private readonly profile: TableProfile,
    team: Team = 'away',
    // Only in a prescribed exercise do we know that a long ball was meant as a pass.
    private readonly training = false,
  ) {
    this.reset(team);
  }

  get scoutedTeam(): Team {
    return this.team;
  }

  /** Starts over, optionally with the other team. */
  reset(team: Team = this.team): void {
    this.team = team;
    this.possession = new PossessionLog(team, CONTROL_SPEED, AT_ROD);
    this.defenceMotion.clear();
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
    this.passRecords = [];
    this.origin = this.reception = null;
    this.pendingShot = null;
    this.shotRecords = [];
  }

  add(result: FrameResult): void {
    result = forStatistics(result);
    if (this.possession.add(result) && !result.goal) {
      this.control = null;
      this.clearPass();
    }
    this.defenceMotion.observe(result, this.team);
    this.trackControl(result);
    this.trackPass(result);
    this.trackShot(result);
    if (result.goal) this.defenceMotion.clear();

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
      ...this.possession.snapshot(),
      passes: [...this.passRecords, ...this.unresolvedPass()],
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
      // The estimated place of a covered ball can prolong control, but not establish it.
      if (result.speed < CONTROL_SPEED && !result.coveredBall) {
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
      // A sharp release and its blurred arrival can report the same launch
      // twice. Keep the original setup, speed and possession duration.
      const current = this.pendingShot?.record;
      if (event.trail?.length && current?.time === event.time && current.role === rod.role) {
        if (result.goal === this.team) current.scored = true;
        return;
      }
      this.finishShot();
      const mouth = goalMouth(this.profile);
      const r = this.profile.ballDiameter / 2;
      const y = shotCrossing(this.profile, event);
      const inside = y !== null && y >= mouth.min - r && y <= mouth.max + r;
      const style = event.style;
      this.pendingShot = {
        record: {
          role: rod.role,
          defence: this.defenceMotion.describe(this.profile, event),
          zone: inside
            ? this.zoneIn(Math.min(mouth.max, Math.max(mouth.min, y)), mouth.min, mouth.max)
            : null,
          estimated: style?.estimated,
          setup: style?.setup ?? 'stand',
          pinned: style?.pinned ?? false,
          pin: style?.pin,
          line: style?.line ?? 'straight',
          speedKmh: event.speedKmh,
          scored: result.goal === this.team,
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

  private unresolvedPass(): PassRecord[] {
    const start = this.origin;
    if (!start) return [];
    const flight = start.flight;
    if (start.deflected && flight?.measured) {
      return [{...this.describePass(start), success: false, outcome: 'blocked'}];
    }
    if (this.training && flight?.measured && (start.event || start.last - start.since >= 0.08)) {
      // A measured run beyond the last possible receiving foot is evidence of
      // an uncaught pass. A missing ball before the row is inconclusive.
      const last = this.profile.rods.find((r) => r.team === this.team && r.role === 'attack')!;
      if ((flight.point.x - last.x) * attackDirection(this.team) > AT_ROD)
        return [{...this.describePass(start), success: false, outcome: 'missed'}];
    }
    if (!start.event) return [];
    return [{...this.describePass(start), success: false, outcome: 'unseen'}];
  }

  private clearPass(): void {
    this.passRecords.push(...this.unresolvedPass());
    this.origin = this.reception = null;
  }

  /**
   * The shot detector deliberately ignores slower kicks. Follow their forward component from
   * settled possession instead. Only raw positions can establish a launch or a change of hands.
   */
  private trackPass(result: FrameResult): void {
    const {event, time, ball} = result;
    const direction = attackDirection(this.team);
    const longPass =
      this.training &&
      event?.kind === 'shot' &&
      event.rod?.team === this.team &&
      (event.rod.role === 'midfield' || event.rod.role === 'defense');
    if (!longPass && (result.goal || event?.kind === 'shot')) {
      this.clearPass();
      return;
    }
    const previous = this.origin;
    if (previous) {
      const window = previous.event ? PASS_WINDOW : TRANSFER_WINDOW;
      const settling = this.reception && time - this.reception.last <= KICK_GAP;
      const until = previous.last + window + (settling ? RECEPTION_TIME + KICK_GAP : 0);
      if (time < previous.last || time > until) this.clearPass();
    }
    if (
      (event?.kind === 'pass' || longPass) &&
      event.rod?.team === this.team &&
      event.rod.role !== 'attack' &&
      (event.to.x - event.from.x) * direction >= this.profile.ballDiameter * 2
    ) {
      // A delayed classification can describe the same kick already being tracked.
      if (
        !this.training ||
        this.origin?.rod.index !== event.rod.index ||
        Math.abs(this.origin.last - event.time) > KICK_GAP
      )
        this.clearPass();
      this.origin = {
        ...event.from,
        rod: event.rod,
        since: event.time - (this.holdFor(event) ?? 0),
        last: event.time,
        event,
        flight: {point: event.to, time, measured: true},
      };
      return;
    }
    const rod = result.lanes?.rod;
    const start = this.origin;
    if (!ball) {
      // Partial edges may show a deflection after a measured launch. They
      // cannot start a pass or establish who controls the returning ball.
      const opponent = start && this.profile.rods[start.rod.index + direction];
      if (start && opponent && result.coveredBall && result.tracked)
        this.observeReturn(start, opponent, result.tracked, time);
      if (
        start?.flight &&
        result.coveredBall &&
        result.tracked &&
        opponent &&
        opponent.team !== this.team &&
        Math.abs(result.tracked.x - opponent.x) <= AT_ROD &&
        time - start.flight.time < KICK_GAP
      ) {
        start.coveredAtOpponent = time;
      }
      return;
    }
    if (start && !start.event) {
      // A quick lateral pull still belongs to the same holder. Use the last
      // visible contact instead of starting the flight before the pull.
      const diameter = this.profile.ballDiameter;
      if (
        !start.flight &&
        rod?.index === start.rod.index &&
        result.speed >= CONTROL_SPEED &&
        time > start.last &&
        time - start.last <= KICK_GAP &&
        Math.abs(ball.x - start.x) < diameter / 4 &&
        Math.abs(ball.y - start.y) > 2 * Math.abs(ball.x - start.x) &&
        Math.abs(ball.x - rod.x) < AT_ROD
      ) {
        start.last = time;
        start.x = ball.x;
        start.y = ball.y;
        return;
      }
      this.observeLaunch(start, ball, time);
    }
    if (!rod || result.speed >= CONTROL_SPEED) return;
    const atRod = Math.abs(ball.x - rod.x) <= AT_ROD;
    const own = rod.team === this.team;
    const canStart = atRod && own && rod.role !== 'attack';
    const blocked = start && this.isBlock(start, ball, time);
    if (start && blocked) start.blocked = true;
    if (!atRod && !blocked) return;

    if (!start || (rod.index === start.rod.index && !blocked)) {
      if (!canStart || start?.event) return;
      // Do not move the origin onto a departing ball just because the smoothed speed lags.
      if (start?.flight && time - start.flight.time < KICK_GAP) return;
      const since =
        start && time - start.last < 0.25 && Math.abs(ball.x - start.x) < this.profile.ballDiameter
          ? start.since
          : time;
      this.origin = {rod, since, last: time, ...ball};
      this.reception = null;
      return;
    }

    const success = own && (rod.x - start.rod.x) * direction > 0;
    // A drive through all friendly rows into the opposing goal area may be a shot.
    const intercepted =
      !own &&
      (rod.x - start.rod.x) * direction > 0 &&
      (rod.role === 'midfield' || rod.role === 'attack');
    const dx = (ball.x - start.x) * direction;
    // The goalie and the defence are adjacent. The ball can enter the second rod's
    // reach before it has moved far enough to distinguish a pass from a short dribble.
    if (!start.event && success && start.rod.role === 'goalie' && dx < 90) return;
    if (
      !start.event &&
      (start.last - start.since < 0.08 || (!blocked && ((!success && !intercepted) || dx < 90)))
    ) {
      this.origin = canStart ? {rod, since: time, last: time, ...ball} : null;
      this.reception = null;
      return;
    }

    // A hand restart can appear on opposite sides of the centre spot. An interception
    // needs a quick crossing or an observed kick. A brush at the three isn't a catch.
    if (success && rod.role === 'attack') start.attackContact = time;
    const returned =
      intercepted &&
      rod.role === 'midfield' &&
      start.attackContact !== undefined &&
      time - start.attackContact <= 0.4;
    const arrival = this.reception;
    const fresh =
      !arrival ||
      arrival.rod !== rod.index ||
      time - arrival.last > KICK_GAP ||
      Math.abs(ball.x - arrival.x) > this.profile.ballDiameter * 0.75;
    if (fresh && intercepted && !start.flight && !returned && time - start.last > 0.35) {
      this.clearPass();
      return;
    }
    const reception = fresh ? {since: time, last: time, rod: rod.index, x: ball.x} : arrival;
    reception.last = time;
    this.reception = reception;
    // A measured trip to the opponent and back proves the block even if the ball keeps rolling.
    const rebounded =
      blocked &&
      own &&
      start.flight?.measured &&
      (start.flight.point.x - ball.x) * direction > 2 * this.profile.ballDiameter;
    if (!start.event && !rebounded && time - reception.since < (returned ? 0.075 : RECEPTION_TIME))
      return;

    this.passRecords.push({
      ...this.describePass(start, atRod ? rod : undefined, ball),
      success,
      outcome: success ? 'received' : !atRod ? 'blocked' : own ? 'recovered' : 'intercepted',
      receivedBy: atRod ? rod.role : undefined,
      returnedFromAttack: returned || undefined,
    });
    this.origin = canStart ? {rod, since: reception.since, last: time, ...ball} : null;
    this.reception = null;
  }

  /** Require a moving, continuous outline on both legs of a turn. A short
   * occlusion, a stationary pin or reconstructed display poses do not qualify. */
  private observeReturn(start: PassOrigin, opponent: Rod, point: Point, time: number) {
    const flight = start.flight;
    if (
      !flight?.measured ||
      start.deflected ||
      opponent.team === this.team ||
      start.rod.role !== 'midfield' ||
      time - flight.time > CONTROL_GAP
    )
      return;
    const d = this.profile.ballDiameter;
    const direction = attackDirection(this.team);
    const prior = start.cover;
    if (!prior || time - prior.time > KICK_GAP / 2 || time <= prior.time) {
      start.cover =
        time - flight.time <= KICK_GAP &&
        (point.x - flight.point.x) * direction > d &&
        Math.abs(point.x - opponent.x) < AT_ROD
          ? {point, time, seen: 1, returning: 0}
          : undefined;
      return;
    }
    prior.time = time;
    const retreat = (prior.point.x - point.x) * direction;
    if (Math.abs(point.x - opponent.x) < AT_ROD && retreat < d) {
      prior.seen++;
      prior.returning = 0;
      if (retreat < 0) prior.point = point;
    } else if (
      prior.seen >= 3 &&
      retreat >= 1.5 * d &&
      Math.abs(point.x - start.x) < Math.abs(point.x - opponent.x) &&
      Math.abs(point.y - prior.point.y) > d
    ) {
      prior.returning++;
      if (prior.returning >= 4) start.deflected = true;
    } else prior.returning = 0;
  }

  private observeLaunch(start: PassOrigin, ball: Point, time: number): void {
    const dt = time - start.last;
    if (dt <= 0 || dt > 2 * KICK_GAP || start.last - start.since < 0.08) return;
    const direction = attackDirection(this.team);
    const dx = (ball.x - start.x) * direction;
    const previous = start.flight;
    if (dx < this.profile.ballDiameter * 0.8 || dx / dt < CONTROL_SPEED) return;
    if (!previous) {
      if (dt <= KICK_GAP) start.flight = {point: ball, time, measured: false};
      return;
    }
    // A lone change between two still rods only establishes a possible pass.
    const advance = (ball.x - previous.point.x) * direction;
    const gap = time - previous.time;
    if (gap > 0 && gap <= KICK_GAP && advance / gap > CONTROL_SPEED / 2) {
      const wall = this.profile.ballDiameter / 2;
      const edge = previous.point.y;
      const incoming = edge - start.y,
        outgoing = ball.y - edge;
      if (
        Math.min(edge, this.profile.width - edge) <= wall * 2 &&
        incoming * outgoing < 0 &&
        Math.min(Math.abs(incoming), Math.abs(outgoing)) >= wall
      )
        start.bank = true;
      start.flight = {point: ball, time, measured: true};
    }
  }

  /** A kick stops short of the target and reverses or is deflected between the two rows. */
  private isBlock(start: PassOrigin, ball: Point, time: number): boolean {
    const {flight} = start;
    if (!flight || time - (start.event?.time ?? flight.time) < 0.05) return false;
    const direction = attackDirection(this.team);
    const next = this.profile.rods[start.rod.index + direction];
    if (!next || next.team === this.team) return false;
    const diameter = this.profile.ballDiameter;
    const reached = (flight.point.x - start.rod.x) * direction;
    if (
      reached < diameter * 1.25 ||
      (ball.x - next.x) * direction > AT_ROD ||
      (ball.x - start.rod.x) * direction < -AT_ROD
    )
      return false;
    if (start.blocked) return true;
    if (
      start.coveredAtOpponent !== undefined &&
      time - start.coveredAtOpponent < CONTROL_GAP &&
      Math.abs(ball.x - start.rod.x) < Math.abs(ball.x - next.x)
    )
      return true;
    const retreat = (flight.point.x - ball.x) * direction;
    const deflected =
      (flight.point.y - start.y) * (ball.y - flight.point.y) < 0 &&
      Math.abs(ball.y - flight.point.y) >= diameter &&
      retreat > -diameter;
    return retreat >= diameter / 2 || deflected;
  }

  private describePass(
    start: PassOrigin,
    receiver?: Rod,
    arrival?: Point,
  ): Omit<PassRecord, 'success'> {
    const direction = attackDirection(this.team);
    const point = start.flight?.point ?? arrival!;
    // A longer pass can skip a friendly rod. If intercepted, use the next own row ahead
    // of the block. The actual receiving row always takes precedence.
    const targets = this.profile.rods
      .filter((r) => r.team === this.team && (r.x - start.rod.x) * direction > 0)
      .sort((a, b) => (a.x - b.x) * direction);
    const target =
      targets.find((r) => r.index === receiver?.index) ??
      targets.find((r) => (r.x - point.x) * direction >= -AT_ROD) ??
      targets[targets.length - 1]!;
    const dx = point.x - start.x;
    const slope = (point.y - start.y) / dx;
    const bank = start.bank || start.event?.bank;
    const y = bank ? point.y : start.y + slope * (target.x - start.x);
    return {
      fromRod: start.rod.role,
      targetRod: target.role,
      time: start.last,
      hold: start.since < start.last ? start.last - start.since : undefined,
      inferred: !start.flight?.measured || undefined,
      from: this.zoneIn(start.y, 0, this.profile.width),
      line: bank ? 'bank' : Math.abs(slope) <= STRAIGHT_SLOPE ? 'straight' : 'angled',
      zone: this.zoneIn(Math.min(this.profile.width, Math.max(0, y)), 0, this.profile.width),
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

function dwellOf(times: number[]): {mean: number; variation: number} | null {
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
    possessions: list.every((d) => d.possessions) ? list.flatMap((d) => d.possessions!) : undefined,
    cuts: list.every((d) => d.cuts) ? list.flatMap((d) => d.cuts!) : undefined,
    breaks: list.every((d) => d.breaks) ? list.flatMap((d) => d.breaks!) : undefined,
    passes: list.flatMap((d) => d.passes),
    shots: list.flatMap((d) => d.shots ?? []),
    openingEvents: list.flatMap((d) => d.openingEvents ?? []),
    goalieStops: list.flatMap((d) => d.goalieStops ?? []),
    goalieRuns: list.flatMap((d) => d.goalieRuns ?? []),
  };
}

export function confirmedPass(pass: PassRecord): boolean {
  return !pass.inferred && pass.outcome !== 'unseen';
}

/** Player reports and historical rates are specifically for 5 → 3. */
export function confirmedMidfieldPass(pass: PassRecord): boolean {
  return (
    (pass.fromRod ?? 'midfield') === 'midfield' &&
    (pass.targetRod ?? 'attack') === 'attack' &&
    confirmedPass(pass)
  );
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
  // Only confirmed outcomes contribute to player statistics.
  const passes = data.passes.filter(confirmedMidfieldPass);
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
    passAttempts: data.passes.length,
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
  const passes = data.passes.filter((pass) => playsRole(positions, pass.fromRod ?? 'midfield'));
  const possessions = data.possessions?.filter((p) => playsRole(positions, p.role));
  if (positions.defense) {
    return {...data, passes, shots, possessions};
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
    possessions,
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
