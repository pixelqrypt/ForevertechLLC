import { describe, expect, it } from 'vitest';
import { MEME_PRESETS, memePreset } from './meme-presets';
import { buildMemeAss, fitMemeText, memeIsEmpty } from './meme';

describe('meme presets', () => {
  it('are all usable one-click captions', () => {
    const ids = new Set<string>();
    for (const preset of MEME_PRESETS) {
      expect(preset.id.length).toBeGreaterThan(0);
      expect(preset.label.length).toBeGreaterThan(0);
      expect(preset.top.trim().length).toBeGreaterThan(0);
      expect(preset.bottom.trim().length).toBeGreaterThan(0);
      expect(preset.top.length).toBeLessThanOrEqual(120);
      expect(preset.bottom.length).toBeLessThanOrEqual(120);
      expect(ids.has(preset.id)).toBe(false);
      ids.add(preset.id);
    }
  });

  it('looks up a preset by id and misses cleanly', () => {
    expect(memePreset(MEME_PRESETS[0].id)).toEqual(MEME_PRESETS[0]);
    expect(memePreset('missing')).toBeNull();
  });

  it('renders as meme text on a vertical clip without truncating', () => {
    for (const preset of MEME_PRESETS) {
      const top = fitMemeText(preset.top.toUpperCase(), 1080, 1920);
      const bottom = fitMemeText(preset.bottom.toUpperCase(), 1080, 1920);
      expect(top.truncated, preset.id).toBe(false);
      expect(bottom.truncated, preset.id).toBe(false);
      const ass = buildMemeAss(preset, { width: 1080, height: 1920, durationMs: 15_000 });
      expect(ass).toContain('Dialogue:');
      // Wrapped lines are joined with ASS's \N, so compare the words, not the breaks.
      expect((ass ?? '').replace(/\\N/g, ' ')).toContain(preset.top.toUpperCase());
    }
  });

  it('treats a preset object as non-empty meme text', () => {
    expect(memeIsEmpty(MEME_PRESETS[0])).toBe(false);
  });
});
