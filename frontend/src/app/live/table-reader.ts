import { HttpClient } from '@angular/common/http';
import { computed, effect, inject, Injectable, isDevMode, signal } from '@angular/core';
import { AuthStore } from '../core/auth';
import { READING_SIZE, type TableReading } from '../vision/ai-table';
import { loadReaderSettings, saveReaderSettings, type ReaderSettings } from './live-storage';
import { askMistral, MISTRAL_URL } from './mistral';

/** Vision models to choose from, the first is the default. Benchmark in `e2e/README.md`. */
export const READER_MODELS = [
  { id: 'mistral-5-nano', name: 'Mistral 5 Nano' },
  { id: 'mistral-5-flash', name: 'Mistral 5 Flash' },
] as const;

/** The example server on this computer adds the key itself, see `proxy.examples.mjs`. */
const DEV_URL = '/mistral';
/** So does our server for signed-in accounts, see `api/app/TableReader.php`. */
const SERVER_URL = '/api/mistral';

/** A saved model that is no longer offered gives way to the default. */
function initialSettings(): ReaderSettings {
  const saved = loadReaderSettings();
  const model = READER_MODELS.find(({ id }) => id === saved?.model) ?? READER_MODELS[0];
  return { key: '', automatic: false, ...saved, model: model.id };
}

/** Reads make and position of the table with a vision model, using the key of the user or a shared one. */
@Injectable({ providedIn: 'root' })
export class TableReader {
  private readonly auth = inject(AuthStore);
  readonly settings = signal(initialSettings());
  readonly devKey = signal(false);
  readonly serverKey = signal(false);
  readonly ready = computed(() => !!this.settings().key || this.devKey() || this.serverKey());
  /** Read every new source without asking. The user has to allow that. */
  readonly automatic = computed(() => this.ready() && this.settings().automatic);

  constructor() {
    const http = inject(HttpClient);
    effect((onCleanup) => {
      this.serverKey.set(false);
      if (!this.auth.user()) return;
      const request = http.get<boolean>(SERVER_URL).subscribe({
        next: (enabled) => this.serverKey.set(enabled === true),
        error: () => undefined,
      });
      onCleanup(() => request.unsubscribe());
    });
    if (isDevMode())
      fetch(DEV_URL + '/v1/models')
        .then((response) =>
          this.devKey.set(
            response.ok && !!response.headers.get('content-type')?.includes('application/json'),
          ),
        )
        .catch(() => undefined);
  }

  save(settings: ReaderSettings): void {
    this.settings.set(settings);
    saveReaderSettings(settings);
  }

  /** Sends the current picture. Null if the answer is of no use, `MistralError` if there is none. */
  async read(video: HTMLVideoElement): Promise<TableReading | null> {
    const aspect = video.videoWidth / video.videoHeight;
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = READING_SIZE;
    const context = canvas.getContext('2d')!;
    context.fillRect(0, 0, READING_SIZE, READING_SIZE);
    context.drawImage(
      video,
      0,
      0,
      READING_SIZE * Math.min(1, aspect),
      READING_SIZE * Math.min(1, 1 / aspect),
    );
    const { key, model } = this.settings();
    const picture = canvas.toDataURL('image/jpeg', 0.92);
    if (key) return (await askMistral(picture, aspect, model, key, MISTRAL_URL)).reading;
    const [token, url] = this.devKey() ? [null, DEV_URL] : [this.auth.token(), SERVER_URL];
    return (await askMistral(picture, aspect, model, token, url)).reading;
  }
}
