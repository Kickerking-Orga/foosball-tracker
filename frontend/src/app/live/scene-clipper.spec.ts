import {describe, expect, it} from 'vitest';
import {MAX_CLIPS, SceneClipper, type FrameSource} from './scene-clipper';

/** A replay buffer with a picture every 1/45 s up to `newest`, reaching 3 s back. */
class FakeBuffer implements FrameSource {
  newest = -Infinity;

  framesBetween(from: number, to: number): { image: ImageBitmap; time: number }[] {
    const frames: { image: ImageBitmap; time: number }[] = [];
    for (let i = Math.ceil((this.newest - 3) * 45); i / 45 <= this.newest; i++) {
      const time = i / 45;
      if (time >= from && time <= to) {
        frames.push({image: {width: 400, height: 225} as ImageBitmap, time});
      }
    }
    return frames;
  }
}

const encode = (images: ImageBitmap[]) => Promise.resolve(images.map(() => new Blob(['jpeg'])));

describe('scene clipper', () => {
  it('cuts a goal from before the shot to just after the goal, once those pictures are in', async () => {
    const buffer = new FakeBuffer();
    const clipper = new SceneClipper(buffer, encode);
    buffer.newest = 10;
    clipper.goal(10, 9.5);
    clipper.update();
    expect(clipper.count).toBe(1);
    buffer.newest = 10.5;
    clipper.update();

    const [clip] = await clipper.take();
    expect(clip).toMatchObject({
                                 kind: 'goal',
                                 time: 9.5,
                                 playerId: null,
                                 width: 320,
                                 height: 180,
                               });
    expect(clip!.times[0]).toBeGreaterThanOrEqual(8.3 - 1e-9);
    expect(clip!.times[0]).toBeLessThan(8.35);
    expect(clip!.times[clip!.times.length - 1]).toBeLessThanOrEqual(10.4 + 1e-9);
    // 20 pictures per second, not every one of the buffer.
    expect(clip!.frames).toHaveLength(clip!.times.length);
    expect(clip!.times.length).toBeGreaterThan(38);
    expect(clip!.times.length).toBeLessThan(44);
    expect(clipper.count).toBe(0);
  });

  it('takes the goal itself as the moment when the scoring shot is long before or unknown', async () => {
    const buffer = new FakeBuffer();
    const clipper = new SceneClipper(buffer, encode);
    buffer.newest = 20;
    clipper.goal(20, 12);
    buffer.newest = 20.5;
    clipper.update();
    const [clip] = await clipper.take();
    expect(clip!.time).toBe(20);
    expect(clip!.times[0]).toBeGreaterThanOrEqual(18.8 - 1e-9);
  });

  it('cuts a marker right away from the seconds before it', async () => {
    const buffer = new FakeBuffer();
    const clipper = new SceneClipper(buffer, encode);
    buffer.newest = 30;
    clipper.marker(30, 'p1');
    const [clip] = await clipper.take();
    expect(clip).toMatchObject({kind: 'marker', time: 30, playerId: 'p1'});
    expect(clip!.times[0]).toBeLessThan(27.3);
    expect(clip!.times[clip!.times.length - 1]).toBeGreaterThan(29.9);
  });

  it('drops a clip whose pictures are gone, e.g. after rewinding', async () => {
    const buffer = new FakeBuffer();
    const clipper = new SceneClipper(buffer, encode);
    buffer.newest = 40;
    clipper.goal(40, 39.8);
    buffer.newest = 2;
    clipper.update();
    expect(clipper.count).toBe(0);
    expect(await clipper.take()).toEqual([]);
  });

  it('keeps at most MAX_CLIPS clips per game and starts afresh after taking them', async () => {
    const buffer = new FakeBuffer();
    const clipper = new SceneClipper(buffer, encode);
    buffer.newest = 100;
    for (let i = 0; i < MAX_CLIPS + 5; i++) {
      clipper.marker(100, null);
    }
    expect(await clipper.take()).toHaveLength(MAX_CLIPS);
    clipper.marker(100, null);
    expect(clipper.count).toBe(1);
  });
});
