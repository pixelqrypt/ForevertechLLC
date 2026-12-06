import { describe, expect, it } from 'vitest';
import { candidatesFromKeywordCues, mergeCandidates } from './keyword-cues';

const cue = (startSeconds: number, endSeconds: number, text: string) => ({
  startMs: startSeconds * 1000,
  endMs: endSeconds * 1000,
  text,
});

const options = { minSeconds: 8, maxSeconds: 30 };

describe('candidatesFromKeywordCues', () => {
  it('makes a clip around the line that contains a trigger', () => {
    const found = candidatesFromKeywordCues(
      [cue(10, 12, 'nothing here'), cue(60, 62, 'clip this right now'), cue(90, 92, 'more talk')],
      ['clip this'],
      options,
    );
    expect(found).toHaveLength(1);
    expect(found[0].startMs).toBe(57_000);
    expect(found[0].endMs).toBe(66_000);
    expect(found[0].reason).toContain('clip this');
    expect(found[0].score).toBe(100);
  });

  it('works for Spanish, Portuguese and Chinese lines', () => {
    const found = candidatesFromKeywordCues(
      [cue(5, 7, 'dale, clipea esto'), cue(20, 22, 'agora clipe isso'), cue(35, 37, '好，剪这段')],
      ['clipea esto', 'clipe isso', '剪这段'],
      options,
    );
    expect(found).toHaveLength(3);
    expect(found.map((entry) => entry.reason)).toEqual([
      'Someone said “clipea esto” here.',
      'Someone said “clipe isso” here.',
      'Someone said “剪这段” here.',
    ]);
  });

  it('never returns a clip longer than the maximum length', () => {
    const found = candidatesFromKeywordCues([cue(10, 120, 'clip this')], ['clip this'], options);
    expect(found[0].endMs - found[0].startMs).toBe(30_000);
  });

  it('merges a burst of the same trigger into one clip', () => {
    const found = candidatesFromKeywordCues(
      [cue(10, 11, 'clip it'), cue(12, 13, 'clip it clip it'), cue(14, 15, 'clip it')],
      ['clip it'],
      options,
    );
    expect(found).toHaveLength(1);
    expect(found[0].startMs).toBe(7_000);
    expect(found[0].endMs).toBe(19_000);
  });

  it('ignores a transcript with no trigger and an empty keyword list', () => {
    expect(candidatesFromKeywordCues([cue(1, 2, 'hello')], ['clip this'], options)).toEqual([]);
    expect(candidatesFromKeywordCues([cue(1, 2, 'clip this')], [], options)).toEqual([]);
  });

  it('matches a word the user typed themselves', () => {
    const found = candidatesFromKeywordCues([cue(3, 4, 'send it big dawg')], ['send it'], options);
    expect(found).toHaveLength(1);
    expect(found[0].reason).toContain('send it');
  });
});

describe('mergeCandidates', () => {
  it('drops a loudness clip that lands on a spoken trigger', () => {
    const spoken = [{ id: 's', startMs: 10_000, endMs: 40_000, score: 100, reason: 'said' }];
    const loudness = [
      { id: 'near', startMs: 12_000, endMs: 42_000, score: 90, reason: 'loud' },
      { id: 'far', startMs: 80_000, endMs: 110_000, score: 70, reason: 'loud' },
    ];
    const merged = mergeCandidates(spoken, loudness);
    expect(merged.map((entry) => entry.id)).toEqual(['s', 'far']);
    expect(merged[0].startMs).toBeLessThan(merged[1].startMs);
  });
});
