import { describe, expect, it } from 'vitest';
import {
  BRAND_PASS_MS,
  brandFontSize,
  brandGoesRight,
  buildBrandAss,
} from './brand';

const dialogueLines = (ass: string) =>
  ass.split('\n').filter((line) => line.startsWith('Dialogue:'));

describe('buildBrandAss', () => {
  it('draws the site address in the middle band of the frame', () => {
    const ass = buildBrandAss({ width: 1080, height: 1920, durationMs: 5000 });
    expect(ass).toBeTruthy();
    const text = ass ?? '';
    expect(text).toContain('PlayResX: 1080');
    expect(text).toContain('PlayResY: 1920');
    expect(text).toContain('PIXELCLIP.TECH');
    expect(text).toContain('Brand,Orbitron');
    const lines = dialogueLines(text);
    expect(lines).toHaveLength(Math.ceil(5000 / BRAND_PASS_MS));
    // Every pass glides inside the middle third, clear of title and captions.
    for (const line of lines) {
      const move = /\\move\((\d+),(\d+),(\d+),(\d+)\)/.exec(line);
      expect(move).toBeTruthy();
      for (const y of [Number(move?.[2]), Number(move?.[4])]) {
        expect(y).toBeGreaterThan(1920 * 0.3);
        expect(y).toBeLessThan(1920 * 0.5);
      }
    }
  });

  it('turns back at each end instead of jumping', () => {
    const lines = dialogueLines(
      buildBrandAss({ width: 1080, height: 1920, durationMs: 5000 }) ?? '',
    );
    const first = /\\move\((\d+),\d+,(\d+),\d+\)/.exec(lines[0]);
    const second = /\\move\((\d+),\d+,(\d+),\d+\)/.exec(lines[1]);
    const third = /\\move\((\d+),\d+,(\d+),\d+\)/.exec(lines[2]);
    expect(Number(first?.[1])).toBeGreaterThan(Number(first?.[2]));
    // The second pass starts where the first one stopped.
    expect(Number(second?.[1])).toBe(Number(first?.[2]));
    // The third starts where the second stopped: a clean bounce, no gap.
    expect(Number(third?.[1])).toBe(Number(second?.[2]));
  });

  it('keeps the banner on screen for the time that is left', () => {
    const lines = dialogueLines(
      buildBrandAss({ width: 1080, height: 1920, durationMs: BRAND_PASS_MS + 400 }) ?? '',
    );
    expect(lines).toHaveLength(2);
    expect(lines[1]).toContain('0:00:02.40,0:00:02.80');
  });

  it('escapes a wordmark the owner typed', () => {
    const ass = buildBrandAss({
      width: 1080,
      height: 1920,
      durationMs: 2400,
      text: 'my{brand}',
    });
    // Braces would otherwise be read as a libass command, not as text.
    expect(ass).toContain('MY\\{BRAND\\}');
  });

  it('says nothing when there is nothing to say', () => {
    expect(buildBrandAss({ width: 1080, height: 1920, durationMs: 3000, text: '   ' })).toBeNull();
  });

  it('uses the words and colour it is given', () => {
    const ass = buildBrandAss({
      width: 720,
      height: 1280,
      durationMs: 2400,
      text: 'clip.this',
      color: '#ff2e97',
    });
    expect(ass).toContain('CLIP.THIS');
    expect(ass).toContain('&H00972EFF');
  });

  it('scales the wordmark with the frame and never below readable', () => {
    expect(brandFontSize(1920)).toBe(35);
    expect(brandFontSize(1280)).toBe(23);
    expect(brandFontSize(240)).toBe(10);
  });

  it('alternates the direction of each pass', () => {
    expect(brandGoesRight(0)).toBe(true);
    expect(brandGoesRight(1)).toBe(false);
    expect(brandGoesRight(2)).toBe(true);
  });
});
