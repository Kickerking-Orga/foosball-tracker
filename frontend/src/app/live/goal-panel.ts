import {inject, Component, computed, input, model, output, signal} from '@angular/core';
import {Icon} from '../shared/icon';
import {formatNumber} from '../core/format';
import {LIVE_PROFILE} from './examples';
import {shotCrossing} from '../vision/shot-detector';
import {shotStyleLabel} from '../vision/shot-style';
import {goalMouth, ROD_NAMES, TEAM_LABELS} from '../vision/table';
import type {VideoIndex} from './video-index';
import {chapterText, clockLabel, type GoalChapter} from './goal-chapters';

@Component({
  selector: 'app-goal-panel',
  imports: [Icon],
  templateUrl: './goal-panel.html',
  styleUrl: './goal-panel.css',
})
export class GoalPanel {
  private readonly profile = inject(LIVE_PROFILE);
  readonly index = input.required<VideoIndex>();
  readonly goal = input.required<GoalChapter | null>();
  readonly duration = input.required<number>();
  readonly current = input.required<number>();
  readonly factor = input.required<number>();
  readonly paused = input.required<boolean>();
  readonly wholePlay = input.required<boolean>();
  readonly repeat = model(false);
  readonly drawPath = model(true);
  readonly open = output<GoalChapter>();
  readonly inspect = output<number>();
  readonly play = output<void>();
  readonly leave = output<void>();
  readonly scope = output<boolean>();
  readonly togglePlayback = output<void>();
  protected readonly team = TEAM_LABELS;
  protected readonly rod = ROD_NAMES;
  protected readonly clock = clockLabel;
  protected readonly style = shotStyleLabel;
  protected readonly number = formatNumber;
  protected readonly copyLabel = signal('Zeitmarken kopieren');
  protected readonly showText = signal(false);
  protected readonly goals = computed(() => this.index().goals());
  protected readonly text = computed(() =>
    chapterText(this.goals().filter((g) => this.index().includes(g))),
  );
  protected readonly selected = computed(() => {
    const goal = this.goal();
    return goal ? this.goals().findIndex((g) => Math.abs(g.at - goal.at) < 0.85) : -1;
  });
  protected readonly end = computed(() =>
    Math.min(this.goal()?.end ?? 0, this.duration() || Infinity),
  );
  protected readonly percent = computed(() =>
    Math.min(99, Math.floor((this.index().progress() * 100) / (this.duration() || Infinity))),
  );
  protected readonly aim = computed(() => {
    const goal = this.goal();
    if (!goal?.shot) return null;
    const target = shotCrossing(this.profile, goal.shot);
    const mouth = goalMouth(this.profile);
    if (target === null || target < mouth.min || target > mouth.max) return null;
    const third = (target - mouth.min) / (mouth.max - mouth.min);
    const fromHandle = goal.team === 'home' ? third : 1 - third;
    return fromHandle < 1 / 3 ? 'Kurzes Eck' : fromHandle > 2 / 3 ? 'Langes Eck' : 'Tormitte';
  });
  protected readonly stance = computed(() => {
    const goal = this.goal();
    if (!goal) return 0;
    const start = Math.max(goal.start, goal.release - 4 * this.factor());
    const cutoff = goal.release - 0.09 * this.factor();
    for (let i = goal.poses.length - 1; i >= 0; i--) {
      const pose = goal.poses[i]!;
      if (pose.time < start) break;
      if (pose.time < cutoff && pose.ball) return pose.time;
    }
    return Math.max(start, goal.release - 0.15 * this.factor());
  });

  // Seeking exactly to a rounded presentation timestamp can land a frame early.
  protected inspectFrame(time: number): void {
    this.inspect.emit(Math.min(this.end(), time + 0.002));
  }

  protected async copy(): Promise<void> {
    const text = this.text();
    try {
      await navigator.clipboard.writeText(text);
      this.copyLabel.set('Kopiert');
      setTimeout(() => this.copyLabel.set('Zeitmarken kopieren'), 1800);
    } catch {
      this.showText.set(true);
    }
  }
}
