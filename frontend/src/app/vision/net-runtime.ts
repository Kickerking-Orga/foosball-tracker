import {NET_SIZE, type TableNet} from './table-net';

/** Browser storage of the network. It only exists once the user has agreed to the download. */
const STORE = 'tischmodell';
/** A new model needs a new number. Devices with an older one then fetch it by themselves. */
const MODEL = '/models/tischmodell.onnx?v=2';
/** ONNX Runtime Web in the version of `package.json`, see `pack-runtime.mjs`. */
const RUNTIME = '/ort/runtime.bin?v=1.31.1';
/** Both files together. */
export const NET_BYTES = 4_400_000;
/** A slow connection must not hold up the first calibration, the network can join later (ms). */
const MAX_WAIT = 8000;
/** Wait before another try after a failure, the live picture asks several times a second (ms). */
const RETRY = 10_000;

let net: TableNet | null = null;
let loading: Promise<unknown> | null = null;

/** Browsers offer no storage without a secure connection. */
export async function netInstalled(): Promise<boolean> {
  if (typeof caches === 'undefined' || !(await caches.has(STORE))) return false;
  // Another tab or worker may still be writing the files.
  return (await (await caches.open(STORE)).keys()).length > 1;
}

/** Downloads model and runtime. Nothing is kept unless both are complete. */
export async function installNet(onProgress?: (share: number) => void): Promise<void> {
  let loaded = 0;
  const files = await Promise.all(
    [MODEL, RUNTIME].map(async (url) => {
      const response = await fetch(url);
      // The server answers unknown addresses with the start page.
      if (!response.ok || response.headers.get('content-type')?.startsWith('text/html'))
        throw new Error(url + ' is missing');
      const counted = response.body!.pipeThrough(
        new TransformStream<Uint8Array<ArrayBuffer>, Uint8Array<ArrayBuffer>>({
          transform(part, out) {
            loaded += part.length;
            onProgress?.(Math.min(1, loaded / NET_BYTES));
            out.enqueue(part);
          },
        }),
      );
      return [url, await new Response(counted).arrayBuffer()] as const;
    }),
  );
  await caches.delete(STORE);
  const store = await caches.open(STORE);
  await Promise.all(files.map(([url, file]) => store.put(url, new Response(file))));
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

async function load(): Promise<void> {
  if (!(await netInstalled())) return;
  const stored = async (url: string) => (await caches.open(STORE)).match(url);
  if (!(await stored(MODEL)) || !(await stored(RUNTIME))) await installNet();
  const [model, runtime] = [(await stored(MODEL))!, (await stored(RUNTIME))!];
  const ort = await import('onnxruntime-web/wasm');
  // More threads need response headers for cross-origin isolation, and one is fast enough.
  ort.env.wasm.numThreads = 1;
  ort.env.wasm.wasmBinary = await new Response(
    runtime.body!.pipeThrough(new DecompressionStream('gzip')),
  ).arrayBuffer();
  const session = await ort.InferenceSession.create(await model.arrayBuffer());
  // The runtime does one picture at a time.
  let turn: Promise<unknown> = Promise.resolve();
  net = (input) => {
    const answer = turn.then(async () => {
      const image = new ort.Tensor('float32', input, [1, 3, NET_SIZE.height, NET_SIZE.width]);
      const {heat, num} = await session.run({image});
      return {heat: heat!.data as Float32Array, num: num!.data as Float32Array};
    });
    turn = answer.catch(() => undefined);
    return answer;
  };
}
