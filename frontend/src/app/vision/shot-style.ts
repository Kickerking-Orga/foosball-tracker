import type {Point} from './geometry';
import type {ShotEvent} from './shot-detector';
import {attackDirection} from './table';

/** How a shot was set up and how it went. */
export interface ShotStyle {
  /** Set-up inferred while a foot or shaft concealed the centre of the ball. */
  estimated?: boolean;
  /** Lateral move with the ball before the shot: towards the player (pull), away (push) or none. */
  setup: 'pull' | 'push' | 'stand';
  /** Ball held under the foot in front of the rod (pin shot). */
  pinned: boolean;
  line: 'straight' | 'angled' | 'bank';
}

export interface BallSample {
  p: Point;
  t: number;
}

/** Ball positions this long before the shot belong to its set-up (s). */
const SETUP_WINDOW = 0.8;
/** Smaller lateral moves count as a shot from standing (mm). */
const MIN_SETUP_MOVE = 15;
/**
 * Ball centre this far in front of the rod axis: pinned under the tilted foot (mm). In 95 labelled
 * shots of twelve recordings pinned balls lay 12 to 61 mm in front, others mostly below 10 mm.
 */
const PIN_ZONE = {min: 12, max: 62};
/** Only positions this close to the rod are still at the figure (mm). */
const AT_ROD = 62;
/** tan(6°): flatter shots count as straight. */
const STRAIGHT_SLOPE = 0.105;

export function shotLine({bank, from, to}: ShotEvent): ShotStyle['line'] {
  if (bank) return 'bank';
  return Math.abs(to.y - from.y) <= Math.abs(to.x - from.x) * STRAIGHT_SLOPE ? 'straight' : 'angled';
}

/**
 * Classifies a shot from the ball path before and during it. A heuristic: the camera sees the
 * ball, not the figure, so a pin is recognised by where the ball sits in front of the rod.
 */
export function shotStyle(event: ShotEvent, history: BallSample[]): ShotStyle | null {
  const rod = event.rod;
  if (!rod) {
    return null;
  }
  const forward = attackDirection(rod.team);
  const setup = history.filter(
    (s) =>
      s.t >= event.time - SETUP_WINDOW && s.t <= event.time && Math.abs(s.p.x - rod.x) <= AT_ROD,
  );
  const start = setup[0]?.p ?? event.from;
  const dy = event.from.y - start.y;
  // Home players stand on the y = 0 side, so pulling moves home balls to smaller y.
  const towardsPlayer = rod.team === 'home' ? dy < 0 : dy > 0;
  const ahead =
    setup.length > 0
    ? setup.reduce((sum, s) => sum + (s.p.x - rod.x) * forward, 0) / setup.length
    : (event.from.x - rod.x) * forward;
  return {
    setup: Math.abs(dy) < MIN_SETUP_MOVE ? 'stand' : towardsPlayer ? 'pull' : 'push',
    pinned: ahead >= PIN_ZONE.min && ahead <= PIN_ZONE.max,
    line: shotLine(event),
  };
}

const SETUP_LABELS = {pull: 'Pull', push: 'Push', stand: 'Stand'} as const;
const LINE_LABELS = {straight: 'gerade', angled: 'schräg', bank: 'Bande'} as const;

/** E.g. "Pin-Pull · gerade", "Push · schräg", "Stand · Bande". */
export function shotStyleLabel(style: ShotStyle): string {
  const setup = style.pinned
                ? style.setup === 'stand'
                  ? 'Pin'
                  : `Pin-${SETUP_LABELS[style.setup]}`
                : SETUP_LABELS[style.setup];
  return `${style.estimated ? '≈ ' : ''}${setup} · ${LINE_LABELS[style.line]}`;
}
