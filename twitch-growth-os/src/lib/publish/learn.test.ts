import { describe, expect, it } from 'vitest';
import {
  learnedGap,
  learnedSequence,
  learnSummary,
  pickForToday,
  readLearned,
  recordLearned,
} from './learn';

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

describe('learned send answers', () => {
  it('keeps one row per destination and reads the newest first', () => {
    const store = memoryStore();
    recordLearned(
      [
        { platform: 'youtube', ok: true, message: 'Uploaded to YouTube.' },
        { platform: 'instagram', ok: false, message: 'Refused.' },
      ],
      { at: 1_000, seconds: 20 },
      store,
    );
    recordLearned([{ platform: 'facebook', ok: true, message: 'Posted.' }], { at: 2_000 }, store);

    const rows = readLearned(store, 2_000);
    expect(rows.map((row) => row.platform)).toEqual(['facebook', 'youtube', 'instagram']);
    expect(rows[1]).toMatchObject({ ok: true, at: 1_000, seconds: 20 });
  });

  it('counts what each platform answered', () => {
    const store = memoryStore();
    recordLearned([{ platform: 'youtube', ok: true, message: 'ok' }], { at: 1_000 }, store);
    recordLearned([{ platform: 'youtube', ok: true, message: 'ok' }], { at: 2_000 }, store);
    recordLearned([{ platform: 'youtube', ok: false, message: 'no' }], { at: 3_000 }, store);
    recordLearned([{ platform: 'instagram', ok: false, message: 'no' }], { at: 4_000 }, store);

    const summary = learnSummary(4_000, store);
    expect(summary.answers).toBe(4);
    expect(summary.accepted).toBe(2);
    expect(summary.refused).toBe(2);
    expect(summary.learned).toBe(true);
    const youtube = summary.platforms.find((row) => row.platform === 'youtube');
    expect(youtube).toMatchObject({ accepted: 2, refused: 1, rate: 2 / 3, lastOk: false });
    // The platform that took clips is listed before the one that refused.
    expect(summary.platforms[0].platform).toBe('youtube');
  });

  it('learns the best hour and the accepted clip length', () => {
    const store = memoryStore();
    const morning = new Date(2026, 0, 5, 9, 0).getTime();
    const evening = new Date(2026, 0, 5, 21, 0).getTime();
    recordLearned([{ platform: 'youtube', ok: true, message: 'ok' }], { at: morning, seconds: 18 }, store);
    recordLearned([{ platform: 'youtube', ok: true, message: 'ok' }], { at: evening + 1, seconds: 22 }, store);
    recordLearned([{ platform: 'youtube', ok: true, message: 'ok' }], { at: evening + 2, seconds: 24 }, store);

    const summary = learnSummary(evening + 3, store);
    expect(summary.bestHour).toBe(21);
    expect(summary.bestSeconds).toBe(22);
  });

  it('adds a pause for a refusal inside six hours and drops it after', () => {
    const store = memoryStore();
    const now = Date.now();
    recordLearned([{ platform: 'instagram', ok: false, message: 'no' }], { at: now - 2 * HOUR }, store);
    recordLearned([{ platform: 'facebook', ok: false, message: 'no' }], { at: now - 7 * HOUR }, store);
    expect(learnSummary(now, store).pauseMinutes).toBe(10);

    recordLearned([{ platform: 'instagram', ok: false, message: 'no' }], { at: now - HOUR }, store);
    expect(learnSummary(now, store).pauseMinutes).toBe(20);
    expect(learnSummary(now + 5 * HOUR, store).pauseMinutes).toBe(10);
  });

  it('puts a platform that took clips before one with no history, and that one before a refuser', () => {
    const store = memoryStore();
    const now = Date.now();
    recordLearned([{ platform: 'instagram', ok: true, message: 'ok' }], { at: now }, store);
    recordLearned([{ platform: 'tiktok', ok: false, message: 'no' }], { at: now }, store);
    const summary = learnSummary(now, store);

    expect(learnedSequence(['tiktok', 'facebook', 'instagram'], summary)).toEqual([
      'instagram',
      'facebook',
      'tiktok',
    ]);
  });

  it('adds the learned pause to the chosen gap', () => {
    const store = memoryStore();
    recordLearned([{ platform: 'instagram', ok: false, message: 'no' }], { at: Date.now() }, store);
    const gap = learnedGap(20, learnSummary(Date.now(), store));
    expect(gap).toMatchObject({ gapMinutes: 30, extraMinutes: 10 });
    expect(gap.why).toContain('refused');
  });

  it('learns nothing from an empty answer set', () => {
    const store = memoryStore();
    const summary = learnSummary(Date.now(), store);
    expect(summary).toMatchObject({ answers: 0, learned: false, pauseMinutes: 0, bestHour: null });
    expect(summary.note).toContain('No answer');
    expect(learnedGap(20, summary).gapMinutes).toBe(20);
  });
});

describe('smart pick for the day slots', () => {
  const candidates = [
    { id: 'a', title: 'one', seconds: 12 },
    { id: 'b', title: 'two', seconds: 22 },
    { id: 'c', title: 'three', seconds: 60 },
    { id: 'd', title: 'four', seconds: 20 },
  ];

  it('keeps every clip when the free slots hold them all', () => {
    const summary = learnSummary(Date.now(), memoryStore());
    const pick = pickForToday(candidates, 6, summary);
    expect(pick.ids).toHaveLength(4);
    expect(pick.note).toContain('Every clip fits');
  });

  it('puts the clips closest to the accepted length in the free slots', () => {
    const store = memoryStore();
    recordLearned([{ platform: 'youtube', ok: true, message: 'ok' }], { at: Date.now(), seconds: 21 }, store);
    const summary = learnSummary(Date.now(), store);
    const pick = pickForToday(candidates, 2, summary);
    expect(pick.slots).toBe(2);
    expect(pick.ids).toHaveLength(4);
    // The 22 s and 20 s clips are nearest the accepted 21 s.
    expect(new Set(pick.ids.slice(0, 2))).toEqual(new Set(['b', 'd']));
    expect(pick.note).toContain('Smart pick');
  });

  it('spreads the picks over the stream instead of taking two from the same moment', () => {
    const store = memoryStore();
    recordLearned(
      [{ platform: 'youtube', ok: true, message: 'ok' }],
      { at: Date.now(), seconds: 20 },
      store,
    );
    const summary = learnSummary(Date.now(), store);
    const pick = pickForToday(
      [
        { id: 'a', title: 'one', seconds: 20, startMs: 0 },
        { id: 'b', title: 'two', seconds: 21, startMs: 2 * 60 * 1000 },
        { id: 'c', title: 'three', seconds: 20, startMs: 60 * 60 * 1000 },
        { id: 'd', title: 'four', seconds: 60, startMs: 2 * 60 * 60 * 1000 },
      ],
      2,
      summary,
    );
    expect(new Set(pick.ids.slice(0, 2))).toEqual(new Set(['a', 'c']));
  });

  it('names the solver that answered', () => {
    const summary = learnSummary(Date.now(), memoryStore());
    expect(pickForToday(candidates, 2, summary).method).toMatch(/QAOA|exact search|classical search/);
  });

  it('returns nothing for an empty batch', () => {
    const summary = learnSummary(Date.now(), memoryStore());
    expect(pickForToday([], 3, summary)).toMatchObject({ ids: [], method: 'none' });
  });
});
