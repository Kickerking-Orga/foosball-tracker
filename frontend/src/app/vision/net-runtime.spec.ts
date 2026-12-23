import {afterEach, expect, it, vi} from 'vitest';
import {installNet, netInstalled, removeNet, tableNet} from './net-runtime';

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
        keys: async () => [...store.keys()],
        match: async (url: string) => store.get(url)?.clone(),
      };
    },
  });
  return stores;
}

const answer = (type: string) => new Response('file', {headers: {'content-type': type}});

afterEach(() => vi.unstubAllGlobals());

it('loads nothing until the user agrees, then keeps both files', async () => {
  const stores = storage();
  const load = vi.fn(async () => answer('application/octet-stream'));
  vi.stubGlobal('fetch', load);
  expect(tableNet()).toBeNull();
  expect(await netInstalled()).toBe(false);
  expect(load).not.toHaveBeenCalled();

  const progress = vi.fn();
  await installNet(progress);
  expect(await netInstalled()).toBe(true);
  expect(load).toHaveBeenCalledTimes(2);
  expect(progress).toHaveBeenCalled();
  expect([...stores.values()].map((store) => store.size)).toEqual([2]);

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
