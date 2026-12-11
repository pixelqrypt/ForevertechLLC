import { describe, expect, it } from 'vitest';
import {
  capLines,
  filterByRoom,
  notePost,
  PLATFORM_CAPS,
  readPostLedger,
  roomFor,
} from './limits';

function memoryStore() {
  const rows = new Map<string, string>();
  return {
    getItem: (key: string) => rows.get(key) ?? null,
    setItem: (key: string, value: string) => {
      rows.set(key, value);
    },
  };
}

const HOUR = 60 * 60 * 1000;

describe('platform posting caps', () => {
  it('holds the documented caps and no invented ones', () => {
    expect(PLATFORM_CAPS.youtube?.cap).toBe(100);
    expect(PLATFORM_CAPS.instagram?.cap).toBe(50);
    expect(PLATFORM_CAPS.facebook).toBeUndefined();
    expect(PLATFORM_CAPS.tiktok).toBeUndefined();
  });

  it('counts only posts inside the window', () => {
    const store = memoryStore();
    const now = Date.now();
    notePost('instagram', now - 2 * HOUR, store);
    notePost('instagram', now - 30 * HOUR, store);
    notePost('youtube', now - HOUR, store);

    // The ledger keeps a week; the 24-hour window is what the cap counts.
    expect(readPostLedger(store, now).filter((row) => row.platform === 'instagram')).toHaveLength(2);
    const room = roomFor('instagram', now, store);
    expect(room).toMatchObject({ cap: 50, used: 1, left: 49, nextAt: null });
  });

  it('says when room opens once the cap is used', () => {
    const store = memoryStore();
    const now = Date.now();
    for (let index = 0; index < 50; index += 1) {
      notePost('instagram', now - index * 60_000, store);
    }
    const room = roomFor('instagram', now, store);
    expect(room.left).toBe(0);
    expect(room.nextAt).not.toBeNull();
    expect(room.nextAt!).toBeGreaterThan(now);
  });

  it('refuses a full platform and keeps the rest', () => {
    const store = memoryStore();
    const now = Date.now();
    for (let index = 0; index < 100; index += 1) {
      notePost('youtube', now - index * 60_000, store);
    }
    const { allowed, refused } = filterByRoom(['youtube', 'facebook'], now, store);
    expect(allowed).toEqual(['facebook']);
    expect(refused).toHaveLength(1);
    expect(refused[0].platform).toBe('youtube');
    expect(refused[0].message).toContain('100 uploads a day');
    expect(refused[0].message).toContain('room opens at');
  });

  it('has no cap for a platform that publishes none', () => {
    const store = memoryStore();
    const room = roomFor('tiktok', Date.now(), store);
    expect(room).toMatchObject({ cap: null, left: null });
    expect(capLines(['tiktok'])[0]).toContain('no published daily cap');
  });
});
