import {computed, signal, type WritableSignal} from '@angular/core';
import type {
  GameData,
  GameFormat,
  GameLineup,
  GameMarker,
  GameSegment,
  GameSet,
  GameVideo,
  StoredGame,
} from '../core/models';
import {swappedLineup} from '../core/player-data';
import type {ScoutingStore} from '../core/scouting-store';
import {gameNotes} from '../players/insights';
import type {FrameResult} from '../vision/frame-analyzer';
import {
  mergeScoutingData,
  Scouting,
  scoutingReport,
  type ScoutingData,
  type ScoutingReport,
} from '../vision/scouting';
import type {RodRole, TableProfile, Team} from '../vision/table';
import type {SceneClipper} from './scene-clipper';
import {
  countGoal,
  endSet,
  finalScore,
  NO_SCORE,
  readCounter,
  settle,
  type Score,
} from './score-keeper';
import {ShotLog} from './shot-log';

/** A goal recognised again within this time is the same goal, e.g. on a still frame (s). */
const GOAL_REPEAT = 2;

export const NO_LINEUP: GameLineup = {
  homeAttackId: null,
  homeDefenseId: null,
  awayAttackId: null,
  awayDefenseId: null,
};

/**
 * The game being analysed: both teams are observed at once – defence, goalie habits, passes and
 * shots of every rod –, recognised goals count for the score, and every shot is kept for the
 * statistics. Who played where is only needed when the game is saved.
 */
export class GameAnalysis {
  readonly format = signal<GameFormat>('2v2');
  readonly lineup = signal<GameLineup>(NO_LINEUP);
  readonly title = signal('');
  /** Goals of the current set, finished sets, and what the counters at the table say. */
  readonly result = signal<Score>(NO_SCORE);
  readonly score = computed(() => this.result().goals);
  readonly active = signal(false);
  /** A video started over: observing stopped so nothing counts twice. */
  readonly paused = signal(false);
  readonly shots: ShotLog;
  readonly reports: WritableSignal<Record<Team, ScoutingReport>>;
  /** Moments marked by hand, newest first. */
  readonly markers = signal<GameMarker[]>([]);
  /** Team and rod that have the ball now, for marking the right player. */
  readonly atBall = signal<{ team: Team; role: RodRole } | null>(null);
  /** Teams whose players stand the other way round than at the start of the game. */
  readonly swapped = signal<Team[]>([]);
  /** How often players swapped positions in this game. */
  readonly swaps = signal(0);

  readonly hasData = computed(() => {
    const {home, away} = this.reports();
    return (
      this.shots.shots().length > 0 ||
      home.seconds + away.seconds > 0 ||
      home.passAttempts + away.passAttempts > 0 ||
      this.score().home + this.score().away + this.result().sets.length > 0 ||
      this.markers().length > 0
    );
  });

  private readonly teams: Record<Team, Scouting>;
  /** Stream time up to which the video has been observed. */
  private observedUntil = -Infinity;
  /** Last counted shot and goal: stepping back and forth through a video shows them again. */
  private shotsUntil = -Infinity;
  private goalsUntil = -Infinity;
  private countersUntil = -Infinity;
  private goals: { team: Team; time: number }[] = [];
  /** Stream time of the last analysed frame, also while not observing. */
  private lastTime = 0;
  /** Stream time of the first observed frame. */
  private observedFrom: number | null = null;
  /** The video being analysed, null for camera and simulator. */
  private video: Omit<GameVideo, 'slowMotion'> | null = null;
  private slowMotion = 1;
  /** The stretches before the last position swap; the current one is counted in `teams`. */
  private segments: GameSegment[] = [];
  /** Stream time the current stretch began, null before the first swap. */
  private segmentFrom: number | null = null;

  /** @param clipper keeps clips of the goals and markers; without one, the game has none */
  constructor(
    private readonly profile: TableProfile,
    readonly clipper: SceneClipper | null = null,
  ) {
    this.teams = {home: new Scouting(profile, 'home'), away: new Scouting(profile, 'away')};
    this.shots = new ShotLog(profile);
    this.reports = signal(this.currentReports());
  }

  start(): void {
    this.active.set(true);
    this.paused.set(false);
  }

  stop(): void {
    this.active.set(false);
  }

  /** Called for every analysed frame; `fromFile` for videos, which may loop or be rewound. */
  add(result: FrameResult, fromFile: boolean): void {
    this.lastTime = result.time;
    const rod = result.lanes?.rod;
    const holder =
      rod && (result.ball ?? result.tracked) ? {team: rod.team, role: rod.role} : null;
    const current = this.atBall();
    if (holder?.team !== current?.team || holder?.role !== current?.role) {
      this.atBall.set(holder);
    }
    this.clipper?.update();
    if (!this.active()) {
      return;
    }
    if (fromFile && result.time < this.observedUntil - 0.5) {
      this.active.set(false);
      this.paused.set(true);
      return;
    }
    this.observedUntil = Math.max(this.observedUntil, result.time);
    this.observedFrom ??= result.time;
    this.teams.home.add(result);
    this.teams.away.add(result);
    const event = result.event;
    if (event?.kind === 'shot' && event.time > this.shotsUntil) {
      this.shots.addShot(event);
      this.shotsUntil = event.time;
    }
    if (result.goal && result.time > this.goalsUntil + GOAL_REPEAT) {
      this.shots.goal(result.goal, result.time);
      this.changeScore(result.goal, 1);
      this.goals.push({team: result.goal, time: result.time});
      this.goalsUntil = result.time;
      this.clipper?.goal(result.time, Number.isFinite(this.shotsUntil) ? this.shotsUntil : null);
    }
    const {counter, time} = result;
    if (counter && time > this.countersUntil) {
      this.result.update((score) => readCounter(score, counter, time));
      this.countersUntil = time;
    }
  }

  /** Marks the current moment, e.g. "Ballverlust" of the striker at the ball. */
  mark(label: string, playerId: string | null, team: Team | null): void {
    this.markers.update((list) => [{time: this.lastTime, label, playerId, team}, ...list]);
    this.clipper?.marker(this.lastTime, playerId);
  }

  /**
   * The players of a team swap attack and defence (2 gegen 2): what was counted so far stays with
   * the old positions, from now on it goes to the new ones.
   */
  swap(team: Team): void {
    this.segments.push(this.currentSegment());
    this.teams.home.reset('home');
    this.teams.away.reset('away');
    this.segmentFrom = this.lastTime;
    this.swapped.update((list) =>
                          list.includes(team) ? list.filter((t) => t !== team) : [...list, team],
    );
    this.swaps.update((n) => n + 1);
    this.lineup.update((lineup) => swappedLineup(lineup, [team]));
    this.refresh();
  }

  /** The lineup at the start of the game; `lineup` is the current one, after swaps. */
  startLineup(): GameLineup {
    return swappedLineup(this.lineup(), this.swapped());
  }

  changeScore(team: Team, delta: number): void {
    this.result.update((score) => countGoal(score, team, delta));
  }

  /** The score of the current set moves to the finished ones. */
  endSet(): void {
    this.result.update((score) => endSet(score, this.lastTime));
  }

  /** The counter at the table shows another score: take it over or keep ours. */
  settle(takeOver: boolean): void {
    this.result.update((score) => settle(score, takeOver));
  }

  /** Finished sets corrected by hand. */
  changeSets(sets: readonly GameSet[]): void {
    this.result.update((score) => ({...score, sets}));
  }

  /** Refreshes the reports shown while observing; cheap enough a few times per second. */
  refresh(): void {
    this.reports.set(this.currentReports());
  }

  snapshot(): GameData {
    const segments =
      this.segments.length > 0 ? [...this.segments, this.currentSegment()] : undefined;
    return {
      teams: segments
             ? {home: this.merged(segments, 'home'), away: this.merged(segments, 'away')}
             : {home: this.teams.home.snapshot(), away: this.teams.away.snapshot()},
      segments,
      video: this.video ? {...this.video, slowMotion: this.slowMotion} : undefined,
      goals: [...this.goals],
      sets: finalScore(this.result(), this.lastTime).sets,
      markers: [...this.markers()].reverse(),
      start: this.observedFrom ?? undefined,
    };
  }

  /** For finding the scenes in the video file later. */
  setSlowMotion(factor: number): void {
    this.slowMotion = factor;
  }

  /** Starts a new game; format and lineup stay, the next game is often the same pairing. */
  reset(): void {
    this.teams.home.reset('home');
    this.teams.away.reset('away');
    this.shots.clear();
    this.result.set(NO_SCORE);
    this.markers.set([]);
    this.clipper?.clear();
    // The players keep standing as they do now: that is the lineup of the next game.
    this.segments = [];
    this.segmentFrom = null;
    this.swapped.set([]);
    this.swaps.set(0);
    this.goals = [];
    this.observedFrom = null;
    this.observedUntil = -Infinity;
    this.shotsUntil = -Infinity;
    this.goalsUntil = -Infinity;
    this.countersUntil = -Infinity;
    this.active.set(false);
    this.paused.set(false);
    this.refresh();
  }

  /** A new video or camera: what follows is a new stretch of stream time. */
  newSource(title: string, video: Omit<GameVideo, 'slowMotion'> | null = null): void {
    this.observedUntil = -Infinity;
    this.shotsUntil = -Infinity;
    this.goalsUntil = -Infinity;
    this.countersUntil = -Infinity;
    this.paused.set(false);
    this.title.set(title);
    this.video = video;
  }

  private currentReports(): Record<Team, ScoutingReport> {
    if (this.segments.length === 0) {
      return {home: this.teams.home.report(), away: this.teams.away.report()};
    }
    const segments = [...this.segments, this.currentSegment()];
    return {
      home: scoutingReport(this.merged(segments, 'home'), this.profile),
      away: scoutingReport(this.merged(segments, 'away'), this.profile),
    };
  }

  private currentSegment(): GameSegment {
    return {
      from: this.segmentFrom ?? this.observedFrom ?? this.lastTime,
      swapped: [...this.swapped()],
      teams: {home: this.teams.home.snapshot(), away: this.teams.away.snapshot()},
    };
  }

  private merged(segments: GameSegment[], team: Team): ScoutingData {
    return mergeScoutingData(segments.map((s) => s.teams[team]))!;
  }
}

/**
 * Saves the analysed game with the strengths and weaknesses found for its players and starts a
 * new one. In 1 gegen 1 each team's player stands for attack and defence.
 */
export async function saveAnalysedGame(
  analysis: GameAnalysis,
  store: ScoutingStore,
  profile: TableProfile,
): Promise<{ game: StoredGame; notes: number }> {
  const data = analysis.snapshot();
  const format = analysis.format();
  const picked = analysis.startLineup();
  const lineup: GameLineup =
    format === '1v1'
    ? {...picked, homeDefenseId: picked.homeAttackId, awayDefenseId: picked.awayAttackId}
    : picked;
  const {score} = finalScore(analysis.result(), 0);
  const notes = gameNotes({...lineup, data}, profile);
  const clips = (await analysis.clipper?.take()) ?? [];
  const game = await store.saveGame(
    {
      title: analysis.title().trim() || 'Spiel',
      playedAt: new Date().toISOString(),
      format,
      ...lineup,
      scoreHome: score.home,
      scoreAway: score.away,
      data,
    },
    notes,
  );
  await store.saveClips(game.id, clips);
  analysis.reset();
  return {game, notes: notes.length};
}
