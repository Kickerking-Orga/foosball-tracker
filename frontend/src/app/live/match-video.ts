import {signal} from '@angular/core';
import type {GameData, GameFormat, GameLineup, GameVideo, StoredGame} from '../core/models';
import type {ScoutingStore} from '../core/scouting-store';
import {gameNotes} from '../players/insights';
import {TABLE} from '../vision/active-table';
import type {GameAnalysis} from './game-analysis';
import {videoKey} from './live-storage';
import {gameGoals} from './match-stats';
import type {VideoIndex} from './video-index';

interface Recording {
  file: File;
  title: string;
  format: GameFormat;
  lineup: GameLineup;
  data: GameData;
}

function selectedLineup(game: GameAnalysis) {
  const selected = game.lineup();
  return game.format() === '1v1'
    ? {...selected, homeDefenseId: selected.homeAttackId, awayDefenseId: selected.awayAttackId}
    : selected;
}

function score(goals: NonNullable<GameData['goals']>) {
  return {
    scoreHome: goals.filter((g) => g.team === 'home').length,
    scoreAway: goals.filter((g) => g.team === 'away').length,
  };
}

export function videoSnapshot(
  game: GameAnalysis,
  index: VideoIndex,
  factor: number,
  coverage: GameVideo['coverage'],
  duration: number,
): Omit<Recording, 'file'> {
  const format = game.format(),
    lineup = selectedLineup(game);
  const teams = index.snapshot();
  if (!teams) throw new Error('Die Analyse ist noch nicht bereit.');
  const goals = gameGoals(index.goals(), factor);
  return {
    title: game.title().trim().slice(0, 200) || 'Spiel',
    format,
    lineup,
    data: {
      teams,
      goals,
      start: 0,
      video: {name: '', key: '', slowMotion: factor, duration, coverage},
    },
  };
}

/** The recording contains only the source image, no overlay, account data or microphone. */
export class MatchVideo {
  readonly recording = signal(false);
  readonly saving = signal(false);
  readonly saved = signal<string | null>(null);
  readonly lastSaved = signal<string | null>(null);
  readonly error = signal('');
  readonly retry = signal(false);
  private pending: Recording | null = null;
  private pendingSession = 0;
  private recorder: MediaRecorder | null = null;
  private started = 0;
  private finished: Promise<File> | null = null;
  private stopTracks: () => void = () => {};
  private paint: (() => void) | null = null;
  private session = 0;

  constructor(
    private readonly store: ScoutingStore,
    private readonly profile = TABLE,
  ) {}

  newSource() {
    this.session++;
    this.saved.set(null);
    if (!this.pending) this.error.set('');
  }

  start(video: HTMLVideoElement, index: VideoIndex, onEnd: () => void): void {
    if (this.recording() || this.saving() || this.pending) return;
    this.error.set('');
    this.saved.set(null);
    try {
      let stream: MediaStream;
      if (video.srcObject instanceof MediaStream) {
        stream = new MediaStream(video.srcObject.getVideoTracks().map((t) => t.clone()));
      } else {
        const canvas = document.createElement('canvas');
        canvas.width = video.videoWidth;
        canvas.height = video.videoHeight;
        const context = canvas.getContext('2d')!;
        this.paint = () => context.drawImage(video, 0, 0);
        this.paint();
        stream = canvas.captureStream(60);
      }
      this.stopTracks = () => {
        this.paint = null;
        stream.getTracks().forEach((t) => t.stop());
      };
      const mimeType = ['video/webm;codecs=vp8', 'video/mp4', 'video/webm'].find((t) =>
        MediaRecorder.isTypeSupported(t),
      );
      if (!mimeType || !stream.getVideoTracks().length) throw new Error();
      const recorder = new MediaRecorder(stream, {mimeType, videoBitsPerSecond: 6_000_000});
      this.recorder = recorder;
      const parts: Blob[] = [];
      const name =
        'Kicker-' +
        new Date().toISOString().replaceAll(':', '-') +
        (mimeType.startsWith('video/mp4') ? '.mp4' : '.webm');
      this.finished = new Promise((resolve) => {
        recorder.ondataavailable = (event) => {
          if (event.data.size) parts.push(event.data);
        };
        recorder.onstop = () => {
          resolve(new File(parts, name, {type: mimeType.split(';')[0]!}));
          if (this.recorder === recorder && this.recording()) onEnd();
        };
        recorder.onerror = () => {
          this.error.set('Aufnahme wurde unterbrochen. Die Datei kann unvollständig sein.');
        };
      });
      this.lastSaved.set(null);
      this.started = performance.now() / 1000;
      recorder.start(1000);
      index.startLive(this.profile, this.started);
      this.recording.set(true);
    } catch {
      this.stopTracks();
      this.paint = null;
      this.recorder = null;
      this.error.set('Videoaufnahme ist in diesem Browser für diese Quelle nicht verfügbar.');
    }
  }

  frame() {
    this.paint?.();
  }

  async stop(game: GameAnalysis, index: VideoIndex): Promise<void> {
    const recorder = this.recorder;
    if (!recorder || !this.recording()) return;
    const session = this.session;
    const seconds = performance.now() / 1000 - this.started;
    const snapshot = videoSnapshot(game, index, 1, 'live', seconds);
    this.recording.set(false);
    this.saving.set(true);
    this.recorder = null;
    if (recorder.state !== 'inactive') recorder.stop();
    this.stopTracks();
    this.stopTracks = () => {};
    const file = await this.finished!;
    this.finished = null;
    this.saving.set(false);
    if (!file.size) {
      this.error.set('Die Aufnahme hat keine Videobilder geliefert.');
      return;
    }
    await this.save({...snapshot, file}, session);
  }

  async saveFile(
    file: File,
    game: GameAnalysis,
    index: VideoIndex,
    factor: number,
    duration: number,
  ) {
    if (this.saving() || this.pending) return;
    this.error.set('');
    const coverage = index.status() === 'done' ? 'complete' : 'partial';
    await this.save(
      {...videoSnapshot(game, index, factor, coverage, duration), file},
      this.session,
    );
  }

  lineupChanged(saved: StoredGame, game: GameAnalysis) {
    const lineup = selectedLineup(game);
    return (
      game.format() !== saved.format ||
      (Object.keys(lineup) as (keyof GameLineup)[]).some((k) => lineup[k] !== saved[k])
    );
  }

  async updateLineup(saved: StoredGame, game: GameAnalysis) {
    if (this.saving() || saved.data.segments?.length) return;
    const lineup = selectedLineup(game);
    await this.update(saved, async () => {
      await this.store.updateGame(saved.id, {...lineup, format: game.format()});
    });
  }

  async complete(saved: StoredGame, index: VideoIndex, factor: number) {
    const video = saved.data.video,
      teams = index.teams();
    if (this.saving() || index.status() !== 'done' || !teams || video?.coverage !== 'partial')
      return;
    const goals = gameGoals(index.goals(), factor);
    const data: GameData = {
      ...saved.data,
      teams,
      goals,
      video: {...video, slowMotion: factor, coverage: 'complete'},
    };
    await this.update(saved, () => this.store.reviseGame(saved.id, data, score(goals)));
  }

  private async update(saved: StoredGame, write: () => Promise<void>) {
    this.saving.set(true);
    this.error.set('');
    try {
      await write();
      const revised = this.store.game(saved.id);
      if (revised) await this.store.replaceGameNotes(saved.id, gameNotes(revised, this.profile));
    } catch {
      this.error.set('Änderung konnte nicht vollständig gespeichert werden.');
    } finally {
      this.saving.set(false);
    }
  }

  async retrySave() {
    if (this.pending) await this.save(this.pending, this.pendingSession);
  }

  download() {
    if (!this.pending) return;
    const link = document.createElement('a');
    link.href = URL.createObjectURL(this.pending.file);
    link.download = this.pending.file.name;
    link.click();
    setTimeout(() => URL.revokeObjectURL(link.href), 30000);
    this.pending = null;
    this.retry.set(false);
    this.error.set('');
  }

  private async save(record: Recording, session: number) {
    this.saving.set(true);
    const {file, title, lineup, format, data} = record;
    data.video = {...data.video!, key: videoKey(file), name: file.name};
    const goals = data.goals!;
    try {
      const saved = await this.store.saveGame(
        {
          ...lineup,
          title,
          format,
          data,
          playedAt: new Date().toISOString(),
          ...score(goals),
        },
        gameNotes({...lineup, data}, this.profile),
        file,
      );
      this.lastSaved.set(saved.id);
      if (this.session === session) this.saved.set(saved.id);
      if (this.retry()) this.error.set('');
      this.pending = null;
      this.retry.set(false);
    } catch {
      this.pendingSession = session;
      this.pending = record;
      this.retry.set(true);
      this.error.set(
        'Speichern fehlgeschlagen. Prüfe den freien Browserspeicher oder lade das Video herunter.',
      );
    } finally {
      this.saving.set(false);
    }
  }
}
