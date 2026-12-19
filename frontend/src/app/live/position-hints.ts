import {formatNumber} from '../core/format';
import type {FrameResult} from '../vision/frame-analyzer';
import type {LaneKind} from '../vision/lanes';
import {ROD_NAMES} from '../vision/table';

/** A best ball position in words, shown below the picture. */
export interface PositionHint {
  kind: LaneKind;
  /** Number of the option, matching the ring in the picture; null if there is one per kind. */
  number: number | null;
  play: string;
  /** How to get there, e.g. "6,0 cm ziehen". */
  move: string;
  /** Gap in mm. */
  width: number;
}

const PLAY_LABELS: Record<LaneKind, string> = {shot: 'Schuss', bank: 'Bande', pass: 'Pass'};
/** Closer than this the ball already lies at the best position (mm). */
const IN_PLACE = 10;

/** Shown while no figure has the ball. */
export const NO_PLAY_YET =
  'Hat eine Figur den Ball, steht hier, wohin du ihn für Schuss und Pass bewegen solltest.';

/** Why a frame has no lines, for the hint below the picture. */
export function missingLines(result: FrameResult): string {
  if (!(result.ball ?? result.tracked)) {
    return 'Ball nicht erkannt – liegt er im Bild? Sonst die Kalibrierung prüfen.';
  }
  if (!result.lanes) {
    return 'Ball rollt oder ist bei keiner Figur – die Linien erscheinen, sobald eine Figur ihn hat.';
  }
  return NO_PLAY_YET;
}

/** Best positions in words: pulling moves the figures towards the player at the handles. */
export function positionHints(result: FrameResult): PositionHint[] {
  const analysis = result.positions;
  const ball = result.ball ?? result.tracked;
  if (!analysis || !ball) {
    return [];
  }
  const numbered = analysis.best.some((position) => position.rank > 0);
  return analysis.best.map((position) => {
    const dy = position.from.y - ball.y;
    // Home players stand on the y < 0 side, away players opposite.
    const pull = analysis.rod.team === 'home' ? dy < 0 : dy > 0;
    const target = position.lane.targetRod;
    return {
      kind: position.kind,
      number: numbered ? position.rank + 1 : null,
      play: target
            ? `Pass auf ${ROD_NAMES[target.role]}`
            : position.kind === 'shot'
              ? `Schuss ${position.straight ? 'gerade' : 'schräg'}`
              : PLAY_LABELS[position.kind],
      move:
        Math.abs(dy) < IN_PLACE
        ? 'Ball liegt richtig'
        : `${formatNumber(Math.abs(dy) / 10)} cm ${pull ? 'ziehen' : 'schieben'}`,
      width: position.width,
    };
  });
}
