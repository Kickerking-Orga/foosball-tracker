import {computed, signal} from '@angular/core';
import {ZONES, type Zone} from '../vision/scouting';
import {shotCrossing, type ShotEvent} from '../vision/shot-detector';
import {shotStyleLabel} from '../vision/shot-style';
import {goalMouth, rodLabel, type Rod, type TableProfile, type Team} from '../vision/table';

/** A goal within this time after a shot of the same team counts for that shot (stream s). */
const GOAL_WINDOW = 2.5;

export interface RecordedShot {
  event: ShotEvent;
  recordedAt: string;
  /** Wall clock time of the shot. */
  at: number;
  /** Third of the goal the shot went at, seen from the shooter (near = own handle side); null if wide. */
  zone: Zone | null;
  scored: boolean;
}

export interface RodStats {
  key: string;
  label: string;
  shots: number;
  goals: number;
  maxKmh: number;
  avgKmh: number;
}

/** Every recognised shot of the game, per rod and type, with goals matched to the shot that caused them. */
export class ShotLog {
  readonly shots = signal<RecordedShot[]>([]);

  constructor(private readonly profile: TableProfile) {
  }

  readonly perRod = computed<RodStats[]>(() => {
    const groups = new Map<string, { rod: Rod; list: RecordedShot[] }>();
    for (const shot of this.shots()) {
      const rod = shot.event.rod;
      if (!rod) {
        continue;
      }
      const key = `${rod.team}-${rod.role}`;
      const group = groups.get(key) ?? {rod, list: []};
      group.list.push(shot);
      groups.set(key, group);
    }
    return [...groups.entries()].map(([key, {rod, list}]) => summary(key, rodLabel(rod), list));
  });

  /** Shots and goals per shot type (set-up and line), e.g. "Pin-Pull · gerade". */
  readonly perStyle = computed<RodStats[]>(() => {
    const groups = new Map<string, RecordedShot[]>();
    for (const shot of this.shots()) {
      if (!shot.event.style) {
        continue;
      }
      const label = shotStyleLabel(shot.event.style);
      groups.set(label, [...(groups.get(label) ?? []), shot]);
    }
    return [...groups.entries()]
      .map(([label, list]) => summary(label, label, list))
      .sort((a, b) => b.shots - a.shots);
  });

  readonly maxKmh = computed(() =>
                               this.shots().reduce((max, s) => Math.max(max, s.event.speedKmh), 0),
  );

  addShot(event: ShotEvent): void {
    const now = Date.now();
    const shot: RecordedShot = {
      event,
      recordedAt: new Date(now).toISOString(),
      at: now,
      zone: shotZone(this.profile, event),
      scored: false,
    };
    this.shots.update((list) => [shot, ...list].slice(0, 1000));
  }

  /**
   * Marks the latest shot of the scoring team as goal. Matched by stream time, so it also
   * holds for videos in slow motion.
   */
  goal(team: Team, time: number): void {
    this.shots.update((list) => {
      const index = list.findIndex(
        (s) =>
          !s.scored &&
          s.event.rod?.team === team &&
          s.event.time <= time &&
          time - s.event.time <= GOAL_WINDOW,
      );
      if (index < 0) {
        return list;
      }
      return list.map((s, i) => (i === index ? {...s, scored: true} : s));
    });
  }

  clear(): void {
    this.shots.set([]);
  }
}

function summary(key: string, label: string, list: RecordedShot[]): RodStats {
  const speeds = list.map((s) => s.event.speedKmh);
  return {
    key,
    label,
    shots: list.length,
    goals: list.filter((s) => s.scored).length,
    maxKmh: Math.max(...speeds),
    avgKmh: speeds.reduce((a, b) => a + b, 0) / speeds.length,
  };
}

/** Third of the goal a shot went at, seen from the shooter; null if it went wide. */
function shotZone(profile: TableProfile, event: ShotEvent): Zone | null {
  const rod = event.rod;
  if (!rod) {
    return null;
  }
  const y = shotCrossing(profile, event);
  const mouth = goalMouth(profile);
  const r = profile.ballDiameter / 2;
  if (y === null || y < mouth.min - r || y > mouth.max + r) {
    return null;
  }
  const t = (Math.min(mouth.max, Math.max(mouth.min, y)) - mouth.min) / (mouth.max - mouth.min);
  const index = t < 1 / 3 ? 0 : t < 2 / 3 ? 1 : 2;
  // Home players hold their handles at y = 0.
  return ZONES[rod.team === 'home' ? index : 2 - index]!;
}
