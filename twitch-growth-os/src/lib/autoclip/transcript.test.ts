import { describe, expect, it } from 'vitest';
import { buildAss, captionTextFor, cuesInWindow, parseSubtitles } from './transcript';

const SRT = `1
00:00:01,000 --> 00:00:03,500
<i>Hello</i> chat,
second line

2
00:00:04,000 --> 00:00:06,000
{\\an8}that was insane
`;

const VTT = `WEBVTT

NOTE this is a comment

cue-1
00:00:05.250 --> 00:00:07.000 align:start position:0%
Wait <c.color>what</c>?

00:00:08.500 --> 00:00:09.250
no way
`;

describe('parseSubtitles', () => {
  it('parses SRT with multi-line text and inline tags', () => {
    const cues = parseSubtitles(SRT);
    expect(cues).toHaveLength(2);
    expect(cues[0]).toEqual({ startMs: 1000, endMs: 3500, text: 'Hello chat, second line' });
    expect(cues[1]).toEqual({ startMs: 4000, endMs: 6000, text: 'that was insane' });
  });

  it('parses WebVTT with header, cue ids, settings and NOTE blocks', () => {
    const cues = parseSubtitles(VTT);
    expect(cues).toHaveLength(2);
    expect(cues[0]).toEqual({ startMs: 5250, endMs: 7000, text: 'Wait what?' });
    expect(cues[1]).toEqual({ startMs: 8500, endMs: 9250, text: 'no way' });
  });

  it('returns [] for junk instead of inventing cues', () => {
    expect(parseSubtitles('')).toEqual([]);
    expect(parseSubtitles('just a sentence with no timings')).toEqual([]);
    expect(parseSubtitles('1\n00:00:00,000 --> 00:00:00,000\nzero length')).toEqual([]);
  });

  it('falls back to plain [mm:ss] lines only when every line fits', () => {
    const cues = parseSubtitles('[00:10] first thing\n00:25 second thing');
    expect(cues).toHaveLength(2);
    expect(cues[0]).toEqual({ startMs: 10_000, endMs: 25_000, text: 'first thing' });
    expect(cues[1]).toEqual({ startMs: 25_000, endMs: 29_000, text: 'second thing' });

    expect(parseSubtitles('[00:10] first thing\nthis line has no timestamp')).toEqual([]);
  });

  it('sorts cues by start time', () => {
    const outOfOrder = `2
00:00:09,000 --> 00:00:10,000
second

1
00:00:01,000 --> 00:00:02,000
first
`;
    expect(parseSubtitles(outOfOrder).map((cue) => cue.text)).toEqual(['first', 'second']);
  });
});

describe('cuesInWindow', () => {
  const cues = parseSubtitles(SRT);

  it('keeps cues that overlap the window', () => {
    expect(cuesInWindow(cues, 3000, 5000).map((cue) => cue.text)).toEqual([
      'Hello chat, second line',
      'that was insane',
    ]);
  });

  it('drops cues that only touch the boundary', () => {
    expect(cuesInWindow(cues, 6000, 7000)).toEqual([]);
  });
});

describe('captionTextFor', () => {
  const cues = parseSubtitles(SRT);

  it('joins overlapping cue text', () => {
    expect(captionTextFor(cues, 1000, 3500)).toBe('Hello chat, second line');
  });

  it('dedupes repeated consecutive words', () => {
    const stutter = [
      { startMs: 0, endMs: 1000, text: 'so so good' },
      { startMs: 1000, endMs: 2000, text: 'good stuff' },
    ];
    expect(captionTextFor(stutter, 0, 2000)).toBe('so good stuff');
  });

  it('respects maxChars without cutting words', () => {
    const cues2 = [{ startMs: 0, endMs: 1000, text: 'one two three four' }];
    expect(captionTextFor(cues2, 0, 1000, 7)).toBe('one two');
    expect(captionTextFor(cues2, 0, 1000, 100)).toBe('one two three four');
  });

  it('returns an empty string when nothing overlaps', () => {
    expect(captionTextFor(cues, 10_000, 20_000)).toBe('');
  });
});

describe('buildAss', () => {
  it('writes a valid ASS document with the canvas size', () => {
    const ass = buildAss([], { width: 1080, height: 1920, clipStartMs: 60_000 });
    expect(ass).toContain('[Script Info]');
    expect(ass).toContain('ScriptType: v4.00+');
    expect(ass).toContain('PlayResX: 1080');
    expect(ass).toContain('PlayResY: 1920');
    expect(ass).toContain('[V4+ Styles]');
    expect(ass).toContain('Style: AutoClip,DejaVu Sans,87,');
    expect(ass).toContain('MarginV, Encoding');
    expect(ass).toContain('[Events]');
  });

  it('shifts cue times into clip time and clamps the start at zero', () => {
    const ass = buildAss(
      [
        { startMs: 62_500, endMs: 64_000, text: 'second' },
        { startMs: 58_000, endMs: 61_000, text: 'overlapping' },
      ],
      { width: 1080, height: 1920, clipStartMs: 60_000 },
    );

    expect(ass).toContain('Dialogue: 0,0:00:02.50,0:00:04.00,AutoClip,,0,0,0,,second');
    expect(ass).toContain('Dialogue: 0,0:00:00.00,0:00:01.00,AutoClip,,0,0,0,,overlapping');
  });

  it('drops cues that end before the clip starts', () => {
    const ass = buildAss([{ startMs: 40_000, endMs: 50_000, text: 'gone' }], {
      width: 1080,
      height: 1920,
      clipStartMs: 60_000,
    });
    expect(ass).not.toContain('gone');
  });

  it('escapes braces and wraps long lines', () => {
    const ass = buildAss(
      [
        { startMs: 60_000, endMs: 62_000, text: '{wow} aaaa bbbb cccc dddd eeee ffff gggg' },
        { startMs: 62_000, endMs: 63_000, text: 'line one\nline two' },
      ],
      { width: 1080, height: 1920, clipStartMs: 60_000 },
    );

    expect(ass).toContain('\\{wow\\}');
    // A hard line break is libass `\N`; escaping it would print a literal \N.
    expect(ass).toContain('\\N');
    expect(ass).not.toContain('\\\\N');
    expect(ass).toContain('line one line two');
  });

  it('splits a cue that needs more lines than one caption can show', () => {
    const long =
      'one two three four five six seven eight nine ten eleven twelve thirteen fourteen';
    const ass = buildAss([{ startMs: 0, endMs: 6000, text: long }], {
      width: 1080,
      height: 1920,
      clipStartMs: 0,
      style: { maxCharsPerLine: 20 },
    });

    const dialogues = ass.split('\n').filter((line) => line.startsWith('Dialogue:'));
    expect(dialogues.length).toBeGreaterThan(1);
    const shown = dialogues
      .map((line) => line.split(',,').slice(-1)[0] ?? '')
      .join(' ')
      .replace(/\\N/g, ' ');
    expect(shown).toBe(long);
  });

  it('burns the user’s translation under the spoken line, smaller', () => {
    const ass = buildAss(
      [
        {
          startMs: 0,
          endMs: 2000,
          text: 'we are so back',
          translation: 'ya volvimos',
        },
      ],
      { width: 1080, height: 1920, clipStartMs: 0 },
    );

    const dialogue = ass.split('\n').find((line) => line.startsWith('Dialogue:')) ?? '';
    // Spoken line first, then the translation at a smaller font size.
    expect(dialogue).toContain('we are so back\\N{\\fs');
    expect(dialogue).toContain('ya volvimos');
  });

  it('honours a custom font name', () => {
    const ass = buildAss([], {
      width: 1080,
      height: 1080,
      clipStartMs: 0,
      fontName: 'Inter',
    });
    expect(ass).toContain('Style: AutoClip,Inter,');
  });
});
