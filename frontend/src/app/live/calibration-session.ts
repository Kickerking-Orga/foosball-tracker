import {computed, signal} from '@angular/core';
import {
  orderCorners,
  orderRodEnds,
  swapSides,
  turnCorners,
  type Calibration,
} from '../vision/calibration';
import {findFieldCorners, findTeamColors} from '../vision/auto-calibration';
import type {FrameData, Rgb} from '../vision/color';
import type {Point} from '../vision/geometry';
import type {TableProfile} from '../vision/table';

export type CalibrationStep =
  'corners' | 'orientation' | 'rodEnds' | 'homeColor' | 'awayColor' | 'ball';

/**
 * State of one step-by-step calibration. Shared by the tap layer on the video and the
 * instruction panel below it, so the panel never covers parts of the picture.
 */
export class CalibrationSession {
  readonly step = signal<CalibrationStep>('corners');
  readonly taps = signal<Point[]>([]);
  readonly draft = signal<Partial<Calibration>>({});
  readonly instruction = computed(() => instruction(this.step(), this.taps().length));
  /** Why the automatic detection did not work, shown until the next try. */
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
  }

  /** Finds the field corners by the field colour; the orientation is confirmed as usual. */
  autoCorners(): void {
    const frame = this.grabFrame();
    const corners = frame ? findFieldCorners(frame) : null;
    if (!frame || !corners) {
      this.autoError.set('Spielfeld nicht gefunden – bitte die Ecken antippen.');
      return;
    }
    this.autoError.set(null);
    this.taps.set([]);
    const normalised = corners.map((p) => ({x: p.x / frame.width, y: p.y / frame.height}));
    this.draft.set({corners: orderCorners(normalised, this.aspect)});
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
    if (!colors) {
      this.autoError.set('Teamfarben nicht erkannt – bitte je eine Figur antippen.');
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
        this.collect(p, (points) => {
          this.draft.set({corners: orderCorners(points, this.aspect)});
          this.step.set('orientation');
        });
        break;
      case 'rodEnds':
        this.collect(p, (points) => {
          this.draft.update((d) => ({...d, rodEnds: orderRodEnds(points, d.corners!)}));
          this.step.set('homeColor');
        });
        break;
      case 'homeColor':
      case 'awayColor': {
        const color = this.sampleColor(p);
        if (!color) {
          return;
        }
        this.draft.update((d) => ({...d, [step]: color}));
        this.step.set(step === 'homeColor' ? 'awayColor' : 'ball');
        break;
      }
      case 'ball': {
        const color = this.sampleColor(p);
        if (color) {
          this.finish({...this.draft(), ballColor: color});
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
    this.taps.set([]);
    this.step.set('homeColor');
  }

  useWhiteBall(): void {
    this.finish(this.draft());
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

function instruction(step: CalibrationStep, tapped: number): string {
  switch (step) {
    case 'corners':
      return `Tippe die 4 Ecken des Spielfelds an, Reihenfolge egal (${tapped}/4).`;
    case 'orientation':
      return 'Liegen Umriss und Spielfeldlinien auf den echten Linien? Das orange Tor ist das Heim-Tor (dort steht der Heim-Torwart). Sonst „Drehen“ oder „Seiten tauschen“.';
    case 'rodEnds':
      return `Für genaue Figuren und Ballposition (wichtig bei schräger Kamera): Tippe die 4 Stellen an, an denen die beiden Torwartstangen in die Seitenwände gehen (${tapped}/4).`;
    case 'homeColor':
      return 'Tippe auf eine Figur des Heim-Teams.';
    case 'awayColor':
      return 'Tippe auf eine Figur des Gast-Teams.';
    case 'ball':
      return 'Tippe auf den Ball, um seine Farbe zu lernen – oder nimm die Standard-Erkennung für weiße Bälle.';
  }
}
