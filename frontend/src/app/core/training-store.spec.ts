import 'fake-indexeddb/auto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { TrainingSession } from '../training/training';
import { ScoutingStore } from './scouting-store';

function session(overrides: Partial<TrainingSession> = {}): TrainingSession {
  return {
    id: 'series',
    date: '2026-12-01T10:00:00.000Z',
    playerId: null,
    partnerId: null,
    drill: '5-3',
    team: 'home',
    count: 10,
    table: 'Leonhart',
    defence: 'fixed',
    target: 'near',
    source: 'camera',
    attempts: [{ time: 1, result: 'received' }],
    start: 0,
    duration: 30,
    scanned: false,
    hasVideo: false,
    comment: 'Eigene Notiz',
    ...overrides,
  };
}

const video = () => new File(['recording'], 'training.webm', { type: 'video/webm' });

async function load(): Promise<ScoutingStore> {
  const store = new ScoutingStore();
  await store.ready;
  return store;
}

describe('local training storage', () => {
  beforeEach(() => {
    vi.stubGlobal('indexedDB', new IDBFactory());
    localStorage.clear();
  });
  afterEach(() => vi.unstubAllGlobals());

  it('keeps corrections and the original video across reloads, sorted by training date', async () => {
    const store = await load();
    const first = session({ hasVideo: true });
    await store.saveTraining(first, video());
    const newer = session({ id: 'second', date: '2026-12-02T10:00:00.000Z' });
    await store.saveTraining(newer);
    const edited = { ...first, comment: 'Geändert' };
    await store.saveTraining(edited);
    const reloaded = await load();
    expect(reloaded.trainingSessions()).toEqual([newer, edited]);
    expect(await reloaded.trainingVideo(first.id)).toBeDefined();
    await reloaded.saveTraining({ ...edited, hasVideo: false });
    expect(await store.trainingVideo(first.id)).toBeUndefined();
    await reloaded.deleteTraining(newer.id);
    expect((await load()).trainingSessions()).toEqual([{ ...edited, hasVideo: false }]);
  });

  it('does not store a reference to a missing video', async () => {
    const store = await load();
    await expect(store.saveTraining(session({ hasVideo: true }))).rejects.toThrow();
    expect((await load()).trainingSessions()).toEqual([]);
  });

  it('stays out of statistics and sync, and exports both roles without disclosing the other ID', async () => {
    const store = await load();
    const a = await store.addPlayer('A', 'defense');
    const b = await store.addPlayer('B', 'attack');
    const pending = store.pendingCount();
    const change = vi.fn();
    store.changed.subscribe(change);
    const duo = session({ drill: '2-5', playerId: a.id, partnerId: b.id });
    await store.saveTraining(duo);
    await store.saveTraining(session({ id: 'other' }));
    expect(store.pendingCount()).toBe(pending);
    expect(change).not.toHaveBeenCalled();
    expect(store.profile(a.id)).toBeNull();
    expect(store.gamesOf(b.id)).toEqual([]);
    const main = store.exportPlayer(a.id)!.trainingSessions;
    const partner = store.exportPlayer(b.id)!.trainingSessions;
    expect(main).toMatchObject([{ role: 'player', comment: duo.comment }]);
    expect(partner).toMatchObject([{ role: 'partner', attempts: duo.attempts }]);
    expect(partner[0]).not.toHaveProperty('comment');
    expect(JSON.stringify(main)).not.toContain(b.id);
    expect(JSON.stringify(partner)).not.toContain(a.id);
  });

  it.each(['local', 'sync', 'team'])(
    'prunes sessions and recordings after a %s removal',
    async (origin) => {
      const store = await load();
      if (origin === 'team') store.setActiveTeam('team');
      const p = await store.addPlayer('A', 'attack');
      const stale = await load();
      const other = session({ id: 'other' });
      const shared = session({ drill: '2-3', partnerId: p.id, hasVideo: true });
      await store.saveTraining(other);
      await store.saveTraining(shared, video());
      await store.saveTraining(session({ id: 'personal', playerId: p.id }));
      if (origin === 'local') await store.deletePlayer(p.id);
      if (origin === 'sync') {
        await store.mergeRemotePlayers([
          { ...p, deleted: true, updatedAt: '2099-01-01T00:00:00.000Z' },
        ]);
      }
      if (origin === 'team') await store.forgetTeamsExcept([]);
      expect(store.trainingSessions()).toEqual([other]);
      await expect(stale.saveTraining(shared, video())).rejects.toThrow();
      expect((await load()).trainingSessions()).toEqual([other]);
      expect(await stale.trainingVideo(shared.id)).toBeUndefined();
    },
  );

  it('erases recordings on explicit deletion and clearing local data', async () => {
    const store = await load();
    const s = session({ hasVideo: true });
    await store.saveTraining(s, video());
    await store.deleteTraining(s.id);
    expect(await store.trainingVideo(s.id)).toBeUndefined();
    await store.saveTraining(s, video());
    await store.clear();
    const reloaded = await load();
    expect(reloaded.trainingSessions()).toEqual([]);
    expect(await reloaded.trainingVideo(s.id)).toBeUndefined();
  });
});
