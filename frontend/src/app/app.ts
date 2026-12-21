import { Component, computed, effect, inject, untracked } from '@angular/core';
import { RouterLink, RouterLinkActive, RouterOutlet } from '@angular/router';
import { MediaArchive } from './core/media-archive';
import { AuthStore } from './core/auth';
import { SceneService } from './core/scene-service';
import { ScoutingStore } from './core/scouting-store';
import { SyncService } from './core/sync';
import { TeamService } from './core/teams';
import { ThemeService } from './core/theme';
import { SceneClipDialog } from './games/scene-clip-dialog';
import { Icon, type IconName } from './shared/icon';

const NAV: { path: string; label: string; icon: IconName; exact: boolean }[] = [
  { path: '/', label: 'Live', icon: 'live', exact: true },
  { path: '/training', label: 'Training', icon: 'target', exact: false },
  { path: '/games', label: 'Spiele', icon: 'games', exact: false },
  { path: '/players', label: 'Spieler', icon: 'users', exact: false },
  { path: '/account', label: 'Konto', icon: 'account', exact: false },
];

@Component({
  selector: 'app-root',
  imports: [RouterOutlet, RouterLink, RouterLinkActive, Icon, SceneClipDialog],
  templateUrl: './app.html',
})
export class App {
  protected readonly archive = inject(MediaArchive);
  protected readonly sync = inject(SyncService);
  protected readonly theme = inject(ThemeService);
  protected readonly scenes = inject(SceneService);
  private readonly scouting = inject(ScoutingStore);
  private readonly teams = inject(TeamService);
  private readonly auth = inject(AuthStore);
  protected readonly nav = NAV;

  constructor() {
    // Teams left on another device: their data must disappear here too.
    effect(() => {
      if (this.auth.user()) {
        untracked(() => void this.teams.load().catch(() => undefined));
      }
    });
  }

  protected readonly syncLabel = computed(() => {
    switch (this.sync.state()) {
      case 'local':
        return 'Lokal';
      case 'idle':
        return this.archive.busy() ? 'Upload …' : this.archive.enabled() && this.archive.failed() ? 'Medien offen' : 'Synchron';
      case 'syncing':
        return 'Sync …';
      case 'offline':
        return `Offline (${this.scouting.pendingCount()})`;
      case 'error':
        return 'Sync-Fehler';
    }
  });
}
