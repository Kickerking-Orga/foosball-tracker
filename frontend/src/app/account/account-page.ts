import {HttpErrorResponse} from '@angular/common/http';
import {Component, computed, inject, signal} from '@angular/core';
import {FormControl, FormGroup, ReactiveFormsModule, Validators} from '@angular/forms';
import { MediaArchive } from '../core/media-archive';
import {AuthStore, errorMessage, isUnreachable} from '../core/auth';
import {formatNumber} from '../core/format';
import {ScoutingStore} from '../core/scouting-store';
import {SyncService} from '../core/sync';
import {TeamService} from '../core/teams';
import {TableReader} from '../live/table-reader';

const STATE_LABELS = {
  local: 'Lokal · Daten bleiben auf diesem Gerät.',
  idle: 'Synchronisiert.',
  syncing: 'Synchronisiere …',
  offline: 'Server nicht erreichbar – Änderungen werden später übertragen.',
  error: 'Synchronisation fehlgeschlagen.',
};

/** Optional account for syncing, and the local data of this device. */
@Component({
             selector: 'app-account-page',
             imports: [ReactiveFormsModule],
             templateUrl: './account-page.html',
           })
export class AccountPage {
  protected readonly archive = inject(MediaArchive);
  protected readonly auth = inject(AuthStore);
  protected readonly sync = inject(SyncService);
  protected readonly scouting = inject(ScoutingStore);
  protected readonly teams = inject(TeamService);
  private readonly reader = inject(TableReader);
  protected readonly teamName = signal('');
  protected readonly joinCode = signal('');
  /** Local changes not yet on the server. */
  protected readonly pendingCount = computed(() => this.scouting.pendingCount());
  protected readonly clipCount = computed(() => this.scouting.clips().length);
  protected readonly clipMegabytes = computed(() =>
                                                formatNumber(this.scouting.clips().reduce((sum, clip) => sum + clip.bytes, 0) / 1e6, 1),
  );

  protected readonly mode = signal<'login' | 'register'>('login');
  protected readonly busy = signal(false);
  protected readonly error = signal<string | null>(null);
  protected readonly message = signal<string | null>(null);
  protected readonly stateLabel = computed(() => STATE_LABELS[this.sync.state()]);
  protected readonly lastSynced = computed(
    () => this.sync.lastSyncedAt()?.toLocaleTimeString('de-DE') ?? null,
  );

  protected readonly form = new FormGroup({
    email: new FormControl('', {
      nonNullable: true,
      validators: [Validators.required, Validators.email],
    }),
    displayName: new FormControl({value: '', disabled: true}, {
      nonNullable: true,
      validators: [Validators.required, Validators.pattern(/\S/), Validators.maxLength(60)],
    }),
    invite: new FormControl('', {nonNullable:true}),
    password: new FormControl('', {nonNullable: true, validators: Validators.required}),
  });

  protected toggleMode(): void {
    this.mode.update((m) => (m === 'login' ? 'register' : 'login'));
    const name = this.form.controls.displayName;
    if (this.mode() === 'register') {
      name.enable();
    } else {
      name.disable();
    }
    this.error.set(null);
    this.form.markAsUntouched();
  }

  protected async submit(element: HTMLFormElement): Promise<void> {
    if (this.busy()) return;
    this.error.set(null);
    if (this.form.invalid) {
      this.form.markAllAsTouched();
      element.querySelector<HTMLInputElement>('input.ng-invalid')?.focus();
      return;
    }
    const {email, password, displayName} = this.form.getRawValue();
    await this.run(async () => {
      if (this.mode() === 'login') {
        await this.auth.login(email, password);
      }
      else {
        await this.auth.register(email, password, displayName.trim(), this.form.controls.invite.value);
        this.toggleMode();
      }
      this.form.reset();
    });
  }

  protected async syncNow(): Promise<void> {
    await this.sync.sync();
  }

  protected value(event: Event): string {
    return (event.target as HTMLInputElement).value;
  }

  protected async createTeam(): Promise<void> {
    await this.run(async () => {
      await this.teams.create(this.teamName().trim());
      this.teamName.set('');
      this.message.set('Team gegründet. Gib den Beitrittscode an die anderen weiter.');
    });
  }

  protected async joinTeam(): Promise<void> {
    await this.run(async () => {
      await this.teams.join(this.joinCode().trim());
      this.joinCode.set('');
      this.message.set('Beigetreten – die Daten des Teams werden geholt.');
    });
  }

  protected async newCode(teamId: string): Promise<void> {
    await this.run(() => this.teams.newCode(teamId));
  }

  protected async leave(teamId: string, name: string, userId: number): Promise<void> {
    if (!confirm(`Team „${name}“ verlassen? Seine Daten verschwinden von diesem Gerät.`)) {
      return;
    }
    await this.run(() => this.teams.remove(teamId, userId));
  }

  protected async removeMember(teamId: string, userId: number, name: string): Promise<void> {
    if (!confirm(`${name} aus dem Team entfernen?`)) {
      return;
    }
    await this.run(() => this.teams.remove(teamId, userId));
  }

  protected setActive(event: Event): void {
    this.scouting.setActiveTeam((event.target as HTMLSelectElement).value || null);
  }

  protected async shareAll(): Promise<void> {
    const teamId = this.scouting.activeTeamId();
    if (!teamId) {
      return;
    }
    await this.run(async () => {
      const count = await this.scouting.shareAll(teamId);
      this.message.set(`${count} Einträge mit dem Team geteilt.`);
    });
  }

  /** Logging out keeps the local data; it stays bound to this account (see SyncService). */
  protected logout(): void {
    this.error.set(null);
    this.message.set(null);
    this.auth.logout();
  }

  protected async logoutEverywhere(): Promise<void> {
    if (
      !confirm(
        'Auf allen Geräten abmelden? Jedes Gerät mit diesem Konto – auch dieses – muss sich neu ' +
        'anmelden. Die Daten bleiben erhalten; nicht übertragene Änderungen gehen beim nächsten ' +
        'Anmelden mit.',
      )
    ) {
      return;
    }
    await this.run(() => this.auth.logoutEverywhere());
  }

  /** The games stay; their scenes can then only be seen from the video. */
  protected async deleteClips(): Promise<void> {
    if (!confirm('Alle Szenen-Clips auf diesem Gerät löschen? Die Spiele bleiben.')) {
      return;
    }
    await this.run(async () => {
      await this.scouting.deleteAllClips();
      this.message.set('Szenen-Clips gelöscht.');
    });
  }

  protected async clearLocalData(): Promise<void> {
    const pending = this.pendingCount();
    const warning =
      pending > 0
      ? `${pending} Änderung(en) sind noch nicht synchronisiert und gehen verloren. `
      : '';
    if (!window.confirm(`${warning}Alle Spieler, Spiele, Trainingsserien mit Videos, Analysen und den API-Key auf diesem Gerät löschen?`)) {
      return;
    }
    await this.run(async () => {
      this.archive.disable();
      this.reader.save({...this.reader.settings(), key: '', automatic: false});
      await this.scouting.clear();
      this.message.set('Lokale Daten gelöscht.');
      // With an account connected, everything is pulled fresh from the server.
      await this.sync.sync();
    });
  }

  private async run(action: () => Promise<void>): Promise<void> {
    this.busy.set(true);
    this.error.set(null);
    this.message.set(null);
    try {
      await action();
    }
    catch (e) {
      this.error.set(
        e instanceof HttpErrorResponse && isUnreachable(e)
          ? 'Server nicht erreichbar. Prüfe deine Verbindung oder arbeite lokal weiter.'
          : errorMessage(e),
      );
    }
    finally {
      this.busy.set(false);
    }
  }
}
