/**
 * The live clipper's heartbeat, built to survive a background tab.
 *
 * A hidden tab clamps `setInterval` to about once a minute (Chrome's intensive
 * throttling) and some builds stop page timers completely, which silently froze
 * loudness detection and buffer rotation while the user was playing in another
 * window. Media events are not clamped, so the clipper nudges this heartbeat
 * from every `MediaRecorder` chunk, and a small worker timer backs the page
 * timer up. The gap guard keeps a nudge and a timer tick from double-running.
 */

export interface LiveTicker {
  /** Run a tick now if the gap guard allows it (called per recorder chunk). */
  nudge(): void;
  stop(): void;
}

export interface LiveTickerOptions {
  everyMs: number;
  onTick: () => void;
  /** Smallest gap between two ticks. */
  minGapMs?: number;
}

const DEFAULT_MIN_GAP_MS = 250;

/** A worker timer keeps running when the page's own timer is clamped. */
const WORKER_SOURCE = `
let timer = null;
self.onmessage = (event) => {
  const everyMs = event.data;
  if (timer !== null) clearInterval(timer);
  timer = setInterval(() => self.postMessage(0), everyMs);
};
`;

export function startLiveTicker(options: LiveTickerOptions): LiveTicker {
  const { everyMs, onTick } = options;
  const minGapMs = options.minGapMs ?? DEFAULT_MIN_GAP_MS;
  let lastTickAt = Number.NEGATIVE_INFINITY;
  let stopped = false;

  const fire = (force = false): void => {
    if (stopped) return;
    const now = Date.now();
    if (!force && now - lastTickAt < minGapMs) return;
    lastTickAt = now;
    try {
      onTick();
    } catch {
      // One bad tick must not take the heartbeat down with it.
    }
  };

  const timer = setInterval(() => fire(), everyMs);

  const doc = typeof document === 'undefined' ? null : document;
  const onVisible = (): void => {
    if (doc && !doc.hidden) fire(true);
  };
  doc?.addEventListener('visibilitychange', onVisible);

  let worker: Worker | null = null;
  let workerUrl: string | null = null;
  try {
    if (typeof Worker !== 'undefined' && typeof URL.createObjectURL === 'function') {
      workerUrl = URL.createObjectURL(new Blob([WORKER_SOURCE], { type: 'text/javascript' }));
      worker = new Worker(workerUrl);
      worker.onmessage = () => fire();
      worker.postMessage(everyMs);
    }
  } catch {
    // No worker on this browser: the page timer and chunk nudges still run.
    worker = null;
  }

  return {
    nudge: () => fire(),
    stop: () => {
      stopped = true;
      clearInterval(timer);
      doc?.removeEventListener('visibilitychange', onVisible);
      if (worker) {
        worker.onmessage = null;
        worker.terminate();
        worker = null;
      }
      if (workerUrl) {
        URL.revokeObjectURL(workerUrl);
        workerUrl = null;
      }
    },
  };
}
