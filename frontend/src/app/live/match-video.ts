import {SourceRecorder} from './source-recorder';
import {signal} from '@angular/core';
import type {Game, GameData, GameFormat, GameLineup, GameVideo, StoredGame} from '../core/models';
import type {ScoutingStore} from '../core/scouting-store';
import {gameNotes} from '../players/insights';
import {TABLE} from '../vision/active-table';
import type {GameAnalysis} from './game-analysis';
import {videoKey} from './live-storage';
import {gameGoals} from './match-stats';
import {tally} from './score-keeper';
import type {VideoIndex} from './video-index';

interface Recording {
  file: File;
  title: string;
  format: GameFormat;
  lineup: GameLineup;
  data: GameData;
  score: Pick<Game, 'scoreHome' | 'scoreAway'>;
}

function selectedLineup(game: GameAnalysis) {
  const selected = game.lineup();
  return game.format() === '1v1'
    ? {...selected, homeDefenseId: selected.homeAttackId, awayDefenseId: selected.awayAttackId}
    : selected;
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
  const {sets, ...score} = tally(goals, index.counters);
  return {
    title: game.title().trim().slice(0, 200) || 'Spiel',
    format,
    lineup,
    score,
    data: {
      teams,
      goals,
      sets,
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
  private readonly capture = new SourceRecorder();
  readonly error = this.capture.error;
  readonly retry = signal(false);
  private pending: Recording | null = null;
  private pendingSession = 0;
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
    if (!this.capture.start(video, onEnd)) return;
    this.lastSaved.set(null);
    index.startLive(this.profile, this.capture.started);
    this.recording.set(true);
  }

  frame() {
    this.capture.frame();
  }

  async stop(game: GameAnalysis, index: VideoIndex): Promise<void> {
    if (!this.recording()) return;
    const session = this.session;
    const seconds = performance.now() / 1000 - this.capture.started;
    const snapshot = videoSnapshot(game, index, 1, 'live', seconds);
    this.recording.set(false);
    this.saving.set(true);
    const file = await this.capture.stop();
    this.saving.set(false);
    if (!file) return;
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
    const {sets, ...score} = tally(goals, index.counters);
    const data: GameData = {
      ...saved.data,
      teams,
      goals,
      sets,
      video: {...video, slowMotion: factor, coverage: 'complete'},
    };
    await this.update(saved, () => this.store.reviseGame(saved.id, data, score));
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
    const {file, title, lineup, format, data, score} = record;
    data.video = {...data.video!, key: videoKey(file), name: file.name};
    try {
      const saved = await this.store.saveGame(
        {
          ...lineup,
          title,
          format,
          data,
          playedAt: new Date().toISOString(),
          ...score,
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
