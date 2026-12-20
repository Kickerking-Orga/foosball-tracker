import {TestBed} from '@angular/core/testing';
import {provideRouter} from '@angular/router';
import {describe, expect, it, vi} from 'vitest';
import {ScoutingStore} from '../core/scouting-store';
import {PlayersPage} from './players-page';

function render() {
  const store = {
    players: () => [
      {id: 'a', name: 'Alex', position: 'attack'},
      {id: 'b', name: 'Sam', position: 'defense'},
    ],
    games: () => [],
    recordings: () => [],
    notes: () => [],
    gamesOf: () => [],
    recordingsOf: () => [],
    notesOf: () => [],
    profile: () => null,
    addPlayer: vi.fn(),
  };
  TestBed.configureTestingModule({
    providers: [provideRouter([]), {provide: ScoutingStore, useValue: store}],
  });
  const fixture = TestBed.createComponent(PlayersPage);
  fixture.detectChanges();
  const root: HTMLElement = fixture.nativeElement;
  return {fixture, root, store};
}

describe('player list controls', () => {
  it('filters by position and restores the list and focus when cleared', () => {
    const {fixture, root} = render();
    const search = root.querySelector<HTMLInputElement>('input[type=search]')!;
    search.value = 'ABWEHR';
    search.dispatchEvent(new Event('input'));
    fixture.detectChanges();
    expect(root.querySelectorAll('.player-card')).toHaveLength(1);
    expect(root.querySelector('.player-card')?.textContent).toContain('Sam');
    root.querySelector<HTMLButtonElement>('.collection-filter button')!.click();
    fixture.detectChanges();
    expect(root.querySelectorAll('.player-card')).toHaveLength(2);
    expect(document.activeElement).toBe(search);
  });

  it('focuses the name field, lets Escape close the form and keeps unsaved input', async () => {
    const {fixture, root, store} = render();
    const open = root.querySelector<HTMLButtonElement>('button[aria-expanded]')!;
    open.click();
    await fixture.whenStable();
    const input = root.querySelector<HTMLInputElement>('form input')!;
    expect(document.activeElement).toBe(input);
    input.value = 'Mika';
    input.dispatchEvent(new Event('input'));
    input.dispatchEvent(new KeyboardEvent('keydown', {key: 'Escape', bubbles: true}));
    await fixture.whenStable();
    expect(document.activeElement).toBe(open);
    expect(open.getAttribute('aria-expanded')).toBe('false');
    expect(store.addPlayer).not.toHaveBeenCalled();
    open.click();
    await fixture.whenStable();
    expect(root.querySelector<HTMLInputElement>('form input')!.value).toBe('Mika');
  });

  it('keeps the name ready for retry after a failed save', async () => {
    const {fixture, root, store} = render();
    store.addPlayer.mockRejectedValueOnce(new Error('Storage unavailable'));
    root.querySelector<HTMLButtonElement>('button[aria-expanded]')!.click();
    await fixture.whenStable();
    const input = root.querySelector<HTMLInputElement>('form input')!;
    input.value = 'Sam';
    input.dispatchEvent(new Event('input'));
    fixture.detectChanges();
    const submit = root.querySelector<HTMLButtonElement>('button[type=submit]')!;
    submit.click();
    await fixture.whenStable();
    expect(root.querySelector('[role=alert]')?.textContent).toContain('Speichern fehlgeschlagen');
    expect(input.value).toBe('Sam');
    expect(document.activeElement).toBe(input);
    submit.click();
    await fixture.whenStable();
    expect(store.addPlayer).toHaveBeenCalledTimes(2);
    expect(root.querySelector('form')).toBeNull();
  });
});
