import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { startLiveTicker } from './ticker';

beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(() => {
  vi.useRealTimers();
});

describe('startLiveTicker', () => {
  it('ticks on its interval and stops when asked', () => {
    const onTick = vi.fn();
    const ticker = startLiveTicker({ everyMs: 1_000, onTick });

    vi.advanceTimersByTime(3_000);
    expect(onTick).toHaveBeenCalledTimes(3);

    ticker.stop();
    vi.advanceTimersByTime(5_000);
    expect(onTick).toHaveBeenCalledTimes(3);
  });

  it('lets a recorder chunk nudge a tick between timer ticks', () => {
    const onTick = vi.fn();
    // A minute-long interval stands in for a clamped background timer.
    const ticker = startLiveTicker({ everyMs: 60_000, onTick });

    ticker.nudge();
    expect(onTick).toHaveBeenCalledTimes(1);

    // Inside the gap guard: dropped, so chunk plus timer do not double-run.
    ticker.nudge();
    expect(onTick).toHaveBeenCalledTimes(1);

    vi.advanceTimersByTime(300);
    ticker.nudge();
    expect(onTick).toHaveBeenCalledTimes(2);

    ticker.stop();
  });

  it('keeps beating when a tick throws', () => {
    let calls = 0;
    const ticker = startLiveTicker({
      everyMs: 1_000,
      onTick: () => {
        calls += 1;
        throw new Error('analyser gone');
      },
    });

    expect(() => vi.advanceTimersByTime(2_000)).not.toThrow();
    expect(calls).toBe(2);
    ticker.stop();
  });
});
