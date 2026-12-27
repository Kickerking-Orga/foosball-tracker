import {afterEach, expect, it, vi} from 'vitest';
import {
  allowed,
  helperNets,
  helpersInstalled,
  installNet,
  netInstalled,
  removeNet,
  tableNet,
} from './net-runtime';

/** The part of the browser storage that is used here. */
function storage() {
  const stores = new Map<string, Map<string, Response>>();
  vi.stubGlobal('caches', {
    has: async (name: string) => stores.has(name),
    delete: async (name: string) => stores.delete(name),
    open: async (name: string) => {
      const store = stores.get(name) ?? new Map<string, Response>();
      stores.set(name, store);
      return {
        put: async (url: string, response: Response) => void store.set(url, response),
        keys: async () => [...store.keys()].map((url) => ({url: new URL(url, location.href).href})),
        delete: async ({url}: {url: string}) =>
          [...store.keys()].some(
            (key) => new URL(key, location.href).href === url && store.delete(key),
          ),
        match: async (url: string, {ignoreSearch = false} = {}) => {
          const path = (key: string) => (ignoreSearch ? key.split('?')[0] : key);
          return [...store].find(([key]) => path(key) === path(url))?.[1].clone();
        },
      };
    },
  });
  return stores;
}

const answer = (type: string) => new Response('file', {headers: {'content-type': type}});

afterEach(() => vi.unstubAllGlobals());

it('loads nothing until the user agrees, then keeps all files', async () => {
  const stores = storage();
  const load = vi.fn(async () => answer('application/octet-stream'));
  vi.stubGlobal('fetch', load);
  expect(tableNet()).toBeNull();
  helperNets({mode: 'auto', off: []}, 0);
  expect(await netInstalled()).toBe(false);
  expect(load).not.toHaveBeenCalled();

  const progress = vi.fn();
  await installNet(progress);
  expect(await netInstalled()).toBe(true);
  expect(await helpersInstalled()).toBe(true);
  expect(load).toHaveBeenCalledTimes(5);
  expect(progress).toHaveBeenCalled();
  expect([...stores.values()].map((store) => store.size)).toEqual([5]);

  await removeNet();
  expect(await netInstalled()).toBe(false);
});

it('keeps nothing of an incomplete download', async () => {
  storage();
  // An unknown address is answered with the start page.
  vi.stubGlobal('fetch', async (url: string) =>
    answer(url.includes('runtime') ? 'text/html' : 'application/octet-stream'),
  );
  await expect(installNet()).rejects.toThrow('runtime');
  expect(await netInstalled()).toBe(false);
});

it('fetches only the small networks for whoever has the table network, and only on request', async () => {
  const stores = storage();
  const old = new Map(
    [
      '/models/tischmodell.onnx?v=2',
      '/ort/runtime.bin?v=1.31.1',
      '/models/tischmodell.onnx?v=1',
    ].map((url) => [url, answer('application/octet-stream')]),
  );
  stores.set('tischmodell', old);
  const load = vi.fn(async (url: string) => answer(url && 'application/octet-stream'));
  vi.stubGlobal('fetch', load);
  expect(await netInstalled()).toBe(true);
  expect(await helpersInstalled()).toBe(false);
  helperNets({mode: 'all', off: []}, 0);
  await new Promise((resolve) => setTimeout(resolve));
  expect(load).not.toHaveBeenCalled();

  await installNet();
  expect(load.mock.calls.map(([url]) => url)).toEqual([
    '/models/verdeckt.onnx?v=1',
    '/models/ball.onnx?v=2',
    '/models/griff.onnx?v=1',
  ]);
  expect(await helpersInstalled()).toBe(true);
  expect([...old.keys()]).not.toContain('/models/tischmodell.onnx?v=1');
});

it('replaces an older small network without asking again', async () => {
  const stores = storage();
  const file = () => answer('application/octet-stream');
  const load = vi.fn(async (_: string) => file());
  vi.stubGlobal('fetch', load);
  vi.spyOn(console, 'warn').mockImplementation(() => undefined);
  await installNet();
  const store = stores.get('tischmodell')!;
  store.delete('/models/ball.onnx?v=2');
  store.set('/models/ball.onnx?v=1', file());
  load.mockClear();
  expect(await helpersInstalled()).toBe(true);
  // The table network loads first and must not take the old file for rubbish.
  tableNet();
  await new Promise((resolve) => setTimeout(resolve, 20));
  expect([...store.keys()]).toContain('/models/ball.onnx?v=1');
  helperNets({mode: 'auto', off: []}, 0);
  await vi.waitFor(() => expect(store.has('/models/ball.onnx?v=2')).toBe(true));
  expect(load.mock.calls).toEqual([['/models/ball.onnx?v=2']]);
  await vi.waitFor(() => expect(store.has('/models/ball.onnx?v=1')).toBe(false));
});

it('leaves out what is switched off, and the costly networks on a slow device', () => {
  const auto = {mode: 'auto', off: []} as const;
  expect(allowed('ball', auto, 15)).toBe(true);
  expect(allowed('ball', auto, 60)).toBe(false);
  expect(allowed('hidden', auto, 60)).toBe(true);
  expect(allowed('ball', {...auto, mode: 'all'}, 60)).toBe(true);
  expect(allowed('hidden', {...auto, mode: 'off'}, 0)).toBe(false);
  expect(allowed('hidden', {mode: 'all', off: ['hidden']}, 0)).toBe(false);
});
