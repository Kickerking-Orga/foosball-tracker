import {HttpClient, HttpErrorResponse} from '@angular/common/http';
import {DestroyRef, effect, inject, Injectable, signal, untracked} from '@angular/core';
import {takeUntilDestroyed} from '@angular/core/rxjs-interop';
import {debounceTime, firstValueFrom} from 'rxjs';
import {AuthStore, errorMessage, isUnreachable} from './auth';
import type {
  Game,
  GamePayload,
  PlayerNote,
  RecordingPayload,
  ScoutedPlayer,
  ScoutingRecording,
  StoredGame,
  StoredNote,
  StoredPlayer,
  StoredRecording,
} from './models';
import {ScoutingStore} from './scouting-store';

/**
 * - local: no account, data only on this device
 * - offline: account connected but server unreachable, changes are queued
 */
export type SyncState = 'local' | 'idle' | 'syncing' | 'offline' | 'error';

const OWNER_KEY = 'syncOwner';
/** Pull a little before the last cursor so writes that committed late are not missed. */
const CURSOR_OVERLAP_MS = 5000;
const PUSH_DEBOUNCE_MS = 1500;
const CURSOR_KEYS = ['playersCursor', 'recordingsCursor', 'gamesCursor', 'notesCursor'];

/**
 * One kind of synced data. Items are pushed one by one with PUT (deletions as tombstones) and
 * pulled with GET ?since=<cursor>; the newer client edit wins.
 */
interface CollectionSpec<Stored extends { id: string; updatedAt: string }, Server, Wire> {
  path: string;
  /** Name of the list in the pull response. */
  listKey: string;
  cursorKey: string;

  dirty(): Stored[];

  toWire(item: Stored): Wire;

  fromWire(wire: Wire): Server;

  acknowledge(server: Server, pushedUpdatedAt: string): Promise<void>;

  mergeRemote(remote: Server[]): Promise<void>;

  getMeta(key: string): Promise<string | undefined>;

  setMeta(key: string, value: string): Promise<void>;
}

interface SyncCollection {
  /** @returns number of items the server refused; they stay queued */
  push(): Promise<number>;

  pull(): Promise<void>;
}

/** Pushes local changes and pulls remote ones whenever an account is connected. */
@Injectable({providedIn: 'root'})
export class SyncService {
  private readonly http = inject(HttpClient);
  private readonly auth = inject(AuthStore);
  private readonly scouting = inject(ScoutingStore);

  /** In this order: recordings, games and notes refer to players, notes also to games. */
  private readonly collections: SyncCollection[] = [
    this.collection<StoredPlayer, ScoutedPlayer, ScoutedPlayer>({
                                                                  path: '/api/players',
                                                                  listKey: 'players',
                                                                  cursorKey: CURSOR_KEYS[0]!,
                                                                  dirty: () => this.scouting.dirtyPlayers(),
                                                                  toWire: ({dirty: _, ...player}) => player,
                                                                  fromWire: (wire) => wire,
                                                                  acknowledge: (server, at) => this.scouting.acknowledgePlayer(server, at),
                                                                  mergeRemote: (remote) => this.scouting.mergeRemotePlayers(remote),
                                                                  getMeta: (key) => this.scouting.getMeta(key),
                                                                  setMeta: (key, value) => this.scouting.setMeta(key, value),
                                                                }),
    this.collection<StoredRecording, ScoutingRecording, RecordingPayload>({
                                                                            path: '/api/scouting-recordings',
                                                                            listKey: 'recordings',
                                                                            cursorKey: CURSOR_KEYS[1]!,
                                                                            dirty: () => this.scouting.dirtyRecordings(),
                                                                            // The counts travel as a JSON string; tombstones only need to carry the deletion.
                                                                            toWire: ({dirty: _, data, ...recording}) => ({
                                                                              ...recording,
                                                                              data: recording.deleted ? '{}' : JSON.stringify(data),
                                                                            }),
                                                                            fromWire: (wire) => ({...wire, data: JSON.parse(wire.data || '{}')}),
                                                                            acknowledge: (server, at) => this.scouting.acknowledgeRecording(server, at),
                                                                            mergeRemote: (remote) => this.scouting.mergeRemoteRecordings(remote),
                                                                            getMeta: (key) => this.scouting.getMeta(key),
                                                                            setMeta: (key, value) => this.scouting.setMeta(key, value),
                                                                          }),
    this.collection<StoredGame, Game, GamePayload>({
                                                     path: '/api/games',
                                                     listKey: 'games',
                                                     cursorKey: CURSOR_KEYS[2]!,
                                                     dirty: () => this.scouting.dirtyGames(),
                                                     toWire: ({dirty: _, data, ...game}) => ({
                                                       ...game,
                                                       data: game.deleted ? '{}' : JSON.stringify(data),
                                                     }),
                                                     fromWire: (wire) => ({...wire, data: JSON.parse(wire.data || '{}')}),
                                                     acknowledge: (server, at) => this.scouting.acknowledgeGame(server, at),
                                                     mergeRemote: (remote) => this.scouting.mergeRemoteGames(remote),
                                                     getMeta: (key) => this.scouting.getMeta(key),
                                                     setMeta: (key, value) => this.scouting.setMeta(key, value),
                                                   }),
    this.collection<StoredNote, PlayerNote, PlayerNote>({
                                                          path: '/api/player-notes',
                                                          listKey: 'notes',
                                                          cursorKey: CURSOR_KEYS[3]!,
                                                          dirty: () => this.scouting.dirtyNotes(),
                                                          toWire: ({dirty: _, ...note}) => note,
                                                          fromWire: (wire) => wire,
                                                          acknowledge: (server, at) => this.scouting.acknowledgeNote(server, at),
                                                          mergeRemote: (remote) => this.scouting.mergeRemoteNotes(remote),
                                                          getMeta: (key) => this.scouting.getMeta(key),
                                                          setMeta: (key, value) => this.scouting.setMeta(key, value),
                                                        }),
  ];

  readonly state = signal<SyncState>('local');
  readonly lastSyncedAt = signal<Date | null>(null);
  readonly error = signal<string | null>(null);

  private running: Promise<void> | null = null;
  private rerun = false;

  constructor() {
    this.scouting.changed
      .pipe(debounceTime(PUSH_DEBOUNCE_MS), takeUntilDestroyed())
      .subscribe(() => void this.sync());

    const onOnline = () => void this.sync();
    window.addEventListener('online', onOnline);
    inject(DestroyRef).onDestroy(() => window.removeEventListener('online', onOnline));

    // Sync right after login and on app start with a stored account.
    effect(() => {
      const user = this.auth.user();
      untracked(() => (user ? void this.sync() : this.state.set('local')));
    });
  }

  /**
   * Pulls everything again, e.g. after joining a team: its data is older than the cursors and
   * would otherwise never come.
   */
  async resync(): Promise<void> {
    for (const key of CURSOR_KEYS) {
      await this.scouting.setMeta(key, '');
    }
    await this.sync();
  }

  sync(): Promise<void> {
    if (!this.auth.user()) {
      this.state.set('local');
      return Promise.resolve();
    }
    if (this.running) {
      this.rerun = true;
      return this.running;
    }
    this.running = this.run().finally(() => {
      this.running = null;
      if (this.rerun) {
        this.rerun = false;
        void this.sync();
      }
    });
    return this.running;
  }

  private async run(): Promise<void> {
    this.state.set('syncing');
    this.error.set(null);
    try {
      await this.scouting.ready;
      if (!(await this.claimLocalData())) {
        this.state.set('error');
        this.error.set(
          'Die Daten auf diesem Gerät gehören zu einem anderen Konto. Lokale Daten löschen, um zu synchronisieren.',
        );
        return;
      }
      let rejected = 0;
      for (const collection of this.collections) {
        rejected += await collection.push();
      }
      for (const collection of this.collections) {
        await collection.pull();
      }
      this.lastSyncedAt.set(new Date());
      if (rejected > 0) {
        this.state.set('error');
        this.error.set(`${rejected} Änderung(en) wurden vom Server abgelehnt.`);
      }
      else {
        this.state.set('idle');
      }
    }
    catch (error) {
      if (!this.auth.user()) {
        this.state.set('local');
      }
      else if (error instanceof HttpErrorResponse && isUnreachable(error)) {
        this.state.set('offline');
      }
      else {
        this.state.set('error');
        this.error.set(errorMessage(error));
      }
    }
  }

  /**
   * The first synced account owns the data on this device. Another account must not
   * receive it, so syncing stops until the local data is cleared.
   */
  private async claimLocalData(): Promise<boolean> {
    const userId = String(this.auth.user()!.id);
    const owner = await this.scouting.getMeta(OWNER_KEY);
    if (owner && owner !== userId) {
      return false;
    }
    if (!owner) {
      await this.scouting.setMeta(OWNER_KEY, userId);
    }
    return true;
  }

  private collection<Stored extends { id: string; updatedAt: string }, Server, Wire>(
    spec: CollectionSpec<Stored, Server, Wire>,
  ): SyncCollection {
    return {
      push: async () => {
        let rejected = 0;
        for (const item of spec.dirty()) {
          try {
            const saved = await firstValueFrom(
              this.http.put<Wire>(`${spec.path}/${item.id}`, spec.toWire(item)),
            );
            await spec.acknowledge(spec.fromWire(saved), item.updatedAt);
          }
          catch (error) {
            const refused =
              error instanceof HttpErrorResponse &&
              (error.status === 400 || error.status === 403 || error.status === 409);
            if (!refused) {
              throw error;
            }
            rejected++;
          }
        }
        return rejected;
      },
      pull: async () => {
        const cursor = await spec.getMeta(spec.cursorKey);
        const since = cursor
                      ? new Date(Date.parse(cursor) - CURSOR_OVERLAP_MS).toISOString()
                      : undefined;
        const response = await firstValueFrom(
          this.http.get<Record<string, unknown>>(spec.path, {params: since ? {since} : {}}),
        );
        const list = (response[spec.listKey] ?? []) as Wire[];
        await spec.mergeRemote(list.map((wire) => spec.fromWire(wire)));
        await spec.setMeta(spec.cursorKey, response['serverTime'] as string);
      },
    };
  }
}
