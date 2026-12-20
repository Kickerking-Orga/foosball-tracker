import {Component, computed, input, output, signal} from '@angular/core';
import type {GameData} from '../core/models';
import {reviewItems} from '../games/game-review';
import {passLabel, shotLabel} from '../games/scenes';
import {TEAM_LABELS} from '../vision/table';
import {clockLabel} from './goal-chapters';

/** Use the same evidence and wording here and when the game is opened from the archive. */
@Component({
  selector: 'app-play-panel',
  template: `
    @if (items().length) {
      <details>
        <summary>
          Spielzüge
          <span
            >{{ passes() }} {{ passes() === 1 ? 'Passversuch' : 'Passversuche' }} ·
            {{ items().length - passes() }}
            {{ items().length - passes() === 1 ? 'Schuss' : 'Schüsse' }}</span
          >
        </summary>
        <div class="row">
          @for (option of filters; track option.key) {
            <button
              type="button"
              [class.active]="filter() === option.key"
              [attr.aria-pressed]="filter() === option.key"
              (click)="filter.set(option.key)"
            >
              {{ option.label }}
            </button>
          }
        </div>
        <div class="list">
          @for (item of filtered(); track $index) {
            <button type="button" (click)="jump.emit(item.time * factor())">
              <strong>{{ clock(item.time * factor(), true) }}</strong>
              <span
                >{{ labels[item.team] }} ·
                {{ item.shot ? shot(item.shot) : pass(item.pass!) }}</span
              >
            </button>
          } @empty {
            <p class="muted small">Noch keine passenden Spielzüge erkannt.</p>
          }
        </div>
        <p class="muted small">
          Ein Klick zeigt die Vorbereitung. Ein geblockter Pass zählt auch dann als gescheitert,
          wenn die eigene Reihe den Ball zurückbekommt. Mögliche Pässe zählen erst nach Bestätigung
          für die Spielerstatistik.
        </p>
      </details>
    }
  `,
  styles: `
    :host {
      display: block;
      min-width: 0;
    }
    summary {
      font-weight: 600;
      cursor: pointer;
      padding: 0.5rem 0;
      font-size: 0.88rem;
    }
    summary span {
      color: var(--text-muted);
      font-weight: 400;
      margin-left: 0.4rem;
      font-size: 0.8rem;
    }
    .list {
      max-height: 14rem;
      overflow: auto;
      display: grid;
      gap: 0.28rem;
      margin-top: 0.4rem;
    }
    button {
      min-height: 32px;
      font-size: 0.8rem;
      padding: 0.38rem 0.6rem;
    }
    .list button {
      display: flex;
      align-items: baseline;
      gap: 0.8rem;
      text-align: left;
      justify-content: flex-start;
      line-height: 1.55;
      white-space: normal;
      font-weight: 400;
    }
    strong {
      color: var(--accent-strong);
      font-variant-numeric: tabular-nums;
    }
    p {
      margin: 0.45rem 0;
    }
  `,
})
export class PlayPanel {
  readonly teams = input.required<GameData['teams']>();
  readonly factor = input.required<number>();
  readonly jump = output<number>();
  protected readonly filters = [
    {key: 'all', label: 'Alle'},
    {key: 'pass', label: 'Pässe'},
    {key: 'received', label: 'Angekommen'},
    {key: 'lost', label: 'Gescheitert'},
    {key: 'shot', label: 'Schüsse'},
    {key: 'rhythm', label: 'Abwehrrhythmus'},
  ] as const;
  protected readonly filter = signal<(typeof this.filters)[number]['key']>('all');
  protected readonly labels = TEAM_LABELS;
  protected readonly clock = clockLabel;
  protected readonly shot = shotLabel;
  protected readonly pass = passLabel;
  protected readonly items = computed(() => reviewItems({teams: this.teams()}));
  protected readonly passes = computed(() => this.items().filter((item) => item.pass).length);
  protected readonly filtered = computed(() =>
    this.items().filter((item) => {
      const f = this.filter();
      return (
        f === 'all' ||
        item.kind === f ||
        (f === 'received' && item.pass?.success) ||
        (f === 'lost' && item.pass && !item.pass.success && item.pass.outcome !== 'unseen') ||
        (f === 'rhythm' && item.shot?.defence?.some((d) => d.interval))
      );
    }),
  );
}
