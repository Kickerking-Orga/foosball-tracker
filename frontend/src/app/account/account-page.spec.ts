import {TestBed} from '@angular/core/testing';
import {describe, expect, it, vi} from 'vitest';
import {MediaArchive} from '../core/media-archive';
import {AuthStore} from '../core/auth';
import {ScoutingStore} from '../core/scouting-store';
import {SyncService} from '../core/sync';
import {TeamService} from '../core/teams';
import {AccountPage} from './account-page';

function render() {
  const auth = {user: () => null, login: vi.fn(), register: vi.fn()};
  TestBed.configureTestingModule({
    providers: [
      {provide: MediaArchive, useValue: {enabled:()=>false}},
      {provide: AuthStore, useValue: auth},
      {provide: SyncService, useValue: {state: () => 'local'}},
      {provide: ScoutingStore, useValue: {players: () => [], games: () => [], clips: () => [], trainingSessions: () => []}},
      {provide: TeamService, useValue: {}},
    ],
  });
  const fixture = TestBed.createComponent(AccountPage);
  fixture.detectChanges();
  const root: HTMLElement = fixture.nativeElement;
  const toggle = root.querySelector<HTMLButtonElement>('button.link')!;
  const submit = root.querySelector<HTMLButtonElement>('button[type=submit]')!;
  const input = (field: string, value: string) => {
    const element = root.querySelector<HTMLInputElement>(`[formControlName="${field}"]`)!;
    element.value = value;
    element.dispatchEvent(new Event('input'));
    fixture.detectChanges();
  };
  return {fixture, root, auth, toggle, submit, input};
}

describe('account form recovery', () => {
  it('focuses the first invalid field and links to the inline explanation', () => {
    const {fixture, root, auth, submit} = render();
    submit.click();
    fixture.detectChanges();
    const email = root.querySelector('[type=email]')!;
    expect(document.activeElement).toBe(email);
    expect(email.getAttribute('aria-invalid')).toBe('true');
    const hint = root.querySelector('#' + email.getAttribute('aria-describedby'));
    expect(hint?.textContent).toContain('E-Mail-Adresse');
    expect(auth.login).not.toHaveBeenCalled();
  });

  it('requires a name and a longer password for registration only', () => {
    const {fixture, root, auth, toggle, submit, input} = render();
    toggle.click();
    fixture.detectChanges();
    input('email', 'test@example.org');
    input('displayName', '   ');
    input('password', 'short');
    submit.click();
    fixture.detectChanges();
    expect(auth.register).not.toHaveBeenCalled();
    expect(root.querySelectorAll('[aria-invalid=true]')).toHaveLength(2);
    toggle.click();
    fixture.detectChanges();
    submit.click();
    expect(auth.login).toHaveBeenCalledWith('test@example.org', 'short');
  });
});
