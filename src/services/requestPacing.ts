export const FREE_API_PAUSE_SECONDS = 65;

function delay(ms: number, signal?: AbortSignal): Promise<void> {
  signal?.throwIfAborted();
  return new Promise((resolve, reject) => {
    const abort = () => { clearTimeout(timer); reject(signal?.reason || new DOMException('Cancelado', 'AbortError')); };
    const timer = setTimeout(() => { signal?.removeEventListener('abort', abort); resolve(); }, ms);
    signal?.addEventListener('abort', abort, { once: true });
  });
}

/** Server-side queue protects requests from multiple tabs as well as manual retries. */
export function createRequestGate(
  intervalMs = FREE_API_PAUSE_SECONDS * 1000,
  now: () => number = Date.now,
  sleep: (ms: number, signal?: AbortSignal) => Promise<void> = delay,
) {
  let nextStart = 0;
  let tail = Promise.resolve();
  return async (signal?: AbortSignal): Promise<void> => {
    const prior = tail;
    let release!: () => void;
    tail = new Promise<void>(resolve => { release = resolve; });
    try {
      await prior;
      signal?.throwIfAborted();
      const remaining = Math.max(0, nextStart - now());
      if (remaining > 0) await sleep(remaining, signal);
      signal?.throwIfAborted();
      nextStart = now() + intervalMs;
    } finally { release(); }
  };
}
