/**
 * Exact cut window for an Instagram Reel made from a longer clip.
 *
 * Instagram Reels takes 3 to 60 seconds. Browser and container timing can add
 * a few milliseconds, so a Reel made here is 59.0 seconds at most. The window
 * is measured on a 100 ms grid, and FFmpeg gets those exact milliseconds with
 * -ss and -t. No random or quantum step is involved: a video cut is exact when
 * its timestamps are exact.
 */
export const INSTAGRAM_MAX_SECONDS = 60;
export const INSTAGRAM_MIN_SECONDS = 3;
export const INSTAGRAM_CUT_MS = 59_000;
export const INSTAGRAM_TIME_STEP_MS = 100;

export interface InstagramWindow {
  startMs: number;
  endMs: number;
  /** Always <= INSTAGRAM_CUT_MS. */
  durationMs: number;
  /** True when the cut drops the first part of the source clip. */
  trimmedStart: boolean;
}

/** Floor to the 0.1 s grid, so a cut never asks past the end of the source. */
export function quantizeInstagramMs(ms: number): number {
  if (!Number.isFinite(ms) || ms <= 0) return 0;
  return Math.floor(ms / INSTAGRAM_TIME_STEP_MS) * INSTAGRAM_TIME_STEP_MS;
}

/**
 * The last 59 s of a long clip, or the whole clip when it is already short.
 * The trigger or loud moment of a live clip sits near its end, so the tail is
 * kept and the earlier part is dropped.
 */
export function instagramWindow(
  sourceDurationMs: number,
  targetMs = INSTAGRAM_CUT_MS,
): InstagramWindow {
  const cap = Math.max(
    INSTAGRAM_MIN_SECONDS * 1_000,
    Math.min(INSTAGRAM_CUT_MS, quantizeInstagramMs(targetMs)),
  );
  const duration = quantizeInstagramMs(sourceDurationMs);
  if (duration <= cap) {
    return {
      startMs: 0,
      endMs: duration,
      durationMs: duration,
      trimmedStart: false,
    };
  }
  const endMs = duration;
  const startMs = endMs - cap;
  return {
    startMs,
    endMs,
    durationMs: endMs - startMs,
    trimmedStart: true,
  };
}

/** The id of the Instagram-only copy made from a pool clip. */
export function instagramCutId(sourceId: string): string {
  return `${sourceId}-ig${INSTAGRAM_CUT_MS / 1000}`;
}
