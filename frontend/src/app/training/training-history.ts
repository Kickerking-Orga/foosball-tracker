import { Component, computed, inject, input, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { ScoutingStore } from '../core/scouting-store';
import { Icon } from '../shared/icon';
import { ZONE_LABELS } from '../vision/scouting';
import { DEFENCES, DRILLS, summary } from './training';
import { transfer } from './training-stats';

const dateTime = new Intl.DateTimeFormat('de-DE', { dateStyle: 'medium', timeStyle: 'short' });

@Component({
  selector: 'app-training-history',
  imports: [RouterLink, Icon],
  templateUrl: './training-history.html',
  styleUrl: './training-history.css',
})
export class TrainingHistory {
  readonly playerId = input<string | null>(null);
  protected readonly store = inject(ScoutingStore);
  protected readonly drills = Object.entries(DRILLS);
  protected readonly defences = Object.entries(DEFENCES);
  protected readonly drill = signal('');
  protected readonly defence = signal('');
  protected readonly playerFilter = signal('');
  protected readonly expanded = signal(false);
  protected readonly compare = signal<string | null>(null);

  private readonly names = computed(() => new Map(this.store.players().map((p) => [p.id, p.name])));
  protected readonly sessions = computed(() => {
    const filter = this.playerFilter();
    const id = this.playerId() || (this.names().has(filter) && filter);
    return this.store
      .trainingSessions()
      .filter(
        (s) =>
          (!id || id === s.playerId || id === s.partnerId) &&
          (!this.drill() || s.drill === this.drill()) &&
          (!this.defence() || s.defence === this.defence()),
      );
  });

  protected readonly limit = computed(() => (this.playerId() ? 3 : 6));
  protected readonly rows = computed(() => {
    const sessions = this.expanded() ? this.sessions() : this.sessions().slice(0, this.limit());
    return sessions.map((s) => {
      const first = this.names().get(s.playerId ?? '') ?? (s.partnerId ? 'Offen' : 'Ohne Profil');
      const second = this.names().get(s.partnerId ?? '');
      return {
        session: s,
        title:
          DRILLS[s.drill] +
          (s.drill === 'shot'
            ? ' · ' + (s.randomTargets ? 'Zufällige Ziele' : ZONE_LABELS[s.target])
            : ''),
        names: second ? first + ' → ' + second : first,
        defence: DEFENCES[s.defence],
        date: dateTime.format(new Date(s.date)),
        stats: summary(s.attempts),
      };
    });
  });
  protected readonly dateTime = (iso: string) => dateTime.format(new Date(iso));
  protected readonly matches = computed(() => {
    const active = this.rows().find((row) => row.session.id === this.compare());
    if (!active) return [];
    return transfer(active.session, this.store.games()).map((row) => ({
      title: row.format === '1v1' ? 'Einzel' : 'Doppel',
      periods: [
        { label: 'Davor', ...row.before },
        { label: 'Danach', ...row.after },
      ],
    }));
  });
}
