import type { Game } from '../core/models';
import { gameParts } from '../core/player-data';
import { DEFENCE_STEP, type DefencePattern } from '../vision/defence-motion';
import type { ShotRecord } from '../vision/scouting';
import type { Team } from '../vision/table';

export const BEFORE_SHOT = 3 * DEFENCE_STEP;
type Relation = 'together' | 'opposite' | 'mixed';
type Line = 'both' | 'goalie' | 'defense' | 'covered' | 'open' | 'unknown';

export interface DefenceScene {
  defender: Team;
  playerId: string | null;
  time: number;
  shot: ShotRecord;
  patterns: DefencePattern[];
  timing: { relation: Relation; same: number; total: number } | null;
  before: Line;
  release: Line;
  regular: boolean;
  change: 'closed' | 'opened' | null;
}

/** Count displacements over shared clock intervals, never pairs of independent stop counts.
 * Both rods must return twice and move in both directions. A single slide isn't a pattern. */
function pairedSteps(goalie?: DefencePattern, defense?: DefencePattern): DefenceScene['timing'] {
  if (
    !goalie?.steps ||
    !defense?.steps ||
    goalie.reversals < 2 ||
    defense.reversals < 2 ||
    goalie.steps.length !== defense.steps.length
  )
    return null;

  let total = 0,
    same = 0,
    positiveG = 0,
    positiveD = 0;
  let first = -1,
    last = -1;
  for (let i = 0; i < goalie.steps.length; i++) {
    const g = goalie.steps[i],
      d = defense.steps[i];
    if ((g !== '+' && g !== '-') || (d !== '+' && d !== '-')) continue;
    if (first < 0) first = i;
    last = i;
    if (g === d) same++;
    if (g === '+') positiveG++;
    if (d === '+') positiveD++;
    total++;
  }
  if (
    total < 6 ||
    (last - first + 1) * DEFENCE_STEP < 0.8 ||
    Math.min(positiveG, positiveD, total - positiveG, total - positiveD) < 2
  )
    return null;
  return {
    relation: same >= 0.8 * total ? 'together' : total - same >= 0.8 * total ? 'opposite' : 'mixed',
    same,
    total,
  };
}

function status(rod: DefencePattern | undefined, stepsAgo: number) {
  const snapshot = rod?.coverage?.at(-1 - stepsAgo);
  if (snapshot === 'x') return true;
  if (snapshot === '.') return false;
  // Older recordings carry only a single reading at release.
  if (!stepsAgo && !rod?.coverage) return rod?.coversLine;
  return undefined;
}

function lineAt(
  goalie: DefencePattern | undefined,
  defense: DefencePattern | undefined,
  stepsAgo: number,
): Line {
  const g = status(goalie, stepsAgo),
    d = status(defense, stepsAgo);
  if (g && d) return 'both';
  if (g) return d === false ? 'goalie' : 'covered';
  if (d) return g === false ? 'defense' : 'covered';
  return g === false && d === false ? 'open' : 'unknown';
}

export function defenceScenes(game: Game): DefenceScene[] {
  const rows: DefenceScene[] = [];
  for (const part of gameParts(game)) {
    for (const attacker of ['home', 'away'] as const) {
      const defender = attacker === 'home' ? 'away' : 'home';
      const playerId = defender === 'home' ? part.lineup.homeDefenseId : part.lineup.awayDefenseId;
      for (const shot of part.teams[attacker].shots ?? []) {
        if (shot.time === undefined || !Number.isFinite(shot.time)) continue;
        const patterns = shot.defence ?? [];
        const goalie = patterns.find((p) => p.role === 'goalie');
        const defense = patterns.find((p) => p.role === 'defense');
        const release = lineAt(goalie, defense, 0);
        const before =
          shot.time - BEFORE_SHOT >= Math.max(part.from, game.data.start ?? 0)
            ? lineAt(goalie, defense, 3)
            : 'unknown';
        const known = before !== 'unknown' && release !== 'unknown';
        rows.push({
          defender,
          playerId,
          time: shot.time,
          shot,
          patterns,
          timing: pairedSteps(goalie, defense),
          before,
          release,
          regular: patterns.some((p) => !!p.interval),
          change:
            known && before === 'open' && release !== 'open'
              ? 'closed'
              : known && release === 'open' && before !== 'open'
                ? 'opened'
                : null,
        });
      }
    }
  }
  return rows.sort((a, b) => a.time - b.time);
}

export function defenceCounts(rows: DefenceScene[]) {
  const observed = rows.filter((s) => s.patterns.length);
  const known = rows.filter((s) => s.before !== 'unknown' && s.release !== 'unknown');
  return {
    observed: observed.length,
    regular: observed.filter((s) => s.regular).length,
    comparable: known.length,
    closed: known.filter((s) => s.change === 'closed').length,
    opened: known.filter((s) => s.change === 'opened').length,
    paired: observed.filter((s) => s.timing).length,
    together: observed.filter((s) => s.timing?.relation === 'together').length,
    opposite: observed.filter((s) => s.timing?.relation === 'opposite').length,
  };
}
