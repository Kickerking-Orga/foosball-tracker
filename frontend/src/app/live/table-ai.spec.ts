import {TestBed} from '@angular/core/testing';
import {afterEach, expect, it, vi} from 'vitest';
import {TableAiDialog} from './table-ai';

afterEach(() => vi.unstubAllGlobals());

it('asks first, downloads on request and then goes on with the recognition', async () => {
  let kept = false;
  vi.stubGlobal('caches', {
    has: async () => kept,
    delete: async () => (kept = false),
    open: async () => ({put: async () => void (kept = true), keys: async () => ['a', 'b']}),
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
