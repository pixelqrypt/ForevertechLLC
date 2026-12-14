import { describe, expect, it } from 'vitest';
import {
  assColor,
  assFromTemplate,
  captionFontSize,
  CLIP_TEMPLATES,
  getTemplate,
  MIN_CAPTION_PX,
} from './templates';
import { pickAccent } from './palette';
import type { Cue } from './types';

const cues: Cue[] = [
  { startMs: 62_000, endMs: 65_000, text: 'turn it up right now' },
];

const base = { width: 1080, height: 1920, clipStartMs: 60_000 };

describe('assColor', () => {
  it('converts #rrggbb to &HAABBGGRR', () => {
    expect(assColor('#ff0000')).toBe('&H000000FF');
    expect(assColor('#7c3aed')).toBe('&H00ED3A7C');
    expect(assColor('#fff')).toBe('&H00FFFFFF');
  });

  it('applies alpha as a hex byte', () => {
    expect(assColor('#000000', 80)).toBe('&H50000000');
  });
});

describe('assFromTemplate', () => {
  const ass = (id: Parameters<typeof assFromTemplate>[1]['templateId']) =>
    assFromTemplate(cues, { ...base, templateId: id, accent: '#22d3ee' });

  it('uppercases and outlines the impact style', () => {
    const doc = ass('impact');
    expect(doc).toMatch(/Dialogue: .*TURN IT UP\\NRIGHT NOW/);
    expect(doc).toContain('Style: AutoClip,DejaVu Sans,70,');
    expect(doc).toMatch(/,1,6,2,2,/);
    // Two lines at most, and the short pop as each caption appears.
    expect(doc.match(/\\N/g)?.length ?? 0).toBeLessThanOrEqual(1);
    expect(doc).toContain('\\t(0,120,\\fscx100\\fscy100)');
  });

  it('uses a box and no shadow for the pill style', () => {
    const doc = ass('pill');
    expect(doc).toContain('&H50000000');
    expect(doc).toMatch(/,3,2,0,2,/);
    expect(doc).toContain('turn it up right now');
  });

  it('puts the hook at the top in yellow', () => {
    const doc = ass('top-hook');
    expect(doc).toMatch(/,8,/);
    expect(doc).toContain('&H0015CCFA');
  });

  it('keeps minimal lowercase and unbolded', () => {
    const doc = ass('minimal');
    expect(doc).toContain('turn it up right now');
    expect(doc).toMatch(/,0,0,0,0,100,100,0.6,0,1,2,0,2,/);
  });

  it('uses the accent for brand and neon outlines', () => {
    expect(ass('brand')).toContain('&H00EED322');
    expect(ass('neon')).toContain('&H00EED322');
  });

  it('scales the font with the canvas', () => {
    const small = assFromTemplate(cues, { ...base, width: 1080, height: 1080, templateId: 'impact' });
    expect(small).toContain('Style: AutoClip,DejaVu Sans,40,');
  });

  it('draws every caption smaller than the template used to, with a floor', () => {
    // Impact was 1/15 of the height: 128 px on a 1920 frame. Now 70 px.
    expect(captionFontSize(1920, 'impact')).toBe(70);
    expect(captionFontSize(1920, 'impact')).toBeLessThan(1920 / 15);
    expect(captionFontSize(120, 'impact')).toBe(MIN_CAPTION_PX);
  });

  it('ships six distinct templates with previews', () => {
    expect(CLIP_TEMPLATES).toHaveLength(6);
    const ids = new Set(CLIP_TEMPLATES.map((template) => template.id));
    expect(ids.size).toBe(6);
    for (const template of CLIP_TEMPLATES) {
      expect(template.preview.fontSize).toMatch(/\d+px/);
      expect(template.description.length).toBeGreaterThan(10);
    }
    expect(getTemplate('nope' as never).id).toBe('impact');
  });
});

describe('pickAccent', () => {
  const pixels = (colors: Array<[number, number, number, number]>) =>
    new Uint8ClampedArray(colors.flatMap((color) => color));

  it('picks the most common vivid colour', () => {
    const data = pixels([
      [255, 0, 0, 255],
      [250, 10, 10, 255],
      [0, 0, 0, 255],
      [240, 240, 240, 255],
    ]);
    expect(pickAccent(data)).toBe('#fd0505');
  });

  it('falls back when everything is grey', () => {
    const data = pixels([
      [128, 128, 128, 255],
      [20, 20, 20, 255],
      [250, 250, 250, 255],
    ]);
    expect(pickAccent(data, '#123456')).toBe('#123456');
  });

  it('handles empty input', () => {
    expect(pickAccent(new Uint8ClampedArray(0), '#abcdef')).toBe('#abcdef');
  });
});
