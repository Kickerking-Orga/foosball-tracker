import { Component, computed, inject, input, linkedSignal, output } from '@angular/core';
import { formatNumber } from '../core/format';
import { Icon } from '../shared/icon';
import type { Game } from '../core/models';
import { SceneService } from '../core/scene-service';
import { ScoutingStore } from '../core/scouting-store';
import { clockLabel } from '../live/goal-chapters';
import { ZONE_LABELS } from '../vision/scouting';
import { ROD_NAMES, TEAM_LABELS } from '../vision/table';
import { BEFORE_SHOT, defenceCounts, defenceScenes, type DefenceScene } from './defence-analysis';

const views = [
  { label: 'Alle Schüsse', include: (_: DefenceScene) => true },
  { label: 'Regelmäßige Wechsel', include: (s: DefenceScene) => s.regular },
  { label: 'Beide in Bewegung', include: (s: DefenceScene) => !!s.timing },
  { label: 'Schusslinie zuletzt zu', include: (s: DefenceScene) => s.change === 'closed' },
  { label: 'Schusslinie zuletzt frei', include: (s: DefenceScene) => s.change === 'opened' },
  { label: 'Doppelt gedeckt', include: (s: DefenceScene) => s.release === 'both' },
];

@Component({
  selector: 'app-defence-rhythm',
  imports: [Icon],
  templateUrl: './defence-rhythm.html',
  styleUrl: './defence-rhythm.css',
})
export class DefenceRhythm {
  readonly game = input.required<Game>();
  readonly seek = output<number>();
  protected expanded = false;
  protected readonly store = inject(ScoutingStore);
  private readonly scenes = inject(SceneService);
  protected readonly teams = TEAM_LABELS;
  protected readonly rods = ROD_NAMES;
  protected readonly zones = ZONE_LABELS;
  protected readonly number = formatNumber;
  protected readonly before = BEFORE_SHOT;
  protected readonly lines = {
    unknown: 'unklar',
    goalie: 'Torwart',
    defense: 'Zweier',
    covered: 'mind. eine Reihe',
    open: 'frei',
    both: 'beide Reihen',
  };
  protected readonly relations = {
    together: 'Meist gleichläufig',
    opposite: 'Meist gegenläufig',
    mixed: 'Wechselnde Abstimmung',
  };
  protected readonly all = computed(() => defenceScenes(this.game()));
  protected readonly sides = computed(() =>
    (['home', 'away'] as const)
      .map((team) => ({
        team,
        rows: this.all().filter((s) => s.defender === team),
      }))
      .filter((side) => side.rows.length),
  );
  protected readonly defender = linkedSignal(() => this.sides()[0]?.team);
  protected readonly rows = computed(
    () => this.sides().find((s) => s.team === this.defender())?.rows ?? [],
  );
  protected readonly counts = computed(() => defenceCounts(this.rows()));
  protected readonly filters = computed(() =>
    views
      .map((view) => ({
        ...view,
        rows: this.rows().filter(view.include),
      }))
      .filter((f) => f.rows.length),
  );
  protected readonly filter = linkedSignal(() => this.filters()[0]);
  protected readonly selection = linkedSignal(() => this.filter()?.rows[0]);
  protected readonly hasCoverage = computed(() =>
    this.selection()?.patterns.some((p) => p.coverage),
  );

  protected describe(coverage: string) {
    return [...coverage]
      .map((c) => (c === 'x' ? 'gedeckt' : c === '.' ? 'frei' : 'unklar'))
      .join(', ');
  }

  protected canShow(time: number) {
    const game = this.game();
    return time >= (game.data.start ?? 0) && this.scenes.canShow(game.id, time, game.data.video);
  }

  protected clock(time: number) {
    const { video, start } = this.game().data;
    return clockLabel(Math.max(0, video ? time * video.slowMotion : time - (start ?? 0)), true);
  }
}
