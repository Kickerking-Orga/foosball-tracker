import {computed, signal} from '@angular/core';
import {
  cornersFromPenaltyAreas,
  orderCorners,
  orderRodEnds,
  penaltyFronts,
  swapSides,
  tapWinding,
  turnCorners,
  type Calibration,
} from '../vision/calibration';
import {findFieldCorners, findTeamColors} from '../vision/auto-calibration';
import type {FrameData, Rgb} from '../vision/color';
import {distinctTeamColors} from '../vision/figure-detector';
import type {Point} from '../vision/geometry';
import type {TableProfile} from '../vision/table';

export type CalibrationStep =
  'corners' | 'orientation' | 'rodEnds' | 'homeColor' | 'awayColor' | 'ball';

/** Usual balls. Without a colour the detection starts with white and learns another one by itself. */
export const BALL_COLORS: readonly {name: string; color?: Rgb}[] = [
  {name: 'Weiß / automatisch'},
  {name: 'Gelb', color: {r: 255, g: 220, b: 60}},
  {name: 'Rot', color: {r: 187, g: 106, b: 85}},
];

/**
 * State of one step-by-step calibration. Shared by the tap layer on the video and the
 * instruction panel below it, so the panel never covers parts of the picture.
 */
export class CalibrationSession {
  readonly step = signal<CalibrationStep>('corners');
  readonly taps = signal<Point[]>([]);
  readonly draft = signal<Partial<Calibration>>({});
  readonly usingPenaltyAreas = signal(false);
  readonly canUsePenaltyAreas: boolean;
  readonly instruction = computed(() =>
    instruction(this.step(), this.taps().length, this.usingPenaltyAreas()),
  );
  /** Feedback for a failed detection or an invalid set of taps. */
  readonly autoError = signal<string | null>(null);

  constructor(
    /** videoWidth / videoHeight */
    readonly aspect: number,
    /** Colour of the current video frame at a normalised position. */
    private readonly sampleColor: (p: Point) => Rgb | null,
    private readonly onDone: (calibration: Calibration) => void,
    /** The current video frame, for the automatic detection. */
    private readonly grabFrame: () => FrameData | null,
    private readonly profile: TableProfile,
  ) {
    this.canUsePenaltyAreas = !!penaltyFronts(profile);
  }

  startCorners(usePenaltyAreas: boolean): void {
    this.usingPenaltyAreas.set(usePenaltyAreas && this.canUsePenaltyAreas);
    this.step.set('corners');
    this.taps.set([]);
    this.draft.set({});
    this.autoError.set(null);
  }

  /** Finds the field corners by the field colour; the orientation is confirmed as usual. */
  autoCorners(): void {
    const frame = this.grabFrame();
    const corners = frame ? findFieldCorners(frame, this.profile) : null;
    if (!frame || !corners) {
      this.autoError.set('Spielfeld nicht gefunden – bitte die Ecken antippen.');
      return;
    }
    this.startCorners(false);
    const normalised = corners.map((p) => ({x: p.x / frame.width, y: p.y / frame.height}));
    this.draft.set({corners: normalised});
    this.step.set('orientation');
  }

  /** Reads both team colours from the figures on the rods. */
  autoColors(): void {
    const frame = this.grabFrame();
    const draft = this.draft();
    const colors =
      frame && draft.corners
      ? findTeamColors(frame, this.profile, {corners: draft.corners, rodEnds: draft.rodEnds})
      : null;
    if (!colors || !distinctTeamColors(colors)) {
      this.autoError.set('Teamfarben nicht eindeutig erkannt. Tippe je eine Figur an.');
      return;
    }
    this.autoError.set(null);
    this.draft.update((d) => ({...d, homeColor: colors.home, awayColor: colors.away}));
    this.step.set('ball');
  }

  /** @param p position normalised to the video (0..1) */
  tap(p: Point): void {
    const step = this.step();
    switch (step) {
      case 'corners':
        this.autoError.set(null);
        this.collect(p, (points) => {
          const corners = this.usingPenaltyAreas()
            ? cornersFromPenaltyAreas(this.profile, points)
            : orderCorners(points, this.aspect);
          if (!corners || (!this.usingPenaltyAreas() && !tapWinding(corners))) {
            this.autoError.set(
              this.usingPenaltyAreas()
                ? 'Tippe die vier Strafraumecken nochmals der Reihe nach an, ohne die Linien zu kreuzen.'
                : 'Die Punkte ergeben kein eindeutiges Spielfeld. Tippe die vier Ecken erneut an.',
            );
            return;
          }
          this.draft.set({corners});
          this.step.set('orientation');
        });
        break;
      case 'rodEnds':
        this.autoError.set(null);
        this.collect(p, (points) => {
          const rodEnds = orderRodEnds(points, this.draft().corners!);
          if (tapWinding(rodEnds) !== -1) {
            this.autoError.set(
              'Die Stangenenden sind nicht eindeutig. Versuche es erneut oder überspringe diesen Schritt.',
            );
            return;
          }
          this.draft.update((d) => ({...d, rodEnds}));
          this.step.set('homeColor');
        });
        break;
      case 'homeColor':
      case 'awayColor': {
        const color = this.sampleColor(p);
        if (!color) {
          return;
        }
        this.autoError.set(null);
        this.draft.update((d) => ({...d, [step]: color}));
        this.step.set(step === 'homeColor' ? 'awayColor' : 'ball');
        break;
      }
      case 'ball': {
        const color = this.sampleColor(p);
        if (color) {
          this.useBall(color);
        }
        break;
      }
      case 'orientation':
        break;
    }
  }

  swapSides(): void {
    this.draft.update((d) => ({corners: swapSides(d.corners!)}));
  }

  turn(): void {
    this.draft.update((d) => ({corners: turnCorners(d.corners!)}));
  }

  confirmOrientation(): void {
    this.step.set('rodEnds');
  }

  skipRodEnds(): void {
    this.autoError.set(null);
    this.taps.set([]);
    this.step.set('homeColor');
  }

  useBall(ballColor?: Rgb): void {
    this.finish({...this.draft(), ballColor});
  }

  undo(): void {
    this.taps.update((taps) => taps.slice(0, -1));
  }

  private collect(p: Point, complete: (points: Point[]) => void): void {
    const next = [...this.taps(), p];
    if (next.length < 4) {
      this.taps.set(next);
      return;
    }
    this.taps.set([]);
    complete(next);
  }

  private finish(result: Partial<Calibration>): void {
    this.onDone({
                  corners: result.corners!,
                  rodEnds: result.rodEnds,
                  homeColor: result.homeColor,
                  awayColor: result.awayColor,
                  ballColor: result.ballColor,
                });
  }
}

function instruction(step: CalibrationStep, tapped: number, penaltyAreas: boolean): string {
  switch (step) {
    case 'corners':
      if (penaltyAreas) {
        return [
          'Am Heimtor liegt die vordere Linie des großen Strafraums am nächsten zur Mittellinie. Tippe ein Ende dieser Linie an (1/4).',
          'Tippe das andere Ende derselben Strafraumlinie an (2/4).',
          'Wechsle zum anderen Tor. Tippe die vordere Strafraumecke an derselben Seitenbande wie Punkt 2 an (3/4).',
          'Tippe das andere Ende dieser Strafraumlinie an (4/4).',
        ][tapped]!;
      }
      return `Tippe die 4 Ecken des Spielfelds an, Reihenfolge egal (${tapped}/4).`;
    case 'orientation':
      if (penaltyAreas) {
        return 'Prüfe, ob die Linien und die Beschriftungen „Heim“ und „Gast“ stimmen. Teile des Tisches dürfen außerhalb des Bildes liegen.';
      }
      return 'Liegen Umriss und Spielfeldlinien auf den echten Linien? Das orange Tor ist das Heim-Tor (dort steht der Heim-Torwart). Sonst „Drehen“ oder „Seiten tauschen“.';
    case 'rodEnds':
      if (penaltyAreas) {
        return `Sind alle vier Enden der Torwartstangen an den Seitenwänden sichtbar? Tippe sie an (${tapped}/4) oder überspringe diesen Schritt.`;
      }
      return `Für genaue Figuren und Ballposition (wichtig bei schräger Kamera): Tippe die 4 Stellen an, an denen die beiden Torwartstangen in die Seitenwände gehen (${tapped}/4).`;
    case 'homeColor':
      return 'Tippe auf eine Figur des Heim-Teams.';
    case 'awayColor':
      return 'Tippe auf eine Figur des Gast-Teams.';
    case 'ball':
      return 'Tippe auf den Ball, um seine Farbe zu lernen, oder wähle die Farbe aus.';
  }
}
