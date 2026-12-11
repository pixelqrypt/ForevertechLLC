import { describe, expect, it } from 'vitest';
import { inWindow, pickInWindow } from './window';
import type { AutoClipCandidate } from './types';

function moment(id: string, startMinute: number, score: number): AutoClipCandidate {
  const startMs = startMinute * 60_000;
  return { id, startMs, endMs: startMs + 30_000, score, reason: 'loud stretch' };
}

describe('time window', () => {
  const moments = [
    moment('a', 5, 90),
    moment('b', 20, 70),
    moment('c', 35, 95),
    moment('d', 50, 60),
    moment('e', 65, 99),
  ];

  it('keeps only moments that start inside the window', () => {
    const inside = inWindow(moments, { startMs: 0, endMs: 60 * 60_000, count: 12 });
    expect(inside.map((candidate) => candidate.id)).toEqual(['a', 'b', 'c', 'd']);
  });

  it('keeps every moment when the window holds fewer than asked', () => {
    const pick = pickInWindow(moments, { startMs: 0, endMs: 40 * 60_000, count: 12 });
    expect(pick.ids).toEqual(['a', 'b', 'c']);
    expect(pick.note).toContain('nothing had to be dropped');
  });

  it('picks the strongest moments when the window holds too many', () => {
    const pick = pickInWindow(moments, { startMs: 0, endMs: 60 * 60_000, count: 2 });
    expect(pick.ids).toHaveLength(2);
    // c (95) and a (90) are the two strongest inside the first hour.
    expect(new Set(pick.ids)).toEqual(new Set(['a', 'c']));
    expect(pick.note).toContain('Solved with');
  });

  it('returns the picks in stream order', () => {
    const pick = pickInWindow(moments, { startMs: 0, endMs: 60 * 60_000, count: 2 });
    expect(pick.ids).toEqual([...pick.ids].sort());
  });

  it('says when the window holds nothing', () => {
    const pick = pickInWindow(moments, { startMs: 90 * 60_000, endMs: 120 * 60_000, count: 12 });
    expect(pick.ids).toEqual([]);
    expect(pick.method).toBe('none');
    expect(pick.note).toContain('No found moment');
  });

  it('reads a backwards window as the same slice', () => {
    const pick = pickInWindow(moments, { startMs: 60 * 60_000, endMs: 0, count: 12 });
    expect(pick.ids).toEqual(['a', 'b', 'c', 'd']);
  });
});
