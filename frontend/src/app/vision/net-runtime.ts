import {PATCH} from './ball-net';
import type {Helpers} from './camera-analyzer';
import {GRIP_SIZE} from './grip-net';
import {FEATURES, PLACES} from './hidden-ball';
import {NET_SIZE, type TableNet} from './table-net';

/** Browser storage of the networks. It only exists once the user has agreed to the download. */
const STORE = 'tischmodell';
/** A new model needs a new number. Devices with an older one then fetch it by themselves. */
const MODEL = '/models/tischmodell.onnx?v=2';
/** ONNX Runtime Web in the version of `package.json`, see `pack-runtime.mjs`. */
const RUNTIME = '/ort/runtime.bin?v=1.31.1';
const TABLE = [MODEL, RUNTIME];
/**
 * Small networks that came later. Whoever has the table network only is asked again. A new number
 * works like the one of the model above.
 */
const HELPERS = {
  hidden: '/models/verdeckt.onnx?v=1',
  ball: '/models/ball.onnx?v=2',
  grip: '/models/griff.onnx?v=1',
};
export type HelperName = keyof typeof HELPERS;
/** Sizes of the downloads. */
export const NET_BYTES = 4_400_000;
export const HELPER_BYTES = 564_000;
/** A slow connection must not hold up the first calibration, the network can join later (ms). */
const MAX_WAIT = 8000;
/** Wait before another try after a failure, the live picture asks several times a second (ms). */
const RETRY = 10_000;

/** Which of the small networks may run. */
export interface HelperChoice {
  /** `auto` leaves out the costly ones while the device is too slow. */
  mode: 'off' | 'auto' | 'all';
  /** Switched off one by one. */
  off: readonly HelperName[];
}

let net: TableNet | null = null;
let loading: Promise<unknown> | null = null;
const helpers: Helpers = {};
let loadingHelpers: Promise<unknown> | null = null;

/** Browsers offer no storage without a secure connection. */
export async function netInstalled(): Promise<boolean> {
  if (typeof caches === 'undefined' || !(await caches.has(STORE))) return false;
  // Another tab or worker may still be writing the files.
  return (await (await caches.open(STORE)).keys()).length > 1;
}

/** In whatever version. */
export async function helpersInstalled(): Promise<boolean> {
  if (!(await netInstalled())) return false;
  const store = await caches.open(STORE);
  const files = await Promise.all(
    Object.values(HELPERS).map((url) => store.match(url, {ignoreSearch: true})),
  );
  return files.every(Boolean);
}

const stored = async (url: string) => (await caches.open(STORE)).match(url);

/** Downloads everything this device does not have yet. */
export async function installNet(onProgress?: (share: number) => void): Promise<void> {
  const size = (await netInstalled()) ? HELPER_BYTES : NET_BYTES + HELPER_BYTES;
  await download([...TABLE, ...Object.values(HELPERS)], size, onProgress);
}

/** Nothing is kept unless all files are complete. */
async function download(
  urls: string[],
  size: number,
  onProgress?: (share: number) => void,
): Promise<void> {
  let loaded = 0;
  const present = (await netInstalled()) ? await Promise.all(urls.map(stored)) : [];
  const files = await Promise.all(
    urls
      .filter((_, i) => !present[i])
      .map(async (url) => {
        const response = await fetch(url);
        // The server answers unknown addresses with the start page.
        if (!response.ok || response.headers.get('content-type')?.startsWith('text/html'))
          throw new Error(url + ' is missing');
        const counted = response.body!.pipeThrough(
          new TransformStream<Uint8Array<ArrayBuffer>, Uint8Array<ArrayBuffer>>({
            transform(part, out) {
              loaded += part.length;
              onProgress?.(Math.min(1, loaded / size));
              out.enqueue(part);
            },
          }),
        );
        return [url, await new Response(counted).arrayBuffer()] as const;
      }),
  );
  const store = await caches.open(STORE);
  await Promise.all(files.map(([url, file]) => store.put(url, new Response(file))));
  // Older versions go. Where the new one is not here yet, the old one shows that the user agreed.
  const known = [...TABLE, ...Object.values(HELPERS)];
  const missing = known.filter((url) => !urls.includes(url));
  const address = (url: string) => new URL(url, location.href);
  for (const old of await store.keys())
    if (
      !known.some((url) => address(url).href === old.url) &&
      !missing.some((url) => address(url).pathname === address(old.url).pathname)
    )
      await store.delete(old);
}

/** Frees the storage. Pages that are open keep using the network until they are reloaded. */
export async function removeNet(): Promise<void> {
  await caches.delete(STORE);
}

/**
 * The table network once it has loaded, null before that and without the consent of the user. The
 * first call starts loading it.
 */
export function tableNet(): TableNet | null {
  if (!net)
    loading ??= load().then(
      // Without the network: not downloaded yet. The next question looks again.
      () => (loading = null),
      (problem) => {
        console.warn('Tischmodell nicht verfügbar', problem);
        setTimeout(() => (loading = null), RETRY);
      },
    );
  return net;
}

/** Waits for the network. Null if it is not on this device or takes too long. */
export async function loadTableNet(): Promise<TableNet | null> {
  tableNet();
  await Promise.race([loading, new Promise((resolve) => setTimeout(resolve, MAX_WAIT))]);
  return net;
}

/** The runtime does one picture at a time. */
let turn: Promise<unknown> = Promise.resolve();
function inTurn<T>(job: () => Promise<T>): Promise<T> {
  const answer = turn.then(job);
  turn = answer.catch(() => undefined);
  return answer;
}

let runtime: Promise<typeof import('onnxruntime-web/wasm')> | null = null;
/** Null for a file that is not on this device. */
async function open(url: string) {
  const model = await stored(url);
  if (!model) return null;
  runtime ??= import('onnxruntime-web/wasm').then(async (ort) => {
    // More threads need response headers for cross-origin isolation, and one is fast enough.
    ort.env.wasm.numThreads = 1;
    ort.env.wasm.wasmBinary = await new Response(
      (await stored(RUNTIME))!.body!.pipeThrough(new DecompressionStream('gzip')),
    ).arrayBuffer();
    return ort;
  });
  runtime.catch(() => (runtime = null));
  const ort = await runtime;
  const session = await ort.InferenceSession.create(await model.arrayBuffer());
  type Input = Record<string, [Float32Array, number[]]>;
  return (input: Input) =>
    inTurn(async () => {
      const tensors = Object.entries(input).map(
        ([name, [data, shape]]) => [name, new ort.Tensor('float32', data, shape)] as const,
      );
      const output = await session.run(Object.fromEntries(tensors));
      return (name: string) => output[name]!.data as Float32Array;
    });
}

async function load(): Promise<void> {
  if (!(await netInstalled())) return;
  await download(TABLE, NET_BYTES);
  const run = (await open(MODEL))!;
  net = async (input) => {
    const out = await run({image: [input, [1, 3, NET_SIZE.height, NET_SIZE.width]]});
    return {heat: out('heat'), num: out('num')};
  };
}

async function loadHelpers(): Promise<void> {
  if (!(await helpersInstalled())) return;
  await download(Object.values(HELPERS), HELPER_BYTES);
  const [hidden, ball, grip] = await Promise.all(
    [HELPERS.hidden, HELPERS.ball, HELPERS.grip].map(open),
  );
  helpers.hidden = async (features, used) => {
    const out = await hidden!({
      features: [features, [1, PLACES, FEATURES]],
      used: [used, [1, PLACES]],
    });
    return {score: out('score'), shift: out('shift')};
  };
  helpers.ball = async (patch) => {
    const out = await ball!({patch: [patch, [1, 4, PATCH, PATCH]]});
    return {heat: out('heat'), none: out('none')};
  };
  helpers.grip = async (section) => {
    const out = await grip!({section: [section, [1, 3, GRIP_SIZE.height, GRIP_SIZE.width]]});
    return out('grip');
  };
}

/** Above this time per picture (ms) `auto` leaves a network out, the costliest one first. */
const TOO_SLOW: Partial<Record<HelperName, number>> = {ball: 33, grip: 28};

export function allowed(name: HelperName, {mode, off}: HelperChoice, pace: number): boolean {
  if (mode === 'off' || off.includes(name)) return false;
  return mode === 'all' || pace < (TOO_SLOW[name] ?? Infinity);
}

/**
 * The small networks that are loaded and may run. The first call starts loading them.
 * @param pace mean time per picture (ms)
 */
export function helperNets(choice: HelperChoice, pace: number): Helpers {
  if (choice.mode === 'off') return {};
  if (!helpers.hidden)
    loadingHelpers ??= loadHelpers().then(
      () => (loadingHelpers = null),
      (problem) => {
        console.warn('Zusatznetze nicht verfügbar', problem);
        setTimeout(() => (loadingHelpers = null), RETRY);
      },
    );
  return Object.fromEntries(
    Object.entries(helpers).filter(([name]) => allowed(name as HelperName, choice, pace)),
  );
}

/** Waits until the small networks are ready or known to be missing. */
export async function loadHelperNets(choice: HelperChoice): Promise<void> {
  helperNets(choice, 0);
  await Promise.race([loadingHelpers, new Promise((resolve) => setTimeout(resolve, MAX_WAIT))]);
}
