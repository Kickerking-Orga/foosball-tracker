import {
  Component,
  computed,
  inject,
  input,
  linkedSignal,
  output,
  signal,
  untracked,
} from '@angular/core';
import { RouterLink } from '@angular/router';
import { ScoutingStore } from '../core/scouting-store';
import { Icon } from '../shared/icon';
import { TEAM_LABELS } from '../vision/table';
import { DRILLS, DEFENCES, type TrainingSession } from './training';
import { TrainingReview } from './training-review';

@Component({
  selector: 'app-training-editor',
  imports: [RouterLink, TrainingReview, Icon],
  host: { '(window:beforeunload)': 'unload($event)' },
  template: `
    @let s = draft();
    <section class="page stack" [attr.inert]="saving() ? '' : null" [attr.aria-busy]="saving()">
      <div class="row spread heading">
        <h1>{{ drills[s.drill] }}</h1>
        @if (stored()) {
          <a class="button" routerLink="/training" [queryParams]="{ repeat: s.id }">
            <app-icon name="rotate" [size]="17" />Serie wiederholen
          </a>
        } @else {
          <button type="button" class="danger" [disabled]="saving()" (click)="discard()">
            Verwerfen
          </button>
        }
      </div>
      <div class="row small hint metadata">
        <strong>{{ names() }} · {{ labels[s.team] }}</strong>
        <span>{{ defences[s.defence] }}</span>
        @if (s.table) {
          <span>{{ s.table }}</span>
        }
        <time [attr.datetime]="s.date">{{ date() }}</time>
      </div>
      @if (!s.scanned) {
        <div class="notice small" role="status">
          <app-icon name="warning" [size]="18" />Unvollständige Videoanalyse. Prüfe die bisherigen
          Versuche und ergänze fehlende Szenen.
        </div>
      }
      <app-training-review [session]="s" [file]="file()" (changed)="edit($event)" />
      <footer class="stack">
        @if (file()) {
          <div class="row spread">
            <label class="switch small">
              <input type="checkbox" [checked]="s.hasVideo" (change)="keepVideo(!s.hasVideo)" />
              {{ s.source === 'file' ? 'Komplette Datei' : 'Video' }} auf diesem Gerät behalten ({{
                size()
              }}
              MB)
            </label>
            <button class="link small" (click)="download()">Video herunterladen</button>
          </div>
        }
        <p class="muted small">
          Nur auf diesem Gerät · Keine Änderung der Spielbilanz oder Elo-Wertung.
        </p>
        @if (error()) {
          <p role="alert" class="error">{{ error() }}</p>
        }
        <div class="row actions">
          @if (stored()) {
            <button class="danger" [disabled]="saving()" (click)="remove()">Serie löschen</button>
          }
          <button class="primary" [disabled]="saving() || (stored() && !dirty())" (click)="save()">
            <app-icon name="save" [size]="18" />{{
              saving() ? 'Speichert …' : stored() ? 'Änderungen speichern' : 'Serie speichern'
            }}
          </button>
          @if (stored() && !dirty()) {
            <a routerLink="/training"><app-icon name="diary" [size]="16" />Zum Trainingstagebuch</a>
          }
        </div>
        @if (success()) {
          <p class="success" role="status">Änderungen gespeichert.</p>
        }
      </footer>
    </section>
  `,
  styles: `
    h1,
    p {
      margin: 0;
    }
    .page {
      max-width: 1040px;
      overflow-wrap: anywhere;
      gap: 1rem;
    }
    .heading,
    .actions {
      font-size: 0.88rem;
    }
    .metadata {
      color: var(--text-muted);
      gap: 0.4rem 0;
    }
    .metadata strong {
      color: var(--text-secondary);
    }
    .metadata > :not(:last-child) {
      border-right: 1px solid var(--border-strong);
      padding-right: 0.85rem;
      margin-right: 0.85rem;
    }
    .notice {
      display: flex;
      gap: 0.5rem;
      align-items: flex-start;
      color: var(--warning);
    }
    footer {
      border-top: 1px solid var(--border);
      padding-top: 0.8rem;
    }
    .switch {
      justify-content: flex-start;
    }
    .actions a {
      display: inline-flex;
      align-items: center;
      min-height: var(--tap);
      gap: 0.5rem;
    }
    .actions .danger {
      margin-right: auto;
    }
    .success {
      color: var(--accent-strong);
    }
    @media (max-width: 720px) {
      .actions > * {
        width: 100%;
        justify-content: center;
      }
    }
  `,
})
export class TrainingEditor {
  readonly session = input.required<TrainingSession>();
  readonly file = input<File | null>(null);
  readonly stored = input(false);
  readonly saved = output<TrainingSession>();
  readonly closed = output<void>();
  readonly dirty = signal(false);
  readonly saving = signal(false);
  private readonly store = inject(ScoutingStore);
  private readonly seriesId = computed(() => this.session().id);
  // Reloads of the player directory can replace a series by a fresh copy.
  protected readonly draft = linkedSignal({
    source: this.seriesId,
    computation: () => untracked(this.session),
  });
  protected readonly drills = DRILLS;
  protected readonly defences = DEFENCES;
  protected readonly labels = TEAM_LABELS;
  protected readonly size = computed(() => Math.ceil((this.file()?.size ?? 0) / 1e6));
  protected readonly names = computed(() => {
    const s = this.draft();
    const first = this.store.player(s.playerId ?? '')?.name ?? 'Ohne Profil';
    const second = this.store.player(s.partnerId ?? '')?.name;
    return second ? first + ' → ' + second : first;
  });
  protected readonly date = computed(() =>
    new Date(this.draft().date).toLocaleString('de-DE', {
      dateStyle: 'medium',
      timeStyle: 'short',
    }),
  );
  protected readonly error = signal('');
  protected readonly success = signal(false);
  protected edit(s: TrainingSession) {
    this.draft.set(s);
    this.dirty.set(true);
    this.success.set(false);
  }
  protected keepVideo(hasVideo: boolean) {
    this.edit({ ...this.draft(), hasVideo });
  }
  protected download() {
    const file = this.file();
    if (!file) return;
    const a = document.createElement('a');
    a.href = URL.createObjectURL(file);
    a.download = file.name;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 30000);
  }
  protected async save() {
    const s = this.draft();
    if (this.saving()) return;
    if (
      this.stored() &&
      this.session().hasVideo &&
      !s.hasVideo &&
      !confirm('Gespeichertes Trainingsvideo von diesem Gerät löschen?')
    )
      return;
    this.saving.set(true);
    this.error.set('');
    try {
      const saved = s.hasVideo ? s : { ...s, view: undefined };
      await this.store.saveTraining(
        saved,
        !this.stored() && s.hasVideo ? (this.file() ?? undefined) : undefined,
      );
      this.draft.set(saved);
      this.dirty.set(false);
      this.success.set(true);
      this.saved.emit(saved);
    } catch {
      this.error.set(
        'Speichern fehlgeschlagen. Prüfe die Spieler und den freien Gerätespeicher. Du kannst die Serie auch ohne Video speichern.',
      );
    } finally {
      this.saving.set(false);
    }
  }
  protected discard() {
    if (confirm('Die ungespeicherte Serie verwerfen?')) this.closed.emit();
  }
  protected async remove() {
    if (!confirm('Diese Trainingsserie samt lokaler Aufnahme löschen?')) return;
    this.saving.set(true);
    try {
      await this.store.deleteTraining(this.draft().id);
      this.dirty.set(false);
      this.closed.emit();
    } catch {
      this.error.set('Serie konnte nicht gelöscht werden.');
    } finally {
      this.saving.set(false);
    }
  }
  protected unload(e: BeforeUnloadEvent) {
    if (this.stored() && this.dirty()) e.preventDefault();
  }
}
