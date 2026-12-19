import type {SceneClip} from '../core/models';

/** Where the clipper gets its pictures from: the replay buffer of the live page. */
export interface FrameSource {
  /** Stream time of the newest stored picture. */
  readonly newest: number;

  /** Stored pictures between two stream times, oldest first. */
  framesBetween(from: number, to: number): { image: ImageBitmap; time: number }[];
}

/** A clip as it is made while observing; it gets its id and game once the game is saved. */
export type NewClip = Omit<SceneClip, 'id' | 'gameId'>;

/** Turns pictures into JPEGs of the given size; copies them before it awaits anything. */
export type FrameEncoder = (
  images: ImageBitmap[],
  width: number,
  height: number,
) => Promise<Blob[]>;

const CLIP_WIDTH = 320;
/** Pictures per second of stream time: enough to follow the ball, light on the storage. */
const CLIP_FPS = 20;
const JPEG_QUALITY = 0.7;
/** A game keeps at most this many clips; later goals and markers get none. */
export const MAX_CLIPS = 30;
/** A goal clip starts this long before the shot that scored (s) … */
const BEFORE_SHOT = 1.2;
/** … but at most this long before the goal: the buffer only reaches 3 s back (s). */
const MAX_BEFORE_GOAL = 2.6;
const AFTER_GOAL = 0.4;
/** A marker is set just after what it is about, so its clip shows the seconds before (s). */
const BEFORE_MARKER = 2.8;
/** Fewer pictures are no clip, e.g. when the analysis restarted in between. */
const MIN_FRAMES = 5;

interface ClipRequest {
  kind: SceneClip['kind'];
  time: number;
  playerId: string | null;
  from: number;
  to: number;
}

/**
 * Cuts clips of the goals and marked moments of the game being observed out of the replay buffer
 * and encodes them as small JPEGs, to be saved with the game.
 */
export class SceneClipper {
  private requests: ClipRequest[] = [];
  private made: Promise<NewClip | null>[] = [];

  constructor(
    private readonly source: FrameSource,
    private readonly encode: FrameEncoder = encodeJpeg,
  ) {
  }

  /** Clips made or waiting for their pictures in the current game. */
  get count(): number {
    return this.made.length + this.requests.length;
  }

  /** A goal was recognised; `shotTime` is when the shot that scored was played, if known. */
  goal(time: number, shotTime: number | null): void {
    const moment = shotTime !== null && time - shotTime < MAX_BEFORE_GOAL ? shotTime : time;
    this.request({
                   kind: 'goal',
                   time: moment,
                   playerId: null,
                   from: Math.max(moment - BEFORE_SHOT, time - MAX_BEFORE_GOAL),
                   to: time + AFTER_GOAL,
                 });
  }

  /** A moment was marked; its pictures are all there already. */
  marker(time: number, playerId: string | null): void {
    this.request({kind: 'marker', time, playerId, from: time - BEFORE_MARKER, to: time});
    this.update();
  }

  /** Called for every analysed frame: cuts the clips whose pictures are all in the buffer. */
  update(): void {
    const newest = this.source.newest;
    // Older than the clip's start: the video was rewound or the buffer started afresh.
    const due = this.requests.filter((r) => newest >= r.to || newest < r.from);
    if (due.length === 0) {
      return;
    }
    this.requests = this.requests.filter((r) => !due.includes(r));
    for (const request of due) {
      if (newest >= request.to) {
        this.made.push(this.cut(request));
      }
    }
  }

  /** The clips of the game so far, once encoded; the clipper starts afresh. */
  async take(): Promise<NewClip[]> {
    const made = this.made;
    this.clear();
    return (await Promise.all(made)).filter((clip): clip is NewClip => clip !== null);
  }

  clear(): void {
    this.requests = [];
    this.made = [];
  }

  private request(request: ClipRequest): void {
    if (this.count < MAX_CLIPS) {
      this.requests.push(request);
    }
  }

  private cut(request: ClipRequest): Promise<NewClip | null> {
    // One picture per 1/CLIP_FPS s: the first one at or after each step.
    const frames: { image: ImageBitmap; time: number }[] = [];
    let next = -Infinity;
    for (const frame of this.source.framesBetween(request.from, request.to)) {
      if (frame.time < next - 1e-6) {
        continue;
      }
      frames.push(frame);
      next = Math.max(next, frame.time - 1 / CLIP_FPS) + 1 / CLIP_FPS;
    }
    if (frames.length < MIN_FRAMES) {
      return Promise.resolve(null);
    }
    const first = frames[0]!.image;
    const width = Math.min(CLIP_WIDTH, first.width);
    const height = Math.round((first.height * width) / first.width);
    const {kind, time, playerId} = request;
    return this.encode(
      frames.map((f) => f.image),
      width,
      height,
    ).then(
      (blobs) => ({
        kind,
        time,
        playerId,
        times: frames.map((f) => f.time),
        frames: blobs,
        width,
        height,
      }),
      () => null,
    );
  }
}

/**
 * Draws every picture into a canvas and has it encoded. The canvas is copied when encoding is
 * asked for, so the buffer may close the pictures right after.
 */
function encodeJpeg(images: ImageBitmap[], width: number, height: number): Promise<Blob[]> {
  if (typeof OffscreenCanvas !== 'undefined') {
    const canvas = new OffscreenCanvas(width, height);
    const ctx = canvas.getContext('2d')!;
    return Promise.all(
      images.map((image) => {
        ctx.drawImage(image, 0, 0, width, height);
        return canvas.convertToBlob({type: 'image/jpeg', quality: JPEG_QUALITY});
      }),
    );
  }
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d')!;
  return Promise.all(
    images.map((image) => {
      ctx.drawImage(image, 0, 0, width, height);
      return new Promise<Blob>((resolve, reject) =>
                                 canvas.toBlob((blob) => (blob ? resolve(blob) : reject()), 'image/jpeg', JPEG_QUALITY),
      );
    }),
  );
}
