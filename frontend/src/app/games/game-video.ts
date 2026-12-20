import {HttpClient, HttpErrorResponse} from '@angular/common/http';
import {Component, computed, effect, inject, input, signal} from '@angular/core';
import {firstValueFrom} from 'rxjs';
import {AuthStore} from '../core/auth';
import type {StoredGame} from '../core/models';
import {ScoutingStore} from '../core/scouting-store';
import {SceneService} from '../core/scene-service';
import {clockLabel, chapterText} from '../live/goal-chapters';
import {videoKey} from '../live/live-storage';
import {TEAM_LABELS} from '../vision/table';

@Component({
  selector: 'app-game-video',
  template: `
    @let g = game();
    @if (g.data.video; as v) {
      <section class="card stack">
        <header>
          <strong>Spielvideo</strong
          ><span class="muted small">{{
            local() ? 'In diesem Browser gespeichert' : 'Keine lokale Kopie'
          }}</span>
        </header>
        <div class="name">{{ v.name }}</div>
        @if (v.coverage === 'partial') {
          <p class="muted small">
            Teilweise analysiert. Öffne das Video für einen vollständigen Durchlauf.
          </p>
        }
        <div class="row">
          <button class="primary" type="button" (click)="open(0, g.title)">
            {{ local() ? 'Video öffnen' : 'Videodatei zuordnen' }}
          </button>
          @if (local()) {
            <button type="button" (click)="download()">Herunterladen</button>
          }
          @if (local() && !confirmRemove()) {
            <button type="button" [disabled]="busy()" (click)="confirmRemove.set(true)">
              Lokale Kopie entfernen
            </button>
          }
          @if (enabled()) {
            <button type="button" [disabled]="busy()" (click)="transfer()">
              {{ local() ? 'Auf WebDAV sichern' : 'Von WebDAV laden' }}
            </button>
          }
        </div>
        @if (local() && confirmRemove()) {
          <div class="row">
            <span class="small"
              >Video aus diesem Browser löschen? Spiel und Zeitmarken bleiben erhalten.</span
            >
            <button type="button" [disabled]="busy()" (click)="remove()">Kopie löschen</button>
            <button type="button" (click)="confirmRemove.set(false)">Abbrechen</button>
          </div>
        }
        @if (g.data.goals?.length) {
          <div class="times">
            @for (goal of g.data.goals; track $index) {
              <button type="button" (click)="open(goal.time, 'Tor ' + ($index + 1))">
                {{ clock(goal.time * v.slowMotion, true) }} · {{ teams[goal.team] }}
              </button>
            }
            <button type="button" class="link" (click)="copy()">Zeitmarken kopieren</button>
          </div>
          @if (text()) {
            <textarea aria-label="Zeitmarken" readonly [value]="text()"></textarea>
          }
        }
        @if (enabled()) {
          <p class="small muted">
            Die separate WebDAV-Sicherung bleibt beim Löschen des Spiels im Cloud-Ordner.
          </p>
        }
        @if (message()) {
          <p role="status" class="small">{{ message() }}</p>
        }
      </section>
    }
  `,
  styles: `
    header,
    .times {
      display: flex;
      align-items: center;
      gap: 0.45rem;
      flex-wrap: wrap;
    }
    header {
      justify-content: space-between;
    }
    .name {
      font-size: 0.9rem;
      overflow-wrap: anywhere;
    }
    .times button {
      font-size: 0.8rem;
      min-height: var(--tap);
      padding: 0.3rem 0.6rem;
      font-variant-numeric: tabular-nums;
    }
  `,
})
export class GameVideoPanel {
  readonly game = input.required<StoredGame>();
  private readonly store = inject(ScoutingStore);
  private readonly scenes = inject(SceneService);
  private readonly auth = inject(AuthStore);
  private readonly http = inject(HttpClient);
  protected readonly local = computed(() => this.store.videoIds().includes(this.game().id));
  protected readonly teams = TEAM_LABELS;
  protected readonly clock = clockLabel;
  protected readonly enabled = signal(false);
  protected readonly busy = signal(false);
  protected readonly message = signal('');
  protected readonly text = signal('');
  protected readonly confirmRemove = signal(false);
  protected async remove() {
    try {
      await this.store.removeVideo(this.game().id);
      this.message.set('Lokale Videokopie entfernt.');
    } catch {
      this.message.set('Die Kopie konnte nicht entfernt werden.');
    }
    this.confirmRemove.set(false);
  }
  protected async copy() {
    const data = this.game().data;
    const content = chapterText(
      (data.goals ?? []).map((g) => ({team: g.team, at: g.time * data.video!.slowMotion})),
    );
    try {
      await navigator.clipboard.writeText(content);
      this.message.set('Zeitmarken kopiert.');
    } catch {
      this.text.set(content);
    }
  }
  private readonly path = computed(() => '/api/games/' + this.game().id + '/video');
  constructor() {
    effect((cleanup) => {
      const g = this.game();
      this.enabled.set(false);
      this.confirmRemove.set(false);
      this.text.set('');
      this.message.set('');
      if (!g.data.video || g.dirty || !this.auth.user()) return;
      const sub = this.http
        .get<boolean>(this.path() + '/enabled')
        .subscribe({next: (v) => this.enabled.set(v), error: () => this.enabled.set(false)});
      cleanup(() => sub.unsubscribe());
    });
  }
  protected open(time: number, label: string) {
    const g = this.game();
    void this.scenes.show({gameId: g.id, video: g.data.video, time, label});
  }
  protected async download() {
    const file = await this.store.video(this.game().id);
    if (!file) return;
    const a = document.createElement('a');
    a.href = URL.createObjectURL(file);
    a.download = file.name;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 30000);
  }
  protected async transfer() {
    const g = this.game(),
      v = g.data.video!;
    const path = this.path();
    this.busy.set(true);
    this.message.set('Übertragung läuft …');
    try {
      if (this.local()) {
        const file = await this.store.video(g.id);
        if (!file) throw new Error();
        await firstValueFrom(
          this.http.put(path, file, {headers: {'Content-Type': file.type || 'video/unknown'}}),
        );
        this.message.set('Video auf WebDAV gesichert.');
      } else {
        const bytes = await firstValueFrom(this.http.get(path, {responseType: 'blob'}));
        const name = v.name;
        const type = name.toLowerCase().endsWith('.webm')
          ? 'video/webm'
          : name.toLowerCase().endsWith('.mp4')
            ? 'video/mp4'
            : '';
        const file = new File([bytes], name, {type});
        if (videoKey(file) !== v.key) throw new Error();
        await this.store.attachVideo(g.id, file);
        this.message.set('Lokale Kopie wiederhergestellt.');
      }
    } catch (e) {
      const status = e instanceof HttpErrorResponse ? e.status : 0;
      this.message.set(
        status === 409
          ? 'Es gibt bereits eine Sicherung.'
          : status === 413
            ? 'Das Video überschreitet das Serverlimit.'
            : status === 404
              ? 'Keine Sicherung gefunden.'
              : 'Übertragung fehlgeschlagen. Bitte Speicher und WebDAV-Konfiguration prüfen.',
      );
    } finally {
      this.busy.set(false);
    }
  }
}
