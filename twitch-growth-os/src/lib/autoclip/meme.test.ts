import { describe, expect, it } from 'vitest';
import {
  buildMemeAss,
  fitMemeText,
  memeBottomReserve,
  memeIsEmpty,
  wrapMemeText,
  type MemeText,
} from './meme';

const frame = { width: 1080, height: 1920, durationMs: 42_000 };
const text: MemeText = { top: 'when the clip lands', bottom: 'GG' };

describe('memeIsEmpty', () => {
  it('is true for blank fields and missing input', () => {
    expect(memeIsEmpty({ top: '', bottom: '' })).toBe(true);
    expect(memeIsEmpty({ top: '   ', bottom: '\n' })).toBe(true);
    expect(memeIsEmpty(null)).toBe(true);
    expect(memeIsEmpty(undefined)).toBe(true);
  });

  it('is false when either line has text', () => {
    expect(memeIsEmpty({ top: 'hi', bottom: '' })).toBe(false);
    expect(memeIsEmpty({ top: '', bottom: 'gg' })).toBe(false);
  });
});

describe('wrapMemeText', () => {
  it('breaks at words', () => {
    expect(wrapMemeText('one two three four', 7)).toEqual(['one two', 'three', 'four']);
  });

  it('hard-splits a word wider than the line', () => {
    expect(wrapMemeText('aaaaaaaaaa', 4)).toEqual(['aaaa', 'aaaa', 'aa']);
  });

  it('returns nothing for empty input', () => {
    expect(wrapMemeText('   ', 10)).toEqual([]);
  });
});

describe('fitMemeText', () => {
  it('uses a large size for a short line', () => {
    const fit = fitMemeText('GG', frame.width, frame.height);
    expect(fit.fontSize).toBeGreaterThan(60);
    expect(fit.lines).toEqual(['GG']);
    expect(fit.truncated).toBe(false);
  });

  it('shrinks the font as the text grows', () => {
    const short = fitMemeText('GG', frame.width, frame.height).fontSize;
    const long = fitMemeText('this is a much longer meme line for the same frame', frame.width, frame.height)
      .fontSize;
    expect(long).toBeLessThanOrEqual(short);
    expect(long).toBeGreaterThanOrEqual(16);
  });

  it('keeps at most three lines on a vertical frame', () => {
    const fit = fitMemeText('one two three four five six seven eight nine ten eleven twelve', 1080, 1920);
    expect(fit.lines.length).toBeLessThanOrEqual(3);
  });

  it('fits a long line on the same few rows in a wide frame and a tall one', () => {
    const line = 'this is a much longer meme line that has to wrap somewhere on any frame';
    const wide = fitMemeText(line, 1920, 1080);
    const tall = fitMemeText(line, 1080, 1920);
    expect(wide.lines.length).toBeLessThanOrEqual(3);
    expect(tall.lines.length).toBeLessThanOrEqual(3);
    expect(wide.lines.length).toBeLessThanOrEqual(tall.lines.length);
  });

  it('reports truncation instead of cutting silently', () => {
    const wall = 'A'.repeat(400);
    const fit = fitMemeText(wall, 1080, 1920);
    expect(fit.truncated).toBe(true);
    expect(fit.lines.at(-1)?.endsWith('…')).toBe(true);
  });

  it('returns an empty layout for blank text', () => {
    const fit = fitMemeText('   ', 1080, 1920);
    expect(fit.lines).toEqual([]);
    expect(fit.truncated).toBe(false);
  });
});

describe('buildMemeAss', () => {
  it('returns null when there is nothing to draw', () => {
    expect(buildMemeAss({ top: '', bottom: ' ' }, frame)).toBeNull();
  });

  it('uppercases both lines and places them top and bottom', () => {
    const doc = buildMemeAss(text, frame) ?? '';
    // Lines are wrapped with libass's hard break, so compare with those removed.
    const flat = doc.replace(/\\N/g, ' ');
    expect(flat).toContain('WHEN THE CLIP LANDS');
    expect(doc).toContain('GG');
    expect(doc).not.toContain('when the clip lands');
    expect(doc).toMatch(/Style: MemeTop,[^,]+,(\d+),&H00FFFFFF,&H00FFFFFF,&H00000000,&H00000000,-1,0,0,0,100,100,0,0,1,\d+,2,8,/);
    expect(doc).toMatch(/Style: MemeBottom,[^,]+,(\d+),&H00FFFFFF,&H00FFFFFF,&H00000000,&H00000000,-1,0,0,0,100,100,0,0,1,\d+,2,2,/);
  });

  it('spans the whole clip', () => {
    const doc = buildMemeAss(text, frame);
    expect(doc).toContain('Dialogue: 0,0:00:00.00,0:00:42.00,MemeTop,');
    expect(doc).toContain('Dialogue: 0,0:00:00.00,0:00:42.00,MemeBottom,');
  });

  it('writes one style per non-empty line only', () => {
    const topOnly = buildMemeAss({ top: 'hook', bottom: '' }, frame) ?? '';
    expect(topOnly).toContain('Style: MemeTop');
    expect(topOnly).not.toContain('Style: MemeBottom');
    expect(topOnly).not.toContain('MemeBottom,');
  });

  it('escapes braces so libass does not treat them as overrides', () => {
    const doc = buildMemeAss({ top: 'hi {}', bottom: '' }, frame);
    expect(doc).toContain('HI \\{\\}');
  });

  it('keeps the frame size in the script header', () => {
    const doc = buildMemeAss(text, frame);
    expect(doc).toContain('PlayResX: 1080');
    expect(doc).toContain('PlayResY: 1920');
  });
});

describe('memeBottomReserve', () => {
  it('is zero without a bottom line', () => {
    expect(memeBottomReserve({ top: 'hi', bottom: '' }, 1080, 1920)).toBe(0);
  });

  it('reserves room for the bottom line, capped at 40% of the frame', () => {
    const reserve = memeBottomReserve({ top: '', bottom: 'GG' }, 1080, 1920);
    expect(reserve).toBeGreaterThan(100);
    expect(reserve).toBeLessThanOrEqual(768);
  });
});
