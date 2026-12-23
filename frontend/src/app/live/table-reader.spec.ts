import { HttpClient } from '@angular/common/http';
import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { of } from 'rxjs';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { AuthStore } from '../core/auth';
import { saveReaderSettings } from './live-storage';
import { TableReader } from './table-reader';

const user = signal<object | null>(null);
beforeEach(() => {
  vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new TypeError()));
  user.set(null);
  TestBed.configureTestingModule({
    providers: [
      { provide: AuthStore, useValue: { user, token: () => 'sitzung' } },
      { provide: HttpClient, useValue: { get: () => of(true) } },
    ],
  });
});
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

it('needs no key of its own while signed in', () => {
  const reader = TestBed.inject(TableReader);
  TestBed.tick();
  expect(reader.ready()).toBe(false);
  user.set({ id: 1 });
  TestBed.tick();
  expect(reader.ready()).toBe(true);
  user.set(null);
  TestBed.tick();
  expect(reader.ready()).toBe(false);
});
