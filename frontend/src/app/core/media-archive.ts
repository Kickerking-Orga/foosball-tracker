import { HttpClient, HttpErrorResponse } from '@angular/common/http';
import { computed, effect, inject, Injectable, signal, untracked } from '@angular/core';
import { firstValueFrom } from 'rxjs';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { AuthStore, errorMessage } from './auth';
import { ScoutingStore } from './scouting-store';
import { SyncService } from './sync';
import { clipVideo } from './clip-video';
import { videoKey } from '../live/live-storage';
import { exportedClips } from '../live/clip-recorder';

type Job = {
  id: string;
  kind: 'clip' | 'game' | 'training';
  gameId?: string;
  load: () => Promise<File | undefined>;
};
type Progress = { partSize: number; next: number; complete: boolean };

export function extension(file: File): string {
  const ext = file.name.split('.').pop()?.toLowerCase();
  if (ext && ['webm', 'mp4', 'm4v', 'mov'].includes(ext)) return ext;
  if (file.type.startsWith('video/webm')) return 'webm';
  if (file.type.startsWith('video/mp4')) return 'mp4';
  throw new Error('Das Videoformat wird nicht unterstützt.');
}

/** IndexedDB remains the retry queue. Send one part of one file at a time. */
@Injectable({ providedIn: 'root' })
export class MediaArchive {
  private readonly auth = inject(AuthStore);
  private readonly store = inject(ScoutingStore);
  private readonly sync = inject(SyncService);
  private readonly http = inject(HttpClient);
  private readonly optedIn = signal(localStorage.getItem('kicker.archive'));
  readonly enabled = computed(
    () => !!this.auth.user() && this.optedIn() === String(this.auth.user()?.id),
  );
  readonly status = signal('');
  readonly busy = signal(false);
  readonly failed = signal(false);
  readonly revision = signal(0);
  private again = false;

  constructor() {
    effect(() => {
      if (!this.enabled() || this.sync.state() !== 'idle') return;
      this.store.videoIds();
      this.store.trainingSessions();
      this.store.clips();
      untracked(() => this.run());
    });
    exportedClips.pipe(takeUntilDestroyed()).subscribe(async (file) => {
      if (!this.enabled()) return;
      try {
        await this.store.queueExport(file, this.auth.user()!.id);
        this.run();
      } catch {
        this.failed.set(true);
        this.status.set('Clip konnte nicht vorgemerkt werden. Bitte den Download behalten.');
      }
    });
  }

  disable() {
    localStorage.removeItem('kicker.archive');
    this.optedIn.set(null);
    this.status.set('');
  }

  toggle() {
    if (this.enabled()) return this.disable();
    const owner = String(this.auth.user()!.id);
    localStorage.setItem('kicker.archive', owner);
    this.optedIn.set(owner);
    void this.sync.sync();
  }

  run() {
    if (this.busy()) {
      this.again = true;
      return;
    }
    if (!this.enabled() || this.sync.state() !== 'idle') return;
    this.busy.set(true);
    this.failed.set(false);
    const user = this.auth.user()!.id;
    void this.process(user)
      .catch(() => {
        this.failed.set(true);
        this.status.set('Speicher nicht verfügbar. Bitte erneut versuchen.');
      })
      .finally(() => {
        this.busy.set(false);
        if (this.again) {
          this.again = false;
          this.run();
        }
      });
  }

  private active(user: number) {
    return this.enabled() && this.auth.user()?.id === user;
  }

  private async process(user: number) {
    await this.store.ready;
    if ((await this.store.getMeta('syncOwner')) !== String(user)) return;
    const jobs: Job[] = [];
    const games = new Map(
      this.store
        .games()
        .filter((g) => !g.dirty)
        .map((g) => [g.id, g]),
    );
    for (const id of this.store.videoIds()) {
      const video = games.get(id)?.data.video;
      if (video)
        jobs.push({
          id,
          gameId: id,
          kind: 'game',
          load: async () => {
            const file = await this.store.video(id);
            if (!file || videoKey(file) !== video.key)
              throw new Error('Videodatei passt nicht zum Spiel.');
            return file;
          },
        });
    }
    for (const { id, hasVideo } of this.store.trainingSessions()) {
      if (hasVideo) jobs.push({ id, kind: 'training', load: () => this.store.trainingVideo(id) });
    }
    for (const { id, gameId } of this.store.clips()) {
      if (games.has(gameId))
        jobs.push({
          id,
          gameId,
          kind: 'clip',
          load: async () => {
            const clip = await this.store.clip(id);
            return clip && clipVideo(clip);
          },
        });
    }
    for (const id of await this.store.exportsFor(user)) {
      jobs.push({ id, kind: 'clip', load: () => this.store.exportFile(id) });
    }
    let errors = 0;
    let last = '';
    for (const job of jobs) {
      if (!this.active(user)) return;
      const key = 'uploaded:' + user + ':' + job.id;
      if (await this.store.getMeta(key)) continue;
      try {
        const file = await job.load();
        if (!file || !this.active(user)) continue;
        await this.send(job, file, user);
        if (!this.active(user)) return;
        await this.store.setMeta(key, '1');
        if (job.kind === 'clip' && !job.gameId) await this.store.dropExport(job.id);
        this.revision.update((v) => v + 1);
      } catch (error) {
        if (!this.active(user)) return;
        errors++;
        last =
          error instanceof HttpErrorResponse
            ? errorMessage(error)
            : 'Video konnte nicht verarbeitet werden.';
        if (!navigator.onLine) break;
      }
    }
    if (!this.active(user)) return;
    this.failed.set(errors > 0);
    this.status.set(
      errors ? errors + ' Übertragung(en) offen. ' + last : 'Medienabgleich abgeschlossen.',
    );
  }

  private async send(job: Job, file: File, user: number) {
    const path = '/api/media/' + job.id;
    let progress = await firstValueFrom(
      this.http.post<Progress>(path, {
        kind: job.kind,
        gameId: job.gameId,
        extension: extension(file),
        bytes: file.size,
      }),
    );
    while (!progress.complete) {
      if (!this.active(user)) return;
      const { next, partSize } = progress;
      const offset = (next - 1) * partSize;
      this.status.set(file.name + ' · ' + Math.floor((100 * offset) / file.size) + ' %');
      const part = file.slice(offset, offset + partSize, 'application/octet-stream');
      progress = await firstValueFrom(this.http.put<Progress>(path + '/' + next, part));
      if (progress.next <= next) throw new Error('Ungültiger Uploadfortschritt');
    }
  }
}
