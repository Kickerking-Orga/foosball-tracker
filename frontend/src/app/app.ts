import {Component, computed, effect, inject, untracked} from '@angular/core';
import {RouterLink, RouterLinkActive, RouterOutlet} from '@angular/router';
import {AuthStore} from './core/auth';
import {SceneService} from './core/scene-service';
import {ScoutingStore} from './core/scouting-store';
import {SyncService} from './core/sync';
import {TeamService} from './core/teams';
import {ThemeService} from './core/theme';
import {SceneClipDialog} from './games/scene-clip-dialog';
import {Icon, type IconName} from './shared/icon';

const NAV: { path: string; label: string; icon: IconName; exact: boolean }[] = [
  {path: '/', label: 'Live', icon: 'live', exact: true},
  {path: '/training', label: 'Training', icon: 'target', exact: false},
  {path: '/games', label: 'Spiele', icon: 'games', exact: false},
  {path: '/players', label: 'Spieler', icon: 'users', exact: false},
  {path: '/account', label: 'Konto', icon: 'account', exact: false},
];

@Component({
             selector: 'app-root',
             imports: [RouterOutlet, RouterLink, RouterLinkActive, Icon, SceneClipDialog],
             template: `
               <div class="app">
                 <header class="app-header">
                   <a routerLink="/" class="brand">
                     <span class="brand-mark"><app-icon name="ball" [size]="20"/></span>
                     Kicker Tracker
                   </a>
                   <nav class="top-nav" aria-label="Hauptnavigation">
                     @for (item of nav; track item.path) {
                       <a
                         [routerLink]="item.path"
                         routerLinkActive="active"
                         [routerLinkActiveOptions]="{ exact: item.exact }"
                       >
                         <app-icon [name]="item.icon" [size]="18"/>
                         {{ item.label }}
                       </a>
                     }
                   </nav>
                   <span class="spacer"></span>
                   <button
                     type="button"
                     class="icon-btn ghost"
                     [attr.aria-label]="theme.theme() === 'dark' ? 'Helles Design' : 'Dunkles Design'"
                     [title]="theme.theme() === 'dark' ? 'Helles Design' : 'Dunkles Design'"
                     (click)="theme.toggle()"
                   >
                     <app-icon [name]="theme.theme() === 'dark' ? 'sun' : 'moon'" [size]="20"/>
                   </button>
                   <a routerLink="/account" class="sync-badge" [attr.data-state]="sync.state()">
                     {{ syncLabel() }}
                   </a>
                 </header>

                 <router-outlet/>

                 @if (scenes.playing(); as playing) {
                   <app-scene-clip-dialog
                     [clip]="playing.clip"
                     [time]="playing.time"
                     [exact]="!!playing.exact"
                     [label]="playing.label"
                     (closed)="scenes.playing.set(null)"
                   />
                 }

                 <nav class="bottom-nav" aria-label="Hauptnavigation">
                   @for (item of nav; track item.path) {
                     <a
                       [routerLink]="item.path"
                       routerLinkActive="active"
                       [routerLinkActiveOptions]="{ exact: item.exact }"
                     >
                       <app-icon [name]="item.icon"/>
                       {{ item.label }}
                     </a>
                   }
                 </nav>
               </div>
             `,
           })
export class App {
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
        return 'Synchron';
      case 'syncing':
        return 'Sync …';
      case 'offline':
        return `Offline (${this.scouting.pendingCount()})`;
      case 'error':
        return 'Sync-Fehler';
    }
  });
}
