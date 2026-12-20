import {inject, Component, computed, input} from '@angular/core';
import {LIVE_PROFILE} from './examples';
import type {Calibration} from '../vision/calibration';
import {TableProjection} from '../vision/frame-analyzer';
import type {Point} from '../vision/geometry';
import type {GoalChapter} from './goal-chapters';
import {shotTrace} from './goal-review';

/** Historical evidence on top of the original camera image. */
@Component({
  selector: 'app-goal-path',
  template: ` @let trace = path();
    <svg [attr.viewBox]="trace.box" aria-label="Ballweg des Tors" role="img">
      @for (points of trace.observed; track $index) {
        <polyline [attr.points]="points" stroke="#ffb347" />
      }
      @for (points of trace.inferred; track $index) {
        <polyline [attr.points]="points" stroke="#ffe0a6" stroke-dasharray="4 5" />
      }
      @for (p of trace.points; track $index) {
        <circle [attr.cx]="p.x" [attr.cy]="p.y" r="3.5" />
      }
    </svg>`,
  styles: `
    :host,
    svg {
      position: absolute;
      inset: 0;
      width: 100%;
      height: 100%;
      pointer-events: none;
    }
    polyline {
      fill: none;
      stroke-width: 3;
      stroke-linecap: round;
      vector-effect: non-scaling-stroke;
    }
    circle {
      fill: #fff1cf;
      stroke: #8d4300;
      stroke-width: 1;
    }
    svg {
      filter: drop-shadow(0 1px 2px #000b);
    }
  `,
})
export class GoalPath {
  private readonly profile = inject(LIVE_PROFILE);
  readonly goal = input.required<GoalChapter>();
  readonly calibration = input.required<Calibration>();
  readonly aspect = input.required<number>();
  readonly factor = input.required<number>();
  protected readonly path = computed(() => {
    const trace = shotTrace(this.goal(), this.profile, this.factor());
    const height = 960 / this.aspect();
    const projection = new TableProjection(this.profile, this.calibration(), 960, height);
    const line = (points: Point[]) =>
      points
        .map((p) => projection.ballToImage(p))
        .map((p) => p.x + ',' + p.y)
        .join(' ');
    return {
      box: '0 0 960 ' + height,
      observed: trace.measured.map(line),
      inferred: trace.inferred.map(line),
      points: trace.points.map((p) => projection.ballToImage(p)),
    };
  });
}
