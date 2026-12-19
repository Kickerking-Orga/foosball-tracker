import type {GameData} from '../core/models';
import {
  mergeScoutingData,
  type PassRecord,
  type ScoutingData,
  type ShotRecord,
} from '../vision/scouting';
import type {RodRole, Team} from '../vision/table';

/** A recognised shot or pass of a saved game, to be checked. */
export interface ReviewItem {
  kind: 'shot' | 'pass';
  team: Team;
  /** Stream time (s); it identifies the shot or pass. */
  time: number;
  shot?: ShotRecord;
  pass?: PassRecord;
}

export type ReviewEdit =
  | { action: 'remove' }
  | { action: 'goal'; scored: boolean }
  | { action: 'role'; role: RodRole }
  | { action: 'success'; success: boolean };

/** The shots and passes of a game that have a time, in order. */
export function reviewItems(data: GameData): ReviewItem[] {
  const items: ReviewItem[] = [];
  for (const team of ['home', 'away'] as const) {
    for (const shot of data.teams[team].shots ?? []) {
      if (shot.time !== undefined) {
        items.push({kind: 'shot', team, time: shot.time, shot});
      }
    }
    for (const pass of data.teams[team].passes) {
      if (pass.time !== undefined) {
        items.push({kind: 'pass', team, time: pass.time, pass});
      }
    }
  }
  return items.sort((a, b) => a.time - b.time);
}

/**
 * The game's counts with one shot or pass corrected or removed. After position swaps the stretch
 * that holds it is corrected, and the game's counts are added up from the stretches again.
 */
export function editGameData(
  data: GameData,
  item: Pick<ReviewItem, 'kind' | 'team' | 'time'>,
  edit: ReviewEdit,
): GameData {
  const fix = (counts: ScoutingData): ScoutingData => {
    if (item.kind === 'shot') {
      const shots = (counts.shots ?? []).flatMap((shot) =>
                                                   shot.time !== item.time ? [shot] : edit.action === 'remove' ? [] : [editShot(shot, edit)],
      );
      return {...counts, shots};
    }
    const passes = counts.passes.flatMap((pass) =>
                                           pass.time !== item.time ? [pass] : edit.action === 'remove' ? [] : [editPass(pass, edit)],
    );
    return {...counts, passes};
  };
  const segments = data.segments ?? [];
  if (segments.length === 0) {
    return {...data, teams: {...data.teams, [item.team]: fix(data.teams[item.team])}};
  }
  const fixed = segments.map((segment) => ({
    ...segment,
    teams: {...segment.teams, [item.team]: fix(segment.teams[item.team])},
  }));
  return {
    ...data,
    segments: fixed,
    teams: {
      home: mergeScoutingData(fixed.map((s) => s.teams.home))!,
      away: mergeScoutingData(fixed.map((s) => s.teams.away))!,
    },
  };
}

function editShot(shot: ShotRecord, edit: ReviewEdit): ShotRecord {
  if (edit.action === 'goal') {
    return {...shot, scored: edit.scored};
  }
  if (edit.action === 'role') {
    return {...shot, role: edit.role};
  }
  return shot;
}

function editPass(pass: PassRecord, edit: ReviewEdit): PassRecord {
  return edit.action === 'success' ? {...pass, success: edit.success} : pass;
}
