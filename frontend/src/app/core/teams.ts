import {HttpClient} from '@angular/common/http';
import {inject, Injectable, signal} from '@angular/core';
import {firstValueFrom} from 'rxjs';
import {AuthStore} from './auth';
import type {TeamInfo} from './models';
import {ScoutingStore} from './scouting-store';
import {SyncService} from './sync';

/**
 * Teams that share one player database. Membership lives on the server only; which team new
 * data goes to is a setting of the device (ScoutingStore.activeTeamId).
 */
@Injectable({providedIn: 'root'})
export class TeamService {
  private readonly http = inject(HttpClient);
  private readonly auth = inject(AuthStore);
  private readonly store = inject(ScoutingStore);
  private readonly sync = inject(SyncService);

  readonly teams = signal<TeamInfo[]>([]);

  /** Loads the account's teams and forgets the local data of teams it left. */
  async load(): Promise<void> {
    if (!this.auth.user()) {
      this.teams.set([]);
      return;
    }
    const teams = await firstValueFrom(this.http.get<TeamInfo[]>('/api/teams'));
    this.teams.set(teams);
    await this.store.forgetTeamsExcept(teams.map((t) => t.id));
  }

  async create(name: string): Promise<void> {
    const team = await firstValueFrom(this.http.post<TeamInfo>('/api/teams', {name}));
    await this.load();
    this.store.setActiveTeam(team.id);
  }

  /** Joins with the code the owner passed on and fetches the team's data. */
  async join(code: string): Promise<void> {
    const team = await firstValueFrom(this.http.post<TeamInfo>('/api/teams/join', {code}));
    await this.load();
    this.store.setActiveTeam(team.id);
    await this.sync.resync();
  }

  async newCode(teamId: string): Promise<void> {
    await firstValueFrom(this.http.post<TeamInfo>(`/api/teams/${teamId}/code`, {}));
    await this.load();
  }

  /** Leaves a team, or – as its owner – removes a member. */
  async remove(teamId: string, userId: number): Promise<void> {
    await firstValueFrom(this.http.delete(`/api/teams/${teamId}/members/${userId}`));
    await this.load();
  }
}
