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
import {installNet, NET_BYTES, netInstalled, removeNet} from '../vision/net-runtime';

/** The table network on this device. It is only downloaded after the user has agreed. */
@Injectable({providedIn: 'root'})
export class TableAi {
  readonly installed = signal(false);
  /** Loaded share (0..1) while the download runs. */
  readonly progress = signal<number | null>(null);
  readonly failed = signal(false);

  constructor() {
    void netInstalled().then((installed) => this.installed.set(installed));
  }

  async install(): Promise<void> {
    if (this.progress() !== null) return;
    this.failed.set(false);
    this.progress.set(0);
    try {
      await installNet((share) => this.progress.set(share));
      this.installed.set(true);
    } catch {
      this.failed.set(true);
    } finally {
      this.progress.set(null);
    }
  }

  async remove(): Promise<void> {
    await removeNet();
    this.installed.set(false);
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
          {{ ai.installed() ? 'Tisch-KI ist bereit' : 'Tisch-KI herunterladen?' }}
        </h2>
        <button type="button" class="icon-btn ghost" aria-label="Schließen" (click)="dialog.close()">
          <app-icon name="close" />
        </button>
      </div>
      @if (ai.installed()) {
        <p>
          Die KI liegt in diesem Browser und belegt rund {{ size }} MB. Sie hilft beim Kalibrieren
          und folgt Kamerawechseln, auch ohne Internet.
        </p>
        <div class="row">
          <button type="button" (click)="ai.remove()">Von diesem Gerät entfernen</button>
        </div>
      } @else {
        <p>
          Die KI ist noch nicht auf diesem Gerät. Sie findet den Tisch auch bei schwierigem Winkel
          und folgt Kamerawechseln.
        </p>
        <p class="muted small">
          Der Download ist einmalig und rund {{ size }} MB groß. Danach arbeitet die KI nur auf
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
            <button type="button" (click)="dialog.close()">Nicht jetzt</button>
          </div>
        }
      }
    </dialog>
  `,
  styles: 'progress { display: block; width: 100%; margin-top: 0.4rem; accent-color: var(--accent); }',
})
export class TableAiDialog {
  /** The network is ready, so what the user asked for can start now. */
  readonly completed = output<void>();
  protected readonly ai = inject(TableAi);
  protected readonly size = formatNumber(NET_BYTES / 1e6, 1);
  protected readonly percent = computed(() => Math.round((this.ai.progress() ?? 0) * 100));
  private readonly dialog = viewChild.required<ElementRef<HTMLDialogElement>>('dialog');

  open(): void {
    this.dialog().nativeElement.showModal();
  }

  protected async install(): Promise<void> {
    await this.ai.install();
    const dialog = this.dialog().nativeElement;
    // Closed in the meantime: the download went on, but nobody is waiting for it.
    if (!this.ai.installed() || !dialog.open) return;
    dialog.close();
    this.completed.emit();
  }
}
