import type {Pose} from './goal-chapters';

/** One scan batch. Retain the video clock at full precision. Only the positions,
 * visibility bits and angles need to survive a seek, never the source pixels. */
interface Batch {
  times: Float64Array;
  positions: Float32Array;
  directions: Int16Array;
  count: number;
}

export class PoseTrack {
  private batches: Batch[] = [];
  private readonly actions = new Map<number, NonNullable<Pose['action']>>();
  // Keep the display clock separate from the observed poses. A seek into a
  // long cut needs the same smoothed frame as playing through it in order.
  private readonly cuts: {start: number; end: number; previous: number | null}[] = [];

  get end() {
    return this.batches.at(-1)?.times.at(-1) ?? -Infinity;
  }

  clear() {
    this.batches = [];
    this.actions.clear();
    this.cuts.length = 0;
  }

  presentationTime(time: number): number | null {
    let lo = 0,
      hi = this.cuts.length;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (this.cuts[mid]!.start <= time + 0.00001) lo = mid + 1;
      else hi = mid;
    }
    const cut = this.cuts[lo - 1];
    return cut && time + 0.00001 < cut.end ? cut.previous : time;
  }

  append(poses: Pose[]) {
    if (!poses.length) return;
    const count = poses[0]!.rods.length;
    const times = new Float64Array(poses.length);
    const positions = new Float32Array(poses.length * (count + 4));
    const directions = new Int16Array(poses.length * (count * 2 + 3));
    let previous = this.end;
    for (const [i, pose] of poses.entries()) {
      times[i] = pose.time;
      if (pose.action) this.actions.set(pose.time, pose.action);
      const cut = this.cuts.at(-1);
      if (pose.outsideView && cut?.end !== Infinity) {
        this.cuts.push({
          start: pose.time,
          end: Infinity,
          previous: Number.isFinite(previous) ? previous : null,
        });
      } else if (!pose.outsideView && cut?.end === Infinity) {
        cut.end = pose.time;
      }
      previous = pose.time;
      let p = i * (count + 4),
        d = i * (2 * count + 3);
      positions[p++] = pose.ball?.x ?? NaN;
      positions[p++] = pose.ball?.y ?? NaN;
      positions[p++] = pose.holding?.tilt ?? 0;
      positions[p++] = pose.speed ?? 0;
      directions[d++] = pose.controlRod ?? -1;
      directions[d++] = pose.holding?.rod ?? -1;
      directions[d++] = pose.outsideView
        ? 4
        : pose.pin
          ? 1
          : pose.reconstructed
            ? 3
            : pose.covered
              ? 2
              : 0;
      for (const [offset, flags, tilt] of pose.rods) {
        positions[p++] = offset;
        directions[d++] = flags;
        directions[d++] = Math.round(100 * tilt);
      }
    }
    this.batches.push({times, positions, directions, count});
  }

  private read({times, positions, directions, count}: Batch, i: number): Pose {
    let p = i * (count + 4),
      d = i * (2 * count + 3);
    const x = positions[p++]!,
      y = positions[p++]!,
      tilt = positions[p++]!,
      speed = positions[p++]!;
    const control = directions[d++]!,
      rod = directions[d++]!,
      kind = directions[d++]!;
    const rods: Pose['rods'] = [];
    for (let j = 0; j < count; j++)
      rods.push([positions[p++]!, directions[d++]!, directions[d++]! / 100]);
    return {
      time: times[i]!,
      controlRod: control >= 0 ? control : undefined,
      action: this.actions.get(times[i]!),
      ball: Number.isFinite(x) ? {x, y} : null,
      rods,
      speed,
      holding: rod >= 0 ? {rod, tilt} : undefined,
      pin: kind === 1,
      covered: kind === 2 || kind === 3,
      reconstructed: kind === 3,
      outsideView: kind === 4,
    };
  }

  at(time: number, factor: number): Pose | null {
    let lo = 0,
      hi = this.batches.length;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (this.batches[mid]!.times[0]! <= time + 0.00001) lo = mid + 1;
      else hi = mid;
    }
    const batch = this.batches[lo - 1];
    if (!batch) return null;
    let index = batch.times.length - 1;
    while (index > 0 && batch.times[index]! > time + 0.00001) index--;
    return time - batch.times[index]! < 0.05 * factor ? this.read(batch, index) : null;
  }

  between(start: number, end: number): Pose[] {
    const poses: Pose[] = [];
    for (const batch of this.batches) {
      if (batch.times[0]! >= end) break;
      if (batch.times.at(-1)! < start) continue;
      batch.times.forEach((time, i) => {
        if (time >= start && time < end) poses.push(this.read(batch, i));
      });
    }
    return poses;
  }
}
