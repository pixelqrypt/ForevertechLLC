import { describe, expect, it } from 'vitest';
import { captionFromCues, clipCues, cuesFromText } from './subtitles';

describe('live subtitle cues', () => {
  const cues = [
    { startMs: 1_000, endMs: 3_000, text: 'First line' },
    { startMs: 4_000, endMs: 6_000, text: 'Second line' },
    { startMs: 12_000, endMs: 15_000, text: 'Third line' },
  ];

  it('keeps the words in the cut window and moves them to the clip start', () => {
    expect(clipCues(cues, 3_500, 13_000)).toEqual([
      { startMs: 500, endMs: 2_500, text: 'Second line' },
      { startMs: 8_500, endMs: 9_500, text: 'Third line' },
    ]);
  });

  it('makes timed lines from old caption text when no cues exist', () => {
    const made = cuesFromText('one two three four five six seven eight nine ten', 10_000, 14);
    expect(made.length).toBeGreaterThan(1);
    expect(made[0].startMs).toBe(0);
    expect(made[made.length - 1].endMs).toBe(10_000);
    expect(captionFromCues(made)).toBe('one two three four five six seven eight nine ten');
  });
});
