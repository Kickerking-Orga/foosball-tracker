import type {GameData, GameLineup} from '../core/models';
import type {FrameResult} from '../vision/frame-analyzer';
import {Scouting, mergeScoutingData} from '../vision/scouting';
import type {TableProfile} from '../vision/table';
import type {GoalChapter} from './goal-chapters';

/** Independent of the optional, manually started observation and of playback speed. */
export class MatchStats {
  private readonly home: Scouting;
  private readonly away: Scouting;
  private last = -Infinity;
  private prefix: GameData['teams'] | null = null;

  /** Preserve the completed prefix if the user stops the scan and resumes by playing. */
  resume(teams: GameData['teams'], until: number) {
    this.prefix = teams;
    this.last = until;
  }

  constructor(profile: TableProfile, training = false) {
    this.home = new Scouting(profile, 'home', training);
    this.away = new Scouting(profile, 'away', training);
  }

  add(frame: FrameResult): void {
    if (frame.time <= this.last) return;
    this.last = frame.time;
    this.home.add(frame);
    this.away.add(frame);
  }

  snapshot(): GameData['teams'] {
    const home = this.home.snapshot(),
      away = this.away.snapshot();
    if (!this.prefix) return {home, away};
    return {
      home: mergeScoutingData([this.prefix.home, home])!,
      away: mergeScoutingData([this.prefix.away, away])!,
    };
  }
}

/** Shift all source-clock times together when a recording begins during a stream. */
export function relativeFrame(frame: FrameResult, origin: number): FrameResult {
  const shot = frame.event;
  return {
    ...frame,
    time: frame.time - origin,
    event:
      shot && shot.time >= origin
        ? {
            ...shot,
            time: shot.time - origin,
            trail: shot.trail?.map((s) => ({...s, t: s.t - origin})),
          }
        : null,
  };
}

export function assignSlot(
  lineup: GameLineup,
  slot: keyof GameLineup,
  id: string | null,
): GameLineup {
  const next = {...lineup};
  if (id)
    for (const key of Object.keys(next) as (keyof GameLineup)[])
      if (next[key] === id) next[key] = null;
  next[slot] = id;
  return next;
}

export function gameGoals(goals: GoalChapter[], factor: number) {
  return goals.map((g) => ({team: g.team, time: g.at / factor}));
}
