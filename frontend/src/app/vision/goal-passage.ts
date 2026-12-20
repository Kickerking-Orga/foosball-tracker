import {isWhitish, type FrameData} from './color';
import type {Point} from './geometry';
import {goalMouth, type TableProfile, type Team} from './table';

/**
 * A slow roll past the keeper can be lost well before the line. Look for a
 * temporary, ball-wide change just inside the net, outside the playing mask.
 * The line itself, a stationary reflection or a single flash is not evidence.
 */
export class GoalPassage {
  private readonly samples: {index: number; before: number}[] = [];
  private first: number | null = null;
  private crossed = false;
  private cleared = false;

  constructor(
    frame: FrameData,
    profile: TableProfile,
    ball: Point,
    project: (point: Point) => Point,
    readonly scorer: Team,
  ) {
    const diameter = profile.ballDiameter;
    const mouth = goalMouth(profile);
    const depth = diameter / 4;
    const x = scorer === 'away' ? -depth : profile.length + depth;
    const end = Math.min(mouth.max, ball.y + 1.5 * diameter);
    for (let y = Math.max(mouth.min, ball.y - 1.5 * diameter); y <= end; y += diameter / 6) {
      const p = project({x, y});
      if (p.x < 0 || p.y < 0 || p.x >= frame.width || p.y >= frame.height) continue;
      const index = 4 * (Math.floor(p.x) + frame.width * Math.floor(p.y));
      if (index === this.samples.at(-1)?.index) continue;
      this.samples.push({index, before: brightness(frame.data, index)});
    }
  }

  observe({data}: FrameData, time: number): void {
    let adjacent = 0;
    for (const {index, before} of this.samples) {
      const white = isWhitish(data[index]!, data[index + 1]!, data[index + 2]!, 130, 45);
      adjacent = white && brightness(data, index) - before >= 55 ? adjacent + 1 : 0;
      if (adjacent >= 3) {
        this.first ??= time;
        if (time > this.first) this.crossed = true;
        this.cleared = false;
        return;
      }
    }
    this.first = null;
    this.cleared = this.crossed;
  }

  get confirmed(): boolean {
    return this.cleared;
  }
}

function brightness(data: Uint8ClampedArray, i: number): number {
  return Math.min(data[i]!, data[i + 1]!, data[i + 2]!);
}
