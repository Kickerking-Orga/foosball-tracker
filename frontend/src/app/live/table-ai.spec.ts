import {TestBed} from '@angular/core/testing';
import {afterEach, expect, it, vi} from 'vitest';
import {TableAi, TableAiDialog} from './table-ai';

afterEach(() => {
  vi.unstubAllGlobals();
  localStorage.clear();
});

it('asks first, downloads on request and then goes on with the recognition', async () => {
  let kept = false;
  vi.stubGlobal('caches', {
    has: async () => kept,
    delete: async () => (kept = false),
    open: async () => ({
      put: async () => void (kept = true),
      keys: async () => [{url: 'a'}, {url: 'b'}],
      match: async () => (kept ? new Response('file') : undefined),
      delete: async () => true,
    }),
  });
  const load = vi.fn().mockRejectedValue(new Error('offline'));
  vi.stubGlobal('fetch', load);
  const fixture = TestBed.createComponent(TableAiDialog);
  const completed = vi.fn();
  fixture.componentInstance.completed.subscribe(completed);
  fixture.detectChanges();
  const dialog: HTMLDialogElement = fixture.nativeElement.querySelector('dialog');
  dialog.showModal = () => dialog.setAttribute('open', '');
  dialog.close = () => dialog.removeAttribute('open');
  const press = async (name: string) => {
    [...dialog.querySelectorAll('button')].find((b) => b.textContent!.includes(name))!.click();
    await new Promise((resolve) => setTimeout(resolve));
    await fixture.whenStable();
    fixture.detectChanges();
  };

  fixture.componentInstance.open();
  expect(load).not.toHaveBeenCalled();
  await press('Nicht jetzt');
  expect(dialog.open).toBe(false);
  expect(load).not.toHaveBeenCalled();

  fixture.componentInstance.open();
  await press('Herunterladen');
  expect(dialog.textContent).toContain('hat nicht geklappt');
  expect(completed).not.toHaveBeenCalled();

  load.mockImplementation(async () => new Response('file'));
  await press('Herunterladen');
  expect(kept).toBe(true);
  expect(dialog.open).toBe(false);
  expect(completed).toHaveBeenCalledTimes(1);

  fixture.componentInstance.open();
  await press('entfernen');
  expect(kept).toBe(false);
  expect(dialog.textContent).toContain('Tisch-KI herunterladen?');
});

it('asks a device with the table network once about the small ones', async () => {
  const files = new Map([
    ['/models/tischmodell.onnx?v=2', 'file'],
    ['/ort/runtime.bin?v=1.31.1', 'file'],
  ]);
  vi.stubGlobal('caches', {
    has: async () => true,
    open: async () => ({
      keys: async () => [...files.keys()],
      match: async (url: string) => files.get(url),
    }),
  });
  const load = vi.fn();
  vi.stubGlobal('fetch', load);
  const settled = () => new Promise((resolve) => setTimeout(resolve));
  const ai = TestBed.inject(TableAi);
  await settled();
  expect([ai.installed(), ai.complete(), ai.ask()]).toEqual([true, false, true]);
  ai.answered();
  expect(ai.ask()).toBe(false);

  TestBed.resetTestingModule();
  const later = TestBed.inject(TableAi);
  await settled();
  expect([later.installed(), later.ask()]).toEqual([true, false]);
  expect(load).not.toHaveBeenCalled();
});
