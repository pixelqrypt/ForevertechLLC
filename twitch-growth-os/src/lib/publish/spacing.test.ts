import { describe, expect, it } from 'vitest';
import {
  dayKey,
  formatSlotTime,
  paceSummary,
  PACE_KEY,
  readPace,
  reserveSlot,
  resetPace,
  clampLimits,
} from './spacing';

function fakeStore(): Pick<Storage, 'getItem' | 'setItem'> {
  const map = new Map<string, string>();
  return {
    getItem: (key: string) => map.get(key) ?? null,
    setItem: (key: string, value: string) => {
      map.set(key, value);
    },
  };
}

const NOON = new Date(2026, 0, 5, 12, 0, 0).getTime();
const LIMITS = { gapMinutes: 20, perDay: 6 };

describe('reserveSlot', () => {
  it('gives the first clip now and the next one a full gap later', () => {
    const store = fakeStore();
    const first = reserveSlot(LIMITS, NOON, store);
    const second = reserveSlot(LIMITS, NOON, store);
    const third = reserveSlot(LIMITS, NOON, store);

    expect(first).toEqual({ ok: true, at: NOON });
    expect(second).toEqual({ ok: true, at: NOON + 20 * 60_000 });
    expect(third).toEqual({ ok: true, at: NOON + 40 * 60_000 });
  });

  it('keeps the gap after a reload, because the last slot is stored', () => {
    const store = fakeStore();
    reserveSlot(LIMITS, NOON, store);
    const later = reserveSlot(LIMITS, NOON + 60_000, store);
    expect(later.ok).toBe(true);
    if (later.ok) expect(later.at).toBe(NOON + 20 * 60_000);
  });

  it('stops at the day limit with a message and takes no slot', () => {
    const store = fakeStore();
    const tight = { gapMinutes: 5, perDay: 2 };
    expect(reserveSlot(tight, NOON, store).ok).toBe(true);
    expect(reserveSlot(tight, NOON, store).ok).toBe(true);

    const blocked = reserveSlot(tight, NOON, store);
    expect(blocked.ok).toBe(false);
    if (!blocked.ok) expect(blocked.message).toMatch(/today's 2 clips/);

    // Still two used, so nothing was recorded for the refused clip.
    expect(paceSummary(tight, NOON, store).used).toBe(2);
  });

  it('starts the count again on a new day but keeps the gap', () => {
    const store = fakeStore();
    const yesterday = new Date(2026, 0, 4, 23, 50, 0).getTime();
    store.setItem(PACE_KEY, JSON.stringify({ day: dayKey(yesterday), count: 6, lastAt: yesterday }));

    expect(readPace(NOON, store).count).toBe(0);

    const slot = reserveSlot(LIMITS, NOON, store);
    expect(slot.ok).toBe(true);
    expect(paceSummary(LIMITS, NOON, store).used).toBe(1);
  });

  it('reads a broken record as a clean day', () => {
    const store = fakeStore();
    store.setItem(PACE_KEY, '{not json');
    expect(readPace(NOON, store)).toEqual({ day: dayKey(NOON), count: 0, lastAt: 0 });
  });

  it('allows a gap of zero and never a limit below one', () => {
    const store = fakeStore();
    expect(clampLimits({ gapMinutes: -5, perDay: 0 })).toEqual({ gapMinutes: 0, perDay: 1 });
    const first = reserveSlot({ gapMinutes: 0, perDay: 1 }, NOON, store);
    const second = reserveSlot({ gapMinutes: 0, perDay: 1 }, NOON, store);
    expect(first.ok).toBe(true);
    expect(second.ok).toBe(false);
  });

  it('clears today\'s count and the wait when reset', () => {
    const store = fakeStore();
    const tight = { gapMinutes: 20, perDay: 1 };
    expect(reserveSlot(tight, NOON, store).ok).toBe(true);
    expect(reserveSlot(tight, NOON, store).ok).toBe(false);

    resetPace(NOON, store);
    expect(paceSummary(tight, NOON, store)).toEqual({ used: 0, limit: 1, nextAt: NOON });
    expect(reserveSlot(tight, NOON, store)).toEqual({ ok: true, at: NOON });
  });

  it('shows how much of today is used and when the next clip may go', () => {
    const store = fakeStore();
    reserveSlot(LIMITS, NOON, store);
    expect(paceSummary(LIMITS, NOON + 60_000, store)).toEqual({
      used: 1,
      limit: 6,
      nextAt: NOON + 20 * 60_000,
    });
  });
});

describe('formatSlotTime', () => {
  it('writes a local clock time', () => {
    expect(formatSlotTime(new Date(2026, 0, 5, 14, 5, 0).getTime())).toBe('14:05');
  });
});
