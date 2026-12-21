import {computed, Injectable, signal, type WritableSignal} from '@angular/core';
import {openDB, type DBSchema, type IDBPDatabase} from 'idb';
import {Subject} from 'rxjs';
import type {TrainingSession} from '../training/training';
import {mergeScoutingData, type ScoutingData} from '../vision/scouting';
import type {
  Game,
  GameData,
  NoteKind,
  PlayerNote,
  PlayerPosition,
  SceneClip,
  SceneClipInfo,
  ScoutedPlayer,
  ScoutingRecording,
  StoredGame,
  StoredNote,
  StoredPlayer,
  StoredRecording,
} from './models';
import {
  gameRole,
  playerExport,
  playerShares,
  withoutPlayer,
  type PlayerExport,
} from './player-data';

interface ScoutingDb extends DBSchema {
  exports: { key: string; value: {owner:number; file: File}; indexes: {owner:number} };
  players: { key: string; value: StoredPlayer };
  recordings: { key: string; value: StoredRecording };
  games: { key: string; value: StoredGame };
  notes: { key: string; value: StoredNote };
  meta: { key: string; value: string };
  videos: { key: string; value: File };
  clips: { key: string; value: SceneClip; indexes: { gameId: string } };
}

/** Device-only. Keep video blobs out of the training history query. */
interface TrainingDb extends DBSchema {
  sessions: {key: string; value: TrainingSession};
  videos: {key: string; value: File};
}

type StoredItem = StoredPlayer | StoredRecording | StoredGame | StoredNote;

/** What the game analysis hands over to be saved. */
export type GameInput = Omit<Game, 'id' | 'updatedAt' | 'deleted'>;

/** A strength or weakness found automatically for a player of a saved game. */
export interface AutoNote {
  playerId: string;
  kind: NoteKind;
  area: string;
  text: string;
  insightKey: string;
}

/** The player picked for new recordings is a setting of this device, not synced. */
const SELECTED_KEY = 'kicker.scouting.selected';
/** Team new players and games are shared with; a setting of this device. */
const ACTIVE_TEAM_KEY = 'kicker.team.active';
/** Where players and recordings were kept before they were synced. */
const LEGACY_PLAYERS_KEY = 'kicker.scouting.players';
const LEGACY_RECORDINGS_KEY = 'kicker.scouting.recordings';

/**
 * The player database: scouted players, their recordings, analysed games and the strengths and
 * weaknesses noted for them. Offline first in IndexedDB: every change is made locally and marked
 * dirty, {@link SyncService} pushes it once an account is connected. Deletions stay as
 * tombstones until every device has seen them.
 */
@Injectable({providedIn: 'root'})
export class ScoutingStore {
  private readonly db: Promise<IDBPDatabase<ScoutingDb>> = openDB<ScoutingDb>(
    'kicker-scouting',
    5,
    {
      upgrade(db, oldVersion) {
        if (oldVersion < 5) db.createObjectStore('exports').createIndex('owner', 'owner');
        if (oldVersion < 4) db.createObjectStore('videos');
        if (oldVersion < 1) {
          db.createObjectStore('players', {keyPath: 'id'});
          db.createObjectStore('recordings', {keyPath: 'id'});
          db.createObjectStore('meta');
        }
        if (oldVersion < 2) {
          db.createObjectStore('games', {keyPath: 'id'});
          db.createObjectStore('notes', {keyPath: 'id'});
        }
        if (oldVersion < 3) {
          db.createObjectStore('clips', {keyPath: 'id'}).createIndex('gameId', 'gameId');
        }
      },
    },
  );
  private readonly allPlayers = signal<StoredPlayer[]>([]);
  private readonly allRecordings = signal<StoredRecording[]>([]);
  private readonly allGames = signal<StoredGame[]>([]);
  private readonly allNotes = signal<StoredNote[]>([]);
  // Open separately so tabs already watching a match don't block a schema upgrade.
  private readonly trainingDb = openDB<TrainingDb>('kicker-training-series', 1, {
    upgrade(db) {
      db.createObjectStore('sessions', {keyPath: 'id'});
      db.createObjectStore('videos');
    },
  });
  private readonly allTraining = signal<TrainingSession[]>([]);
  readonly trainingSessions = computed(() =>
    [...this.allTraining()].sort((a, b) => b.date.localeCompare(a.date)),
  );
  /** The scene clips of this device, without their pictures. */
  readonly videoIds = signal<string[]>([]);
  readonly clips = signal<SceneClipInfo[]>([]);

  /** Resolves once the stored data has been loaded. */
  readonly ready: Promise<void> = this.load();
  readonly players = computed(() =>
                                this.allPlayers()
                                  .filter((p) => !p.deleted)
                                  .sort((a, b) => a.name.localeCompare(b.name)),
  );
  readonly recordings = computed(() =>
                                   this.allRecordings()
                                     .filter((r) => !r.deleted)
                                     .sort((a, b) => b.savedAt.localeCompare(a.savedAt)),
  );
  readonly games = computed(() =>
                              this.allGames()
                                .filter((g) => !g.deleted)
                                .sort((a, b) => b.playedAt.localeCompare(a.playedAt)),
  );
  readonly notes = computed(() =>
                              this.allNotes()
                                .filter((n) => !n.deleted)
                                .sort((a, b) => b.createdAt.localeCompare(a.createdAt)),
  );
  /** Player new recordings are saved for; null = not assigned yet. */
  readonly selectedId = signal<string | null>(readSelected());
  readonly selected = computed(
    () => this.players().find((p) => p.id === this.selectedId()) ?? null,
  );
  readonly pendingCount = computed(
    () =>
      this.allPlayers().filter((p) => p.dirty).length +
      this.allRecordings().filter((r) => r.dirty).length +
      this.allGames().filter((g) => g.dirty).length +
      this.allNotes().filter((n) => n.dirty).length,
  );
  /** Fires after every syncable local change. */
  readonly changed = new Subject<void>();
  /** New players and games go to this team; null = only for the own account. */
  readonly activeTeamId = signal<string | null>(readJson<string>(ACTIVE_TEAM_KEY));

  player(id: string): StoredPlayer | undefined {
    return this.players().find((p) => p.id === id);
  }

  async addPlayer(name: string, position: PlayerPosition): Promise<StoredPlayer> {
    await this.ready;
    const time = now();
    const player = await this.writePlayer({
                                            id: crypto.randomUUID(),
                                            name,
                                            position,
                                            teamId: this.activeTeamId(),
                                            createdAt: time,
                                            updatedAt: time,
                                            deleted: false,
                                            dirty: true,
                                          });
    this.select(player.id);
    return player;
  }

  async updatePlayer(
    id: string,
    patch: Partial<Pick<ScoutedPlayer, 'name' | 'position'>>,
  ): Promise<void> {
    const player = this.player(id);
    if (player) {
      await this.writePlayer({...player, ...patch, updatedAt: now(), dirty: true});
    }
  }

  /**
   * Erases the player: their recordings and notes go; games keep score and counts but no longer
   * name them (positions open, the moments marked for them gone). Like every deletion it leaves a
   * tombstone that keeps nothing about the player.
   */
  async deletePlayer(id: string): Promise<void> {
    const player = this.player(id);
    if (!player) {
      return;
    }
    for (const recording of this.recordingsOf(id)) {
      await this.deleteRecording(recording.id);
    }
    for (const note of this.notesOf(id)) {
      await this.deleteNote(note.id);
    }
    for (const game of this.games()) {
      const cleared = withoutPlayer(game, id);
      if (cleared) {
        await this.writeGame({...cleared, updatedAt: now(), dirty: true});
      }
    }
    await this.writePlayer(erased({...player, updatedAt: now(), dirty: true}));
    await this.pruneClips();
    if (this.selectedId() === id) {
      this.select(null);
    }
  }

  /** Everything about one player, to hand it out (see `playerExport`). */
  exportPlayer(id: string): PlayerExport | null {
    const player = this.player(id);
    if (!player) return null;
    return playerExport(
      player, this.recordings(), this.games(), this.notes(), now(), this.trainingSessions(),
    );
  }

  select(id: string | null): void {
    this.selectedId.set(id);
    localStorage.setItem(SELECTED_KEY, JSON.stringify(id));
  }

  async assign(recordingId: string, playerId: string | null): Promise<void> {
    const recording = this.recordings().find((r) => r.id === recordingId);
    if (recording) {
      await this.writeRecording({...recording, playerId, updatedAt: now(), dirty: true});
    }
  }

  async deleteRecording(id: string): Promise<void> {
    const recording = this.recordings().find((r) => r.id === id);
    if (recording) {
      await this.writeRecording(erased({...recording, updatedAt: now(), dirty: true}));
    }
  }

  recordingsOf(playerId: string | null): StoredRecording[] {
    return this.recordings().filter((r) => r.playerId === playerId);
  }

  /**
   * All recordings and games of a player added up, or null without any. Of a game only the
   * rods the player played count, stretch by stretch if positions were swapped (see `playerShares`).
   */
  profile(playerId: string | null): ScoutingData | null {
    const fromGames = playerId
                      ? this.gamesOf(playerId).flatMap((game) => playerShares(game, playerId).map((s) => s.own))
                      : [];
    return mergeScoutingData([...this.recordingsOf(playerId).map((r) => r.data), ...fromGames]);
  }

  /** The other teams' counts while a player defended, for the goals they let in. */
  opponentProfile(playerId: string): ScoutingData | null {
    return mergeScoutingData(
      this.gamesOf(playerId).flatMap((game) =>
                                       playerShares(game, playerId)
                                         .filter((s) => s.positions.defense)
                                         .map((s) => s.opponent),
      ),
    );
  }

  // ---------- training (local only, independent of competitive statistics and sync) ----------

  async saveTraining(session: TrainingSession, video?: File): Promise<void> {
    await this.ready;
    // Another tab may have deleted a player while a series was being recorded.
    const db = await this.db;
    for (const id of [session.playerId, session.partnerId]) {
      if (id && (await db.get('players', id))?.deleted !== false) {
        throw new Error('Ein Spieler dieser Serie ist nicht mehr verfügbar.');
      }
    }

    // Corrections keep the original file. Both stores commit together, also on quota errors.
    const tx = (await this.trainingDb).transaction(['sessions', 'videos'], 'readwrite');
    const videos = tx.objectStore('videos');
    if (session.hasVideo && !video && !(await videos.count(session.id))) {
      throw new Error('Die Aufnahme dieser Serie fehlt.');
    }
    await Promise.all([
      tx.objectStore('sessions').put(session),
      !session.hasVideo ? videos.delete(session.id) : video && videos.put(video, session.id),
      tx.done,
    ]);
    this.allTraining.update((list) => [...list.filter((s) => s.id !== session.id), session]);
  }

  async trainingVideo(id: string): Promise<File | undefined> {
    await this.ready;
    return (await this.trainingDb).get('videos', id);
  }

  async deleteTraining(id: string): Promise<void> {
    await this.ready;
    await this.eraseTraining([id]);
    this.allTraining.update((list) => list.filter((s) => s.id !== id));
  }

  private async eraseTraining(ids: string[]): Promise<void> {
    const tx = (await this.trainingDb).transaction(['sessions', 'videos'], 'readwrite');
    await Promise.all([
      ...ids.map((id) => tx.objectStore('sessions').delete(id)),
      ...ids.map((id) => tx.objectStore('videos').delete(id)),
      tx.done,
    ]);
  }

  /** On deletion or loss of team access, remove local sessions of either participant. */
  private async loadTraining(): Promise<void> {
    const sessions = await (await this.trainingDb).getAll('sessions');
    if (!sessions.length) {
      this.allTraining.set([]);
      return;
    }
    const players = await (await this.db).getAll('players');
    const ids = new Set(players.filter((p) => !p.deleted).map((p) => p.id));
    const missing = (s: TrainingSession) =>
      (s.playerId && !ids.has(s.playerId)) || (s.partnerId && !ids.has(s.partnerId));
    const gone = sessions.filter(missing).map((s) => s.id);
    if (gone.length) await this.eraseTraining(gone);
    this.allTraining.set(sessions.filter((s) => !missing(s)));
  }

  // ---------- games ----------

  game(id: string): StoredGame | undefined {
    return this.games().find((g) => g.id === id);
  }

  gamesOf(playerId: string): StoredGame[] {
    return this.games().filter((game) => gameRole(game, playerId) !== null);
  }

  /** Saves an analysed game together with what was found out about its players. */
  async saveGame(input: GameInput, autoNotes: AutoNote[], video?: File): Promise<StoredGame> {
    await this.ready;
    const time = now();
    const game = await this.writeGame({
      ...input, id: crypto.randomUUID(), teamId: this.activeTeamId(), updatedAt: time,
      deleted: false, dirty: true,
    }, true, video);
    for (const note of autoNotes) {
      await this.writeNote({
                             ...note,
                             id: crypto.randomUUID(),
                             teamId: this.teamOf(note.playerId),
                             gameId: game.id,
                             source: 'auto',
                             createdAt: time,
                             updatedAt: time,
                             deleted: false,
                             dirty: true,
                           });
    }
    return game;
  }

  async updateGame(
    id: string,
    patch: Partial<Omit<Game, 'id' | 'data' | 'updatedAt' | 'deleted'>>,
  ): Promise<void> {
    const game = this.game(id);
    if (game) {
      await this.writeGame({...game, ...patch, updatedAt: now(), dirty: true});
    }
  }

  /** Corrected counts of a game, e.g. a recognised shot that was none, and the score with them. */
  async reviseGame(
    id: string,
    data: GameData,
    patch: Partial<Pick<Game, 'scoreHome' | 'scoreAway'>> = {},
  ): Promise<void> {
    const game = this.game(id);
    if (game) {
      await this.writeGame({...game, ...patch, data, updatedAt: now(), dirty: true});
    }
  }

  /** After the lineup changed: what was found in the game now belongs to other players. */
  async replaceGameNotes(gameId: string, autoNotes: AutoNote[]): Promise<void> {
    for (const note of this.notes().filter((n) => n.gameId === gameId && n.source === 'auto')) {
      await this.deleteNote(note.id);
    }
    const time = now();
    for (const note of autoNotes) {
      await this.writeNote({
                             ...note,
                             id: crypto.randomUUID(),
                             teamId: this.teamOf(note.playerId),
                             gameId,
                             source: 'auto',
                             createdAt: time,
                             updatedAt: time,
                             deleted: false,
                             dirty: true,
                           });
    }
  }

  /** The strengths and weaknesses found in the game go with it. */
  async deleteGame(id: string): Promise<void> {
    const game = this.game(id);
    if (!game) {
      return;
    }
    await this.writeGame(erased({...game, updatedAt: now(), dirty: true}));
    for (const note of this.notes().filter((n) => n.gameId === id)) {
      await this.deleteNote(note.id);
    }
    await this.pruneClips();
  }

  async video(id: string): Promise<File | undefined> {
    return (await this.db).get('videos', id);
  }

  async attachVideo(id: string, file: File): Promise<void> {
    const db = await this.db;
    if (!this.game(id)) throw new Error('Das Spiel ist nicht mehr verfügbar.');
    await db.put('videos', file, id);
    this.videoIds.update(ids => [...ids.filter(key => key !== id), id]);
  }

  async removeVideo(id: string): Promise<void> {
    await (await this.db).delete('videos', id);
    this.videoIds.update(ids => ids.filter(key => key !== id));
  }

  async queueExport(file: File, owner:number) {
    await (await this.db).put('exports', {file,owner}, crypto.randomUUID());
  }

  async exportsFor(user:number) {
    return (await this.db).getAllKeysFromIndex('exports','owner',user);
  }

  async exportFile(id:string) {
    return (await (await this.db).get('exports',id))?.file;
  }

  async dropExport(id:string) {
    await (await this.db).delete('exports',id);
  }

  // ---------- scene clips ----------

  async saveClips(gameId: string, clips: Omit<SceneClip, 'id' | 'gameId'>[]): Promise<void> {
    if (clips.length === 0) {
      return;
    }
    const db = await this.db;
    const saved = clips.map((clip) => ({...clip, id: crypto.randomUUID(), gameId}));
    for (const clip of saved) {
      await db.put('clips', clip);
    }
    this.clips.update((list) => [...list, ...saved.map(clipInfo)]);
  }

  /** The clip that shows a moment of a game best: it covers the time, its own moment is nearest. */
  clipAt(gameId: string, time: number): SceneClipInfo | null {
    let best: SceneClipInfo | null = null;
    for (const clip of this.clips()) {
      if (
        clip.gameId !== gameId ||
        time < clip.start - CLIP_SLACK ||
        time > clip.end + CLIP_SLACK
      ) {
        continue;
      }
      if (!best || Math.abs(clip.time - time) < Math.abs(best.time - time)) {
        best = clip;
      }
    }
    return best;
  }

  async clip(id: string): Promise<SceneClip | undefined> {
    return (await this.db).get('clips', id);
  }

  async deleteAllClips(): Promise<void> {
    await (await this.db).clear('clips');
    this.clips.set([]);
  }

  /**
   * Clips go with their game, and a marker's clip with the marker – also when that happened on
   * another device (a deleted game, an erased player).
   */
  private async pruneClips(): Promise<void> {
    const games = new Map(this.games().map((g) => [g.id, g]));
    for (const id of this.videoIds()) {
      if (!games.has(id)) await this.removeVideo(id);
    }
    const kept = (clip: SceneClipInfo) => {
      const game = games.get(clip.gameId);
      if (!game) {
        return false;
      }
      return (
        clip.kind === 'goal' ||
        (game.data.markers ?? []).some((m) => m.time === clip.time && m.playerId === clip.playerId)
      );
    };
    const gone = this.clips().filter((clip) => !kept(clip));
    if (gone.length === 0) {
      return;
    }
    const db = await this.db;
    for (const clip of gone) {
      await db.delete('clips', clip.id);
    }
    this.clips.update((list) => list.filter((clip) => kept(clip)));
  }

  // ---------- strengths and weaknesses ----------

  notesOf(playerId: string): StoredNote[] {
    return this.notes().filter((n) => n.playerId === playerId);
  }

  async addNote(playerId: string, kind: NoteKind, area: string, text: string): Promise<void> {
    await this.ready;
    const time = now();
    await this.writeNote({
                           id: crypto.randomUUID(),
                           teamId: this.teamOf(playerId),
                           playerId,
                           gameId: null,
                           kind,
                           area,
                           text,
                           source: 'manual',
                           insightKey: null,
                           createdAt: time,
                           updatedAt: time,
                           deleted: false,
                           dirty: true,
                         });
  }

  // ---------- teams ----------

  setActiveTeam(teamId: string | null): void {
    this.activeTeamId.set(teamId);
    localStorage.setItem(ACTIVE_TEAM_KEY, JSON.stringify(teamId));
  }

  /** Shares everything that is only the own account's with a team. */
  async shareAll(teamId: string): Promise<number> {
    await this.ready;
    const time = now();
    let count = 0;
    const share = <T extends { teamId?: string | null; deleted: boolean }>(item: T): T | null => {
      if (item.teamId || item.deleted) {
        return null;
      }
      count++;
      return {...item, teamId, updatedAt: time, dirty: true};
    };
    for (const p of this.allPlayers()) {
      const shared = share(p);
      if (shared) {
        await this.writePlayer(shared);
      }
    }
    for (const r of this.allRecordings()) {
      const shared = share(r);
      if (shared) {
        await this.writeRecording(shared);
      }
    }
    for (const g of this.allGames()) {
      const shared = share(g);
      if (shared) {
        await this.writeGame(shared);
      }
    }
    for (const n of this.allNotes()) {
      const shared = share(n);
      if (shared) {
        await this.writeNote(shared);
      }
    }
    return count;
  }

  /**
   * Drops the local copies of teams the account no longer belongs to. The server sends no
   * deletion for them; nothing is pushed, the team keeps its data.
   */
  async forgetTeamsExcept(teamIds: string[]): Promise<void> {
    await this.ready;
    const keep = new Set(teamIds);
    const gone = (item: { teamId?: string | null }) => !!item.teamId && !keep.has(item.teamId);
    const db = await this.db;
    const drop = async <T extends { id: string; teamId?: string | null }>(
      storeName: 'players' | 'recordings' | 'games' | 'notes',
      all: WritableSignal<T[]>,
    ) => {
      const dropped = all().filter(gone);
      for (const item of dropped) {
        await db.delete(storeName, item.id);
      }
      if (dropped.length > 0) {
        all.update((list) => list.filter((item) => !gone(item)));
      }
    };
    await drop('players', this.allPlayers);
    await drop('recordings', this.allRecordings);
    await drop('games', this.allGames);
    await drop('notes', this.allNotes);
    await this.loadTraining();
    await this.pruneClips();
    if (this.activeTeamId() && !keep.has(this.activeTeamId()!)) {
      this.setActiveTeam(null);
    }
  }

  /** Notes about a team's player belong to the team, so every member sees them. */
  private teamOf(playerId: string): string | null {
    return this.player(playerId)?.teamId ?? this.activeTeamId();
  }

  async deleteNote(id: string): Promise<void> {
    const note = this.notes().find((n) => n.id === id);
    if (note) {
      await this.writeNote(erased({...note, updatedAt: now(), dirty: true}));
    }
  }

  // ---------- sync ----------

  dirtyPlayers(): StoredPlayer[] {
    return this.allPlayers().filter((p) => p.dirty);
  }

  dirtyRecordings(): StoredRecording[] {
    return this.allRecordings().filter((r) => r.dirty);
  }

  dirtyGames(): StoredGame[] {
    return this.allGames().filter((g) => g.dirty);
  }

  dirtyNotes(): StoredNote[] {
    return this.allNotes().filter((n) => n.dirty);
  }

  /** Stores the server's answer to a push, unless the player was edited again meanwhile. */
  async acknowledgePlayer(server: ScoutedPlayer, pushedUpdatedAt: string): Promise<void> {
    const local = this.allPlayers().find((p) => p.id === server.id);
    if (local && local.updatedAt !== pushedUpdatedAt) {
      return;
    }
    await this.writePlayer({...server, dirty: false}, false);
  }

  async acknowledgeRecording(server: ScoutingRecording, pushedUpdatedAt: string): Promise<void> {
    const local = this.allRecordings().find((r) => r.id === server.id);
    if (local && local.updatedAt !== pushedUpdatedAt) {
      return;
    }
    await this.writeRecording({...server, dirty: false}, false);
  }

  async acknowledgeGame(server: Game, pushedUpdatedAt: string): Promise<void> {
    const local = this.allGames().find((g) => g.id === server.id);
    if (local && local.updatedAt !== pushedUpdatedAt) {
      return;
    }
    await this.writeGame({...server, dirty: false}, false);
  }

  async acknowledgeNote(server: PlayerNote, pushedUpdatedAt: string): Promise<void> {
    const local = this.allNotes().find((n) => n.id === server.id);
    if (local && local.updatedAt !== pushedUpdatedAt) {
      return;
    }
    await this.writeNote({...server, dirty: false}, false);
  }

  /** Applies pulled changes; local edits that are not pushed yet and newer win. */
  async mergeRemotePlayers(remote: ScoutedPlayer[]): Promise<void> {
    await this.mergeRemote('players', this.allPlayers, remote);
    if (remote.some((p) => p.deleted)) await this.loadTraining();
  }

  async mergeRemoteRecordings(remote: ScoutingRecording[]): Promise<void> {
    await this.mergeRemote('recordings', this.allRecordings, remote);
  }

  async mergeRemoteGames(remote: Game[]): Promise<void> {
    await this.mergeRemote('games', this.allGames, remote);
    await this.pruneClips();
  }

  async mergeRemoteNotes(remote: PlayerNote[]): Promise<void> {
    await this.mergeRemote('notes', this.allNotes, remote);
  }

  async getMeta(key: string): Promise<string | undefined> {
    return (await this.db).get('meta', key);
  }

  async setMeta(key: string, value: string): Promise<void> {
    await (await this.db).put('meta', value, key);
  }

  /** Removes everything stored on this device, including the sync cursors. */
  async clear(): Promise<void> {
    await this.ready;
    const tx = (await this.trainingDb).transaction(['sessions', 'videos'], 'readwrite');
    await Promise.all([tx.objectStore('sessions').clear(), tx.objectStore('videos').clear(), tx.done]);
    this.allTraining.set([]);
    const db = await this.db;
    await db.clear('players');
    await db.clear('recordings');
    await db.clear('games');
    await db.clear('notes');
    await db.clear('meta');
    await db.clear('exports');
    await db.clear('videos');
    this.videoIds.set([]);
    await db.clear('clips');
    this.clips.set([]);
    this.allPlayers.set([]);
    this.allRecordings.set([]);
    this.allGames.set([]);
    this.allNotes.set([]);
    this.select(null);
  }

  private async mergeRemote<T extends { id: string; updatedAt: string; dirty: boolean }>(
    storeName: 'players' | 'recordings' | 'games' | 'notes',
    all: WritableSignal<T[]>,
    remote: Omit<T, 'dirty'>[],
  ): Promise<void> {
    const db = await this.db;
    const local = new Map(all().map((item) => [item.id, item]));
    const applied = new Map<string, T>();
    const tx = db.transaction(storeName, 'readwrite');
    for (const server of remote) {
      const current = local.get(server.id);
      if (current?.dirty && Date.parse(current.updatedAt) >= Date.parse(server.updatedAt)) {
        continue;
      }
      const stored = {...server, dirty: false} as T;
      applied.set(stored.id, stored);
      // The value type follows from storeName, which TypeScript cannot narrow here.
      await tx.store.put(stored as never);
    }
    await tx.done;
    all.update((list) => [...list.filter((item) => !applied.has(item.id)), ...applied.values()]);
  }

  private async writePlayer(player: StoredPlayer, notify = true): Promise<StoredPlayer> {
    await (await this.db).put('players', player);
    this.allPlayers.update((list) => [...list.filter((p) => p.id !== player.id), player]);
    if (player.deleted) await this.loadTraining();
    if (notify) {
      this.changed.next();
    }
    return player;
  }

  private async writeRecording(
    recording: StoredRecording,
    notify = true,
  ): Promise<StoredRecording> {
    await (await this.db).put('recordings', recording);
    this.allRecordings.update((list) => [...list.filter((r) => r.id !== recording.id), recording]);
    if (notify) {
      this.changed.next();
    }
    return recording;
  }

  private async writeGame(game: StoredGame, notify = true, video?: File): Promise<StoredGame> {
    const db = await this.db;
    if (video) {
      // Fail atomically on quota exhaustion. The video always remains local.
      const tx = db.transaction(['games', 'videos'], 'readwrite');
      await Promise.all([tx.objectStore('videos').put(video, game.id), tx.objectStore('games').put(game), tx.done]);
      this.videoIds.update(ids => [...ids, game.id]);
    } else await db.put('games', game);
    this.allGames.update((list) => [...list.filter((g) => g.id !== game.id), game]);
    if (notify) {
      this.changed.next();
    }
    return game;
  }

  private async writeNote(note: StoredNote, notify = true): Promise<void> {
    await (await this.db).put('notes', note);
    this.allNotes.update((list) => [...list.filter((n) => n.id !== note.id), note]);
    if (notify) {
      this.changed.next();
    }
  }

  private async load(): Promise<void> {
    const db = await this.db;
    this.allPlayers.set(await db.getAll('players'));
    this.allRecordings.set(await db.getAll('recordings'));
    this.allGames.set(await db.getAll('games'));
    this.videoIds.set(await db.getAllKeys('videos'));
    this.allNotes.set(await db.getAll('notes'));
    // The pictures are only read when a clip is played.
    this.clips.set((await db.getAll('clips')).map(clipInfo));
    await this.emptyOldTombstones();
    await this.importLegacy();
    await this.loadTraining();
  }

  /** Tombstones written before they were emptied still held names and texts. */
  private async emptyOldTombstones(): Promise<void> {
    const full = (item: StoredItem) =>
      item.deleted && JSON.stringify(erased(item)) !== JSON.stringify(item);
    for (const p of this.allPlayers().filter(full)) {
      await this.writePlayer(erased(p), false);
    }
    for (const r of this.allRecordings().filter(full)) {
      await this.writeRecording(erased(r), false);
    }
    for (const g of this.allGames().filter(full)) {
      await this.writeGame(erased(g), false);
    }
    for (const n of this.allNotes().filter(full)) {
      await this.writeNote(erased(n), false);
    }
  }

  /** Players and recordings saved before they were synced move into the database once. */
  private async importLegacy(): Promise<void> {
    const players = readJson<{ id: string; name: string; createdAt: string }[]>(LEGACY_PLAYERS_KEY);
    const recordings = readJson<
      {
        id: string;
        playerId: string | null;
        title: string;
        savedAt: string;
        data: ScoutingData;
      }[]
    >(LEGACY_RECORDINGS_KEY);
    if (!players && !recordings) {
      return;
    }
    const time = now();
    for (const p of players ?? []) {
      await this.writePlayer(
        {...p, position: 'defense', updatedAt: time, deleted: false, dirty: true},
        false,
      );
    }
    for (const r of recordings ?? []) {
      await this.writeRecording(
        {...r, team: r.data.team, updatedAt: time, deleted: false, dirty: true},
        false,
      );
    }
    localStorage.removeItem(LEGACY_PLAYERS_KEY);
    localStorage.removeItem(LEGACY_RECORDINGS_KEY);
    this.changed.next();
  }
}

/** A clip shows a moment this close outside its pictures, too (s). */
const CLIP_SLACK = 0.2;

function clipInfo({times, frames, ...info}: SceneClip): SceneClipInfo {
  return {
    ...info,
    start: times[0] ?? info.time,
    end: times[times.length - 1] ?? info.time,
    bytes: frames.reduce((sum, frame) => sum + frame.size, 0),
  };
}

/**
 * The tombstone of an item: it only carries the deletion to the other devices and keeps nothing
 * of what the item said about a player – no name, title, text, counts or lineup.
 */
function erased<T extends StoredItem>(item: T): T {
  if ('position' in item) {
    return {...item, deleted: true, name: ''};
  }
  if ('kind' in item) {
    return {...item, deleted: true, area: '', text: ''};
  }
  if ('format' in item) {
    return {
      ...item,
      deleted: true,
      title: '',
      homeAttackId: null,
      homeDefenseId: null,
      awayAttackId: null,
      awayDefenseId: null,
      // Never read again: tombstones are left out of every list and travel without details.
      data: {} as GameData,
    };
  }
  return {...item, deleted: true, title: '', playerId: null, data: {} as ScoutingData};
}

function now(): string {
  return new Date().toISOString();
}

function readSelected(): string | null {
  return readJson<string>(SELECTED_KEY);
}

function readJson<T>(key: string): T | null {
  try {
    const raw = localStorage.getItem(key);
    return raw ? (JSON.parse(raw) as T) : null;
  }
  catch {
    return null;
  }
}
