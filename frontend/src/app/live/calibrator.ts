import {Component, computed, input} from '@angular/core';
import {penaltyFronts, tableCorners} from '../vision/calibration';
import {applyHomography, computeHomography, type Point} from '../vision/geometry';
import {goalMouth, markingPath, type TableProfile} from '../vision/table';
import type {CalibrationSession} from './calibration-session';

const VIEW_HEIGHT = 1000;

/** Tap layer on top of the video: collects taps and previews the calibrated field. */
@Component({
             selector: 'app-calibrator',
             templateUrl: './calibrator.html',
           })
export class Calibrator {
  readonly session = input.required<CalibrationSession>();
  readonly profile = input.required<TableProfile>();

  protected readonly viewWidth = computed(() => this.session().aspect * VIEW_HEIGHT);
  protected readonly viewBox = computed(() => `0 0 ${this.viewWidth()} ${VIEW_HEIGHT}`);
  protected readonly tapsInView = computed(() =>
                                             this.session()
                                               .taps()
                                               .map((p) => this.toView(p)),
  );
  protected readonly preview = computed(() => {
    const session = this.session();
    const corners = session.draft().corners;
    return corners
      ? tablePreview(
          this.profile(),
          corners.map((p) => this.toView(p)),
          session.usingPenaltyAreas(),
        )
      : null;
  });

  protected handleTap(event: PointerEvent): void {
    const rect = (event.currentTarget as HTMLElement).getBoundingClientRect();
    this.session().tap({
                         x: (event.clientX - rect.left) / rect.width,
                         y: (event.clientY - rect.top) / rect.height,
                       });
  }

  private toView(p: Point): Point {
    return {x: p.x * this.viewWidth(), y: p.y * VIEW_HEIGHT};
  }
}

function tablePreview(profile: TableProfile, cornersInView: Point[], penaltyAreas: boolean) {
  const h = computeHomography(tableCorners(profile), cornersInView);
  const v = (x: number, y: number) => applyHomography(h, {x, y});
  const segment = (a: Point, b: Point) => ({x1: a.x, y1: a.y, x2: b.x, y2: b.y});
  const mouth = goalMouth(profile);
  // With cropped goals, keep the team labels on the visible front lines.
  const fronts = penaltyAreas ? penaltyFronts(profile) : null;
  return {
    outline: cornersInView.map((p) => `${p.x},${p.y}`).join(' '),
    // Field lines projected onto the video: if they sit on the printed lines, the corners are right.
    markings: profile.markings.map((marking) => ({
      points: markingPath(marking)
        .map((p) => v(p.x, p.y))
        .map((p) => `${p.x},${p.y}`)
        .join(' '),
      filled: marking.kind === 'dot',
    })),
    homeGoal: segment(v(0, mouth.min), v(0, mouth.max)),
    awayGoal: segment(v(profile.length, mouth.min), v(profile.length, mouth.max)),
    homeLabel: v(fronts?.[0]?.x ?? profile.length * 0.08, profile.width / 2),
    awayLabel: v(fronts?.[2]?.x ?? profile.length * 0.92, profile.width / 2),
  };
}
