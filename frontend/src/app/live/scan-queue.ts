/**
 * A restored example gallery can open many long recordings at once. Let two
 * tabs scan in the background. A file explicitly opened by the user, and a
 * waiting example the user starts playing, need not wait for unrelated tabs.
 * Closing the tab also releases browser-owned locks.
 */
export function queueExampleScan(start: () => void): () => void {
  const waiting = new AbortController();
  let active = true;
  let release: (() => void) | undefined;
  const claim = () => {
    if (!active || waiting.signal.aborted) return;
    waiting.abort();
    return new Promise<void>((resolve) => {
      release = resolve;
      start();
    });
  };
  for (const slot of [1, 2]) {
    navigator.locks.request('foosball-video-' + slot, {signal: waiting.signal}, claim).catch(() => {
      // Storage policies can deny the lock API. Only a genuine denial
      // needs a fallback. The losing request is deliberately aborted.
      if (active && !waiting.signal.aborted) {
        waiting.abort();
        start();
      }
    });
  }
  return () => {
    active = false;
    waiting.abort();
    release?.();
  };
}
