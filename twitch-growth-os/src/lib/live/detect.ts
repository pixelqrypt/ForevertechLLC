/**
 * Loud-moment detection for a live capture.
 *
 * The stream is sampled ~5 times a second from the captured audio and turned
 * into a dB level. A moment opens when the level rises clearly above the recent
 * baseline (median of the last 30 s), and closes after the level has been back
 * near that baseline for a moment. That is the same loudness idea AutoClip uses
 * on a file — it does not recognise speech, kills or "clutch" plays, and the UI
 * never claims otherwise.
 *
 * Pure and time-injected: every sample carries its own timestamp, so the whole
 * detector is unit-testable without audio.
 */

export interface ClipWindow {
  startMs: number;
  endMs: number;
}

export interface LiveMoment extends ClipWindow {
  /** Loudest sample in the moment, dB. */
  peakDb: number;
  /** Median level the loudness was measured against, dB. */
  baselineDb: number;
}

export interface SpikeDetectorOptions {
  /** How much louder than the baseline counts as a moment, in dB. */
  thresholdDb?: number;
  /** Absolute floor: a quiet room never triggers on its own noise. */
  floorDb?: number;
  /** Quiet lead-in kept before the loud start. */
  leadMs?: number;
  /** Extra tail kept after the level drops. */
  tailMs?: number;
  /** How long the level must stay down before a moment closes. */
  dropMs?: number;
  /** Minimum gap between two moments. */
  cooldownMs?: number;
  /** Hard cap on a single moment. */
  maxMs?: number;
  /** Baseline window. */
  baselineMs?: number;
  /** Samples needed before the baseline is trusted. */
  minSamples?: number;
  /** Shorter moments are not worth a clip. */
  minMs?: number;
}

const DEFAULTS: Required<SpikeDetectorOptions> = {
  thresholdDb: 9,
  floorDb: -38,
  leadMs: 8_000,
  tailMs: 2_000,
  dropMs: 1_500,
  cooldownMs: 15_000,
  maxMs: 60_000,
  baselineMs: 30_000,
  minSamples: 10,
  minMs: 3_000,
};

export function median(values: number[]): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 0 ? (sorted[middle - 1] + sorted[middle]) / 2 : sorted[middle];
}

function round1(value: number): number {
  return Math.round(value * 10) / 10;
}

export class SpikeDetector {
  private readonly options: Required<SpikeDetectorOptions>;
  private history: { atMs: number; db: number }[] = [];
  private open = false;
  private startMs = 0;
  private peakDb = -100;
  private quietSince: number | null = null;
  private lastEmitMs = Number.NEGATIVE_INFINITY;

  constructor(options: SpikeDetectorOptions = {}) {
    this.options = { ...DEFAULTS, ...options };
  }

  /** True while a moment is building — used to avoid restarting the buffer. */
  get isOpen(): boolean {
    return this.open;
  }

  reset(): void {
    this.history = [];
    this.open = false;
    this.startMs = 0;
    this.peakDb = -100;
    this.quietSince = null;
    this.lastEmitMs = Number.NEGATIVE_INFINITY;
  }

  /**
   * Feed one level sample. Returns a finished moment when one closes, else null.
   * Timestamps are milliseconds from any fixed origin (epoch time works).
   */
  push(db: number, atMs: number): LiveMoment | null {
    const o = this.options;
    this.history.push({ atMs, db });
    const cutoff = atMs - o.baselineMs;
    while (this.history.length > 0 && this.history[0].atMs < cutoff) this.history.shift();
    if (this.history.length < o.minSamples) return null;

    const baseline = median(this.history.map((sample) => sample.db));
    const loud = db >= Math.max(baseline + o.thresholdDb, o.floorDb);

    if (!this.open) {
      if (!loud) return null;
      if (atMs - this.lastEmitMs < o.cooldownMs) return null;
      this.open = true;
      this.startMs = atMs;
      this.peakDb = db;
      this.quietSince = null;
      return null;
    }

    this.peakDb = Math.max(this.peakDb, db);
    if (loud) {
      this.quietSince = null;
    } else if (this.quietSince === null) {
      this.quietSince = atMs;
    }

    const capped = atMs - this.startMs >= o.maxMs;
    const dropped = this.quietSince !== null && atMs - this.quietSince >= o.dropMs;
    if (!capped && !dropped) return null;

    const endMs = capped
      ? this.startMs + o.maxMs
      : Math.min(atMs + o.tailMs, this.startMs + o.maxMs);
    const moment: LiveMoment = {
      startMs: Math.max(0, this.startMs - o.leadMs),
      endMs,
      peakDb: round1(this.peakDb),
      baselineDb: round1(baseline),
    };

    this.open = false;
    this.quietSince = null;
    this.lastEmitMs = atMs;

    return moment.endMs - moment.startMs >= o.minMs ? moment : null;
  }
}
