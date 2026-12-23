import type {TableNet} from './table-net';
import {NET_SIZE} from './table-net';

/** A slow connection must not hold up the first calibration, the network can join later (ms). */
const MAX_WAIT = 8000;

let net: TableNet | null = null;
let loading: Promise<void> | null = null;

/**
 * The table network once it has loaded, null before that. The first call starts loading it: model
 * and runtime are some 3 MB, which the service worker keeps for the next visit.
 */
export function tableNet(): TableNet | null {
  loading ??= load().catch((problem) => {
    console.warn('Tischmodell nicht verfügbar', problem);
    // Perhaps offline. Try again with the next question.
    loading = null;
  });
  return net;
}

/** Waits for the network. Null if it cannot be loaded or takes too long. */
export async function loadTableNet(): Promise<TableNet | null> {
  tableNet();
  await Promise.race([loading, new Promise((resolve) => setTimeout(resolve, MAX_WAIT))]);
  return net;
}

async function load(): Promise<void> {
  const ort = await import('onnxruntime-web/wasm');
  // More threads need response headers for cross-origin isolation, and one takes some 20 ms.
  ort.env.wasm.numThreads = 1;
  ort.env.wasm.wasmPaths = {wasm: location.origin + '/ort/ort-wasm-simd-threaded.wasm'};
  const session = await ort.InferenceSession.create(location.origin + '/models/tischmodell.onnx');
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
