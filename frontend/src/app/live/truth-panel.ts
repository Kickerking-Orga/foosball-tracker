import {Component, computed, effect, input, signal} from '@angular/core';
import {formatNumber} from '../core/format';
import type {Calibration} from '../vision/calibration';
import {ROD_NAMES, TEAM_LABELS, type RodRole, type Team} from '../vision/table';

/** A shot noted by hand: the truth the detection is measured against. */
export interface TruthShot {
  /** Time in the video file (s). */
  second: number;
  team: Team;
  rod: RodRole;
  goal: boolean;
}

/** What `e2e/measure.mjs` reads. */
export interface TruthFile {
  video: string;
  calibration: Calibration | null;
  shots: TruthShot[];
}

const STORAGE_PREFIX = 'kicker.truth.';
const RODS: RodRole[] = ['goalie', 'defense', 'midfield', 'attack'];

/**
 * Noting the shots of a real video by hand, frame by frame, for a measurement series: the file it
 * saves goes next to the video, and `pnpm e2e:measure` compares the app's detection with it.
 */
@Component({
             selector: 'app-truth-panel',
             template: `
               <section class="card stack">
                 <h2>Messreihe: Schüsse von Hand notieren</h2>
                 <p class="muted small">
                   Video Bild für Bild bis zum Abschuss spulen, Team und Stange wählen, „Schuss“ tippen; ging
                   er rein, „war Tor“. Die Datei neben das Video legen und
                   <code>pnpm e2e:measure video.mp4</code> ausführen.
                 </p>
                 <div class="segmented">
                   @for (t of teams; track t) {
                     <button type="button" [class.active]="team() === t" [attr.aria-pressed]="team() === t" (click)="team.set(t)">
                       {{ teamLabels[t] }}
                     </button>
                   }
                 </div>
                 <div class="segmented">
                   @for (r of rods; track r) {
                     <button type="button" [class.active]="rod() === r" [attr.aria-pressed]="rod() === r" (click)="rod.set(r)">
                       {{ rodNames[r] }}
                     </button>
                   }
                 </div>
                 <div class="row">
                   <button type="button" class="primary" (click)="add()">
                     Schuss bei {{ formatNumber(time(), 2) }} s
                   </button>
                   <button type="button" [disabled]="shots().length === 0" (click)="toggleGoal()">
                     war Tor
                   </button>
                 </div>
                 <ul class="scene-list">
                   @for (shot of shots(); track shot.second) {
                     <li>
                       <span class="muted">{{ formatNumber(shot.second, 2) }}</span>
                       <span>
              {{ teamLabels[shot.team] }} · {{ rodNames[shot.rod] }}{{ shot.goal ? ' · Tor' : '' }}
            </span>
                       <button type="button" class="link small" (click)="remove(shot)">löschen</button>
                     </li>
                   }
                 </ul>
                 <p class="muted small">
                   {{ shots().length }} Schüsse, {{ goals() }} Tore notiert
                   {{ calibration() ? '' : '· Video noch nicht kalibriert' }}
                 </p>
                 <button type="button" [disabled]="shots().length === 0" (click)="download()">
                   Als Datei speichern ({{ fileName() }})
                 </button>
               </section>
             `,
           })
export class TruthPanel {
  /** Time of the frame on screen, in the video file (s). */
  readonly time = input.required<number>();
  readonly videoName = input.required<string>();
  /** Keeps the notes of each video apart while working. */
  readonly videoKey = input.required<string>();
  readonly calibration = input<Calibration | null>(null);

  protected readonly teams: Team[] = ['home', 'away'];
  protected readonly rods = RODS;
  protected readonly teamLabels = TEAM_LABELS;
  protected readonly rodNames = ROD_NAMES;
  protected readonly formatNumber = formatNumber;
  protected readonly team = signal<Team>('home');
  protected readonly rod = signal<RodRole>('attack');
  protected readonly shots = signal<TruthShot[]>([]);
  protected readonly goals = computed(() => this.shots().filter((s) => s.goal).length);
  protected readonly fileName = computed(
    () => `${this.videoName().replace(/\.[^.]+$/, '')}.truth.json`,
  );

  constructor() {
    // Each video's notes survive reloading the page.
    effect(() => {
      const raw = localStorage.getItem(STORAGE_PREFIX + this.videoKey());
      this.shots.set(raw ? (JSON.parse(raw) as TruthShot[]) : []);
    });
  }

  protected add(): void {
    const shot: TruthShot = {
      second: Math.round(this.time() * 1000) / 1000,
      team: this.team(),
      rod: this.rod(),
      goal: false,
    };
    this.save([...this.shots().filter((s) => s.second !== shot.second), shot]);
  }

  /** Marks the latest noted shot as goal, or takes it back. */
  protected toggleGoal(): void {
    const list = [...this.shots()];
    const last = list.reduce((a, b) => (b.second > a.second ? b : a));
    this.save(list.map((s) => (s === last ? {...s, goal: !s.goal} : s)));
  }

  protected remove(shot: TruthShot): void {
    this.save(this.shots().filter((s) => s !== shot));
  }

  protected download(): void {
    const file: TruthFile = {
      video: this.videoName(),
      calibration: this.calibration(),
      shots: this.shots(),
    };
    const blob = new Blob([JSON.stringify(file, null, 2)], {type: 'application/json'});
    const link = document.createElement('a');
    link.href = URL.createObjectURL(blob);
    link.download = this.fileName();
    link.click();
    URL.revokeObjectURL(link.href);
  }

  private save(shots: TruthShot[]): void {
    const sorted = [...shots].sort((a, b) => a.second - b.second);
    this.shots.set(sorted);
    localStorage.setItem(STORAGE_PREFIX + this.videoKey(), JSON.stringify(sorted));
  }
}
