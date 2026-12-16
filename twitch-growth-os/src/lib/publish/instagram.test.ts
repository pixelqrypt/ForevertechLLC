import { describe, expect, it } from 'vitest';
import {
  INSTAGRAM_CUT_MS,
  INSTAGRAM_TIME_STEP_MS,
  instagramCutId,
  instagramWindow,
  quantizeInstagramMs,
} from './instagram';

describe('Instagram cut window', () => {
  it('takes the last 59.0 seconds of an 81 second clip', () => {
    expect(instagramWindow(81_300)).toEqual({
      startMs: 22_300,
      endMs: 81_300,
      durationMs: 59_000,
      trimmedStart: true,
    });
  });

  it('never makes a cut longer than 60 seconds', () => {
    for (const ms of [59_900, 60_000, 63_000, 81_357, 600_000]) {
      expect(instagramWindow(ms).durationMs).toBeLessThanOrEqual(INSTAGRAM_CUT_MS);
      expect(instagramWindow(ms).durationMs).toBeLessThanOrEqual(60_000);
    }
  });

  it('measures the cut on the 0.1 second grid', () => {
    expect(quantizeInstagramMs(81_357)).toBe(81_300);
    expect(instagramWindow(81_357).durationMs % INSTAGRAM_TIME_STEP_MS).toBe(0);
  });

  it('keeps a short clip whole when it is already under 59 seconds', () => {
    expect(instagramWindow(30_000)).toEqual({
      startMs: 0,
      endMs: 30_000,
      durationMs: 30_000,
      trimmedStart: false,
    });
  });

  it('rounds an unknown or broken length to zero', () => {
    expect(instagramWindow(0).durationMs).toBe(0);
    expect(instagramWindow(Number.NaN).durationMs).toBe(0);
    expect(instagramWindow(-5_000).durationMs).toBe(0);
  });

  it('names the Instagram copy after its source clip', () => {
    expect(instagramCutId('clip-7')).toBe('clip-7-ig59');
  });
});
