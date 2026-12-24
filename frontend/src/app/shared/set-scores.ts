import {Component, input, output} from '@angular/core';
import type {GameSet} from '../core/models';
import {TEAM_LABELS, type Team} from '../vision/table';

/** Finished sets, one below the other, each correctable by hand. */
@Component({
  selector: 'app-set-scores',
  template: `
    <ol class="sets" aria-label="Sätze">
      @for (set of sets(); track $index; let i = $index) {
        <li>
          <span class="small muted">Satz {{ i + 1 }}</span>
          @for (team of teams; track team; let last = $last) {
            <button
              type="button"
              class="icon-btn"
              [attr.aria-label]="'Satz ' + (i + 1) + ': Tor ' + labels[team] + ' abziehen'"
              (click)="add(i, team, -1)"
            >
              −
            </button>
            <strong>{{ set[team] }}</strong>
            <button
              type="button"
              class="icon-btn"
              [attr.aria-label]="'Satz ' + (i + 1) + ': Tor ' + labels[team]"
              (click)="add(i, team, 1)"
            >
              +
            </button>
            @if (!last) {
              <span aria-hidden="true">:</span>
            }
          }
          <button
            type="button"
            class="icon-btn ghost"
            [attr.aria-label]="'Satz ' + (i + 1) + ' löschen'"
            (click)="changed.emit(without(i))"
          >
            ×
          </button>
        </li>
      }
    </ol>
    <button
      type="button"
      class="link small"
      title="Vertauscht Heim und Gast in allen beendeten Sätzen"
      (click)="changed.emit(swapped())"
    >
      Seiten gewechselt
    </button>
  `,
  styles: `
    .sets {
      list-style: none;
      margin: 0;
      padding: 0;
    }
    li {
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      justify-content: center;
      gap: 0.25rem;
    }
    strong {
      min-width: 2ch;
      text-align: center;
      font-variant-numeric: tabular-nums;
    }
  `,
})
export class SetScores {
  readonly sets = input.required<readonly GameSet[]>();
  readonly changed = output<GameSet[]>();

  protected readonly teams: Team[] = ['home', 'away'];
  protected readonly labels = TEAM_LABELS;

  protected add(index: number, team: Team, delta: number): void {
    this.changed.emit(
      this.sets().map((set, i) =>
        i === index ? {...set, [team]: Math.max(0, Math.min(99, set[team] + delta))} : set,
      ),
    );
  }

  /** The teams now stand on the other side, so what one side had won belongs to the other one. */
  protected swapped(): GameSet[] {
    return this.sets().map(({home, away, time}) => ({home: away, away: home, time}));
  }

  protected without(index: number): GameSet[] {
    return this.sets().filter((_, i) => i !== index);
  }
}
