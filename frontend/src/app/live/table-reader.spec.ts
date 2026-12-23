import { TestBed } from '@angular/core/testing';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { saveReaderSettings } from './live-storage';
import { TableReader } from './table-reader';

beforeEach(() => vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new TypeError())));
afterEach(() => {
  vi.unstubAllGlobals();
  localStorage.clear();
});

const settings = () => TestBed.inject(TableReader).settings();

it('starts with Mistral 5 Nano', () => {
  expect(settings()).toEqual({ key: '', model: 'mistral-5-nano', automatic: false });
});

it('keeps the key but replaces a saved model that is no longer offered', () => {
  saveReaderSettings({ key: 'geheim', model: 'zai-glm-5-4', automatic: true });
  expect(settings()).toEqual({ key: 'geheim', model: 'mistral-5-nano', automatic: true });
});

it('keeps an offered model', () => {
  saveReaderSettings({ key: 'geheim', model: 'mistral-5-flash', automatic: false });
  expect(settings().model).toBe('mistral-5-flash');
});
