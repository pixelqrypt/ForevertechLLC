import { describe, expect, it } from 'vitest';
import { BRAND_COLOR, brandFontSize, brandLogoBox, buildBrandAss } from './brand';

const dialogueLines = (ass: string) =>
  ass.split('\n').filter((line) => line.startsWith('Dialogue:'));

const posOf = (line: string) => {
  const match = /\\pos\((\d+),(\d+)\)/.exec(line);
  return match ? { x: Number(match[1]), y: Number(match[2]) } : null;
};

describe('buildBrandAss', () => {
  it('draws the site address once, at the top of the frame', () => {
    const ass = buildBrandAss({ width: 1080, height: 1920, durationMs: 5000 });
    expect(ass).toBeTruthy();
    const text = ass ?? '';
    expect(text).toContain('PlayResX: 1080');
    expect(text).toContain('PlayResY: 1920');
    expect(text).toContain('PIXELCLIP.TECH');
    expect(text).toContain('Brand,Orbitron');
    const lines = dialogueLines(text);
    expect(lines).toHaveLength(1);
    expect(lines[0]).toContain('0:00:00.00,0:00:05.00');
    // It does not move: one position for the whole clip.
    expect(lines[0]).not.toContain('\\move');
    const pos = posOf(lines[0]);
    expect(pos).toBeTruthy();
    expect(pos?.y).toBeLessThan(1920 * 0.08);
    expect(pos?.x).toBeLessThan(1080 * 0.1);
  });

  it('puts the words right of the logo, in the middle of its height', () => {
    const lines = dialogueLines(
      buildBrandAss({
        width: 1080,
        height: 1920,
        durationMs: 5000,
        logo: { width: 40, height: 44 },
      }) ?? '',
    );
    const pos = posOf(lines[0]);
    expect(pos).toBeTruthy();
    // 3% margin is 32 px: the words start after the logo and a small gap.
    expect(pos?.x).toBeGreaterThan(32 + 40);
    expect(pos?.y).toBe(32 + 22);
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
    expect(BRAND_COLOR).toBe('#22d3ee');
  });

  it('keeps the line small at every frame size', () => {
    expect(brandFontSize(1920)).toBe(23);
    expect(brandFontSize(1280)).toBe(15);
    expect(brandFontSize(240)).toBe(9);
  });
});

describe('brandLogoBox', () => {
  it('sizes the logo against the words, not the whole frame', () => {
    const box = brandLogoBox(1080, 1920, { width: 512, height: 512 });
    expect(box).toEqual({ width: 41, height: 41 });
  });

  it('keeps a wide logo wide instead of squashing it', () => {
    const box = brandLogoBox(1080, 1920, { width: 400, height: 100 });
    expect(box.width).toBe(164);
    expect(box.height).toBe(41);
  });

  it('never lets the logo take over the width', () => {
    const box = brandLogoBox(1080, 1920, { width: 4000, height: 100 });
    expect(box.width).toBe(238);
    expect(box.width).toBeLessThanOrEqual(Math.round(1080 * 0.22));
  });

  it('falls back to a square when the picture cannot be read', () => {
    expect(brandLogoBox(1080, 1920, null)).toEqual({ width: 41, height: 41 });
  });
});
