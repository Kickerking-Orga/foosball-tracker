import { NgTemplateOutlet } from '@angular/common';
import { Component, computed, inject, input, output, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { Icon } from '../shared/icon';
import type { Game, ReviewedLink } from '../core/models';
import { ScoutingStore } from '../core/scouting-store';
import { SceneService } from '../core/scene-service';
import { PASS_LINE_LABELS, type PassRecord } from '../vision/scouting';
import { ROD_NAMES, TEAM_LABELS, type Team } from '../vision/table';
import { attackReport } from './attack-report';
import { playerAt, sceneClock } from './scenes';

@Component({
  selector: 'app-attack-chains',
  imports: [NgTemplateOutlet, RouterLink, Icon],
  templateUrl: './attack-chains.html',
  styleUrl: './attack-chains.css',
})
export class AttackChains {
  readonly game = input.required<Game>();
  readonly seek = output<number>();
  readonly confirmLink = output<ReviewedLink & { confirmed: boolean }>();
  protected readonly open = signal(false);
  protected readonly team = signal<Team>('home');
  protected readonly teams = ['home', 'away'] as const;
  protected readonly labels = TEAM_LABELS;
  protected readonly lines = PASS_LINE_LABELS;
  protected readonly rods = ROD_NAMES;
  protected readonly clock = sceneClock;
  protected readonly scenes = inject(SceneService);
  private readonly store = inject(ScoutingStore);
  protected readonly report = computed(() => attackReport(this.game(), this.team()));
  protected readonly lineups = computed(() =>
    this.report().map(({ lineup }) => {
      const name = (id: string | null) => (id ? (this.store.player(id)?.name ?? 'offen') : 'offen');
      const front = name(playerAt(lineup, this.team(), 'attack'));
      const back = name(playerAt(lineup, this.team(), 'defense'));
      return this.game().format === '1v1'
        ? 'Einzel · ' + front
        : 'Doppel · ' + back + ' hinten / ' + front + ' vorne';
    }),
  );

  protected toggleLink({ team, from, to, confirmed }: ReviewedLink & { confirmed: boolean }) {
    this.confirmLink.emit({ team, from, to, confirmed: !confirmed });
  }

  protected result(pass: PassRecord) {
    if (pass.success) return 'angenommen';
    if (pass.returnedFromAttack) return 'versprungen';
    if (pass.outcome === 'blocked' || pass.outcome === 'recovered') return 'geblockt';
    if (pass.outcome === 'intercepted') return 'abgefangen';
    return 'nicht angekommen';
  }
}
