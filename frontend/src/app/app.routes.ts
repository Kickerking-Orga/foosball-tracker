import type {Routes} from '@angular/router';

export const routes: Routes = [
  {path: '', loadComponent: () => import('./live/live-page').then((m) => m.LivePage)},
  {path: 'games', loadComponent: () => import('./games/games-page').then((m) => m.GamesPage)},
  {
    path: 'games/:id',
    loadComponent: () => import('./games/game-detail').then((m) => m.GameDetail),
  },
  {
    path: 'players',
    loadComponent: () => import('./players/players-page').then((m) => m.PlayersPage),
  },
  {
    path: 'players/compare',
    loadComponent: () => import('./players/players-compare').then((m) => m.PlayersCompare),
  },
  {
    path: 'players/:id',
    loadComponent: () => import('./players/player-detail').then((m) => m.PlayerDetail),
  },
  {
    path: 'players/:id/briefing',
    loadComponent: () => import('./players/player-briefing').then((m) => m.PlayerBriefing),
  },
  {
    path: 'account',
    loadComponent: () => import('./account/account-page').then((m) => m.AccountPage),
  },
  {path: '**', redirectTo: ''},
];
