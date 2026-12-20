import {
  Component,
  computed,
  input,
  linkedSignal,
  output,
  viewChild,
  ElementRef,
} from '@angular/core';
import { clockLabel } from '../live/goal-chapters';
import { Icon } from '../shared/icon';
import { PASS_LINE_LABELS, ZONES, ZONE_LABELS, type PassLine, type Zone } from '../vision/scouting';
import { TrainingReplay } from './training-replay';
import {
  coach,
  comparison,
  directionResult,
  recordingRate,
  RESULTS,
  summary,
  targetAt,
  type Attempt,
  type Outcome,
  type TrainingSession,
} from './training';

type Filter = 'all' | 'unknown' | 'success' | 'failure';

@Component({
  selector: 'app-training-review',
  imports: [Icon, TrainingReplay],
  templateUrl: './training-review.html',
  styleUrl: './training-review.css',
})
export class TrainingReview {
  readonly session = input.required<TrainingSession>();
  readonly file = input<File | null>(null);
  readonly changed = output<TrainingSession>();
  protected readonly results = RESULTS;
  protected readonly options = (Object.keys(RESULTS) as Outcome[]).filter((key) => key !== 'hit');
  protected readonly lines = Object.keys(PASS_LINE_LABELS) as PassLine[];
  protected readonly lineNames = PASS_LINE_LABELS;
  protected readonly zones = ZONES;
  protected readonly zoneNames = ZONE_LABELS;
  protected readonly clock = clockLabel;
  protected readonly shot = computed(() => this.session().drill === 'shot');
  protected readonly counts = computed(() => summary(this.session().attempts));
  protected readonly goals = computed(() => this.session().attempts.filter((a) => a.goal).length);
  protected readonly targets = computed(() =>
    this.zones.map((zone) => ({
      zone,
      ...summary(this.session().attempts.filter((a) => a.target === zone)),
    })),
  );
  protected readonly rate = computed(() => recordingRate(this.session()));
  protected readonly feedback = computed(() => coach(this.session()));
  protected readonly pair = computed(() => this.file() && comparison(this.session().attempts));
  protected readonly firstOpen = computed(() =>
    this.session().attempts.find((a) => a.result === 'unknown'),
  );
  protected readonly routes = computed(() =>
    this.lines
      .map((line) => ({
        line,
        ...summary(this.session().attempts.filter((a) => a.line === line)),
      }))
      .filter((r) => r.known),
  );
  protected readonly misses = computed(() =>
    this.options
      .filter((key) => key !== 'received' && key !== 'unknown')
      .map((key) => ({
        key,
        total: this.session().attempts.filter((a) => a.result === key).length,
      }))
      .filter((m) => m.total),
  );
  protected readonly filters = computed(() => {
    const { total, unknown, known, success } = this.counts();
    return [
      { key: 'all', label: 'Alle', count: total },
      { key: 'unknown', label: 'Offen', count: unknown },
      { key: 'success', label: 'Gelungen', count: success },
      { key: 'failure', label: 'Misslungen', count: known - success },
    ] as const;
  });
  private readonly id = computed(() => this.session().id);
  protected readonly filter = this.perSession<Filter>('all');
  protected readonly selected = this.perSession<number | null>(null);
  protected readonly removed = this.perSession<Attempt | null>(null);
  protected readonly error = this.perSession('');
  protected readonly end = computed(() => this.session().start + this.session().duration);
  private readonly replay = viewChild(TrainingReplay, { read: ElementRef });
  private readonly playback = viewChild(TrainingReplay);
  protected readonly visible = computed(() =>
    this.session()
      .attempts.map((attempt, index) => ({ attempt, number: index + 1 }))
      .filter(({ attempt }) => {
        const result = attempt.result;
        const success = result === 'received' || result === 'hit';
        switch (this.filter()) {
          case 'unknown':
            return result === 'unknown';
          case 'success':
            return success;
          case 'failure':
            return !success && result !== 'unknown';
          default:
            return true;
        }
      }),
  );

  private perSession<T>(initial: T) {
    return linkedSignal({ source: this.id, computation: () => initial });
  }

  protected open(time: number, reference: number | null = null) {
    this.playback()?.compareWith(reference);
    this.selected.set(time);
    this.replay()?.nativeElement.scrollIntoView?.({ block: 'nearest' });
  }

  protected inspect(time: number) {
    this.filter.set('unknown');
    this.open(time);
  }

  protected comment(comment: string) {
    this.changed.emit({ ...this.session(), comment });
  }

  protected update(attempt: Attempt, patch: Partial<Attempt>) {
    const attempts = this.session().attempts.map((a) =>
      a.time === attempt.time ? { ...a, ...patch, manual: true } : a,
    );
    this.changed.emit({ ...this.session(), attempts });
  }

  protected aim(attempt: Attempt, value: Zone | 'wide' | '') {
    const zone = value === 'wide' ? null : value || undefined;
    const target = this.session().randomTargets ? attempt.target : this.session().target;
    this.update(attempt, { zone, result: directionResult(target, zone) });
  }

  protected setTarget(attempt: Attempt, value: Zone | '') {
    const target = value || undefined;
    this.update(attempt, { target, result: directionResult(target, attempt.zone) });
  }

  protected remove(attempt: Attempt) {
    this.error.set('');
    this.removed.set(attempt);
    if (this.selected() === attempt.time) this.selected.set(null);
    const attempts = this.session().attempts.filter((a) => a !== attempt);
    this.changed.emit({ ...this.session(), attempts });
  }

  protected insert(attempt: Attempt) {
    this.error.set('');
    const { time } = attempt;
    const session = this.session();
    if (!Number.isFinite(time) || time < session.start || time > this.end()) {
      this.error.set('Wähle einen Zeitpunkt innerhalb der Serie.');
      return;
    }
    if (session.attempts.some((a) => Math.round(a.time * 100) === Math.round(time * 100))) {
      this.error.set('Zu dieser Zeit gibt es bereits einen Versuch.');
      return;
    }
    this.filter.set(attempt.result === 'unknown' ? 'unknown' : 'all');
    this.removed.set(null);
    if (session.randomTargets && !('target' in attempt)) {
      attempt = { ...attempt, target: targetAt(session.cues, time) };
    }
    const attempts = [...session.attempts, attempt].sort((a, b) => a.time - b.time);
    this.changed.emit({ ...session, attempts });
  }
}
