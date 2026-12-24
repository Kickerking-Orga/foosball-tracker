import {
  Component,
  computed,
  type ElementRef,
  inject,
  Injectable,
  output,
  signal,
  viewChild,
} from '@angular/core';
import {formatNumber} from '../core/format';
import {Icon} from '../shared/icon';
import {
  HELPER_BYTES,
  helpersInstalled,
  installNet,
  NET_BYTES,
  netInstalled,
  removeNet,
} from '../vision/net-runtime';

/** Set once a device that has the table network only was asked about the small ones. */
const ASKED_KEY = 'foosball.helpersAsked';

/** The table network on this device. It is only downloaded after the user has agreed. */
@Injectable({providedIn: 'root'})
export class TableAi {
  readonly installed = signal(false);
  /** The small networks are here, too. They were added later. */
  readonly complete = signal(false);
  /** Ask a device that downloaded the table network earlier, once. */
  readonly ask = signal(false);
  /** Loaded share (0..1) while the download runs. */
  readonly progress = signal<number | null>(null);
  readonly failed = signal(false);

  constructor() {
    void this.look();
  }

  private async look(): Promise<void> {
    this.installed.set(await netInstalled());
    this.complete.set(await helpersInstalled());
    this.ask.set(this.installed() && !this.complete() && !localStorage.getItem(ASKED_KEY));
  }

  answered(): void {
    localStorage.setItem(ASKED_KEY, '1');
    this.ask.set(false);
  }

  async install(): Promise<void> {
    if (this.progress() !== null) return;
    this.failed.set(false);
    this.progress.set(0);
    try {
      await installNet((share) => this.progress.set(share));
      this.installed.set(true);
      this.complete.set(true);
      this.answered();
    } catch {
      this.failed.set(true);
    } finally {
      this.progress.set(null);
    }
  }

  async remove(): Promise<void> {
    await removeNet();
    this.installed.set(false);
    this.complete.set(false);
  }
}

/** Asks before the network is downloaded, and removes it again. */
@Component({
  selector: 'app-table-ai-dialog',
  imports: [Icon],
  template: `
    <dialog #dialog class="replay-dialog" aria-labelledby="table-ai-title">
      <div class="row spread">
        <h2 id="table-ai-title">
          {{ title() }}
        </h2>
        <button
          type="button"
          class="icon-btn ghost"
          aria-label="Schließen"
          (click)="dialog.close()"
        >
          <app-icon name="close" />
        </button>
      </div>
      @if (ai.complete()) {
        <p>
          Die KI liegt in diesem Browser und belegt rund {{ size() }} MB. Sie hilft beim
          Kalibrieren, folgt Kamerawechseln und schätzt, wo ein verdeckter Ball liegt, auch ohne
          Internet. Welche Netze laufen, stellst du unter „Einstellungen“ ein.
        </p>
        <div class="row">
          <button type="button" (click)="ai.remove()">Von diesem Gerät entfernen</button>
        </div>
      } @else {
        @if (ai.installed()) {
          <p>
            Neu sind drei kleine Netze. Zwei suchen den Ball weiter, wenn er unscharf oder verdeckt
            ist. Das dritte sieht am Griff, ob ein Schuss Jet oder Pinshot war.
          </p>
        } @else {
          <p>
            Die KI ist noch nicht auf diesem Gerät. Sie findet den Tisch auch bei schwierigem
            Winkel, folgt Kamerawechseln und schätzt, wo ein verdeckter Ball liegt.
          </p>
        }
        <p class="muted small">
          Der Download ist einmalig und rund {{ size() }} MB groß. Danach arbeitet die KI nur auf
          deinem Gerät, auch ohne Internet. Kein Bild wird verschickt.
        </p>
        @if (ai.progress() !== null) {
          <output>
            Lade herunter … {{ percent() }} %
            <progress [value]="percent()" max="100" aria-label="Download der Tisch-KI"></progress>
          </output>
        } @else {
          @if (ai.failed()) {
            <p class="error" role="alert">
              Der Download hat nicht geklappt. Prüfe die Internetverbindung und den freien Speicher.
            </p>
          }
          <div class="row">
            <button type="button" class="primary" (click)="install()">Herunterladen</button>
            <button type="button" (click)="ai.answered(); dialog.close()">Nicht jetzt</button>
            @if (ai.installed()) {
              <button type="button" (click)="ai.remove()">Tisch-KI entfernen</button>
            }
          </div>
        }
      }
    </dialog>
  `,
  styles:
    'progress { display: block; width: 100%; margin-top: 0.4rem; accent-color: var(--accent); }',
})
export class TableAiDialog {
  /** The table network is ready, so what the user asked for can start now. */
  readonly completed = output<void>();
  protected readonly ai = inject(TableAi);
  /** What is on the device, or what the download still brings (MB). */
  protected readonly size = computed(() => {
    const table = this.ai.installed() && !this.ai.complete() ? 0 : NET_BYTES;
    return formatNumber((table + HELPER_BYTES) / 1e6, 1);
  });
  protected readonly title = computed(() => {
    if (this.ai.complete()) return 'Tisch-KI ist bereit';
    return this.ai.installed() ? 'Tisch-KI erweitern?' : 'Tisch-KI herunterladen?';
  });
  protected readonly percent = computed(() => Math.round((this.ai.progress() ?? 0) * 100));
  private readonly dialog = viewChild.required<ElementRef<HTMLDialogElement>>('dialog');

  open(): void {
    this.dialog().nativeElement.showModal();
  }

  protected async install(): Promise<void> {
    const extending = this.ai.installed();
    await this.ai.install();
    const dialog = this.dialog().nativeElement;
    // Closed in the meantime: the download went on, but nobody is waiting for it.
    if (!this.ai.complete() || !dialog.open) return;
    dialog.close();
    if (!extending) this.completed.emit();
  }
}
