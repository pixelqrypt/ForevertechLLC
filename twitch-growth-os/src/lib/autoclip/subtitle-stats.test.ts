import { describe, expect, it } from 'vitest';
import { scoreTranscript, subtitleAccuracySummary } from './subtitle-stats';

describe('subtitle scores', () => {
  it('scores words by how many are wrong, missing or extra', () => {
    const score = scoreTranscript('Kobe scored two points', 'Kobe scored three points tonight');
    expect(score).not.toBeNull();
    expect(score?.substitutions).toBe(1);
    expect(score?.deletions).toBe(1);
    expect(score?.insertions).toBe(0);
    expect(score?.errors).toBe(2);
    expect(score?.accuracy).toBeCloseTo(60, 1);
  });

  it('counts extra words as errors', () => {
    const score = scoreTranscript('hey Kobe scored three points', 'Kobe scored three points');
    expect(score?.insertions).toBe(1);
    expect(score?.accuracy).toBeCloseTo(75, 1);
  });

  it('returns null without correct words', () => {
    expect(scoreTranscript('anything', '   ')).toBeNull();
  });

  it('summarises coverage and average listening time', () => {
    const summary = subtitleAccuracySummary({
      runs: [
        { ok: true, model: 'base', seconds: 4, cueCount: 3, at: 1 },
        { ok: false, model: 'base', seconds: 2, cueCount: 0, at: 2 },
      ],
      scores: [],
    });
    expect(summary.total).toBe(2);
    expect(summary.withWords).toBe(1);
    expect(summary.coveragePercent).toBe(50);
    expect(summary.noSubtitlePercent).toBe(50);
    expect(summary.averageSeconds).toBe(3);
  });
});
