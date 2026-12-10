import { describe, expect, it } from 'vitest';
import {
  applyExportPreset,
  DEFAULT_AUTOCLIP_SETTINGS,
  EXPORT_PRESETS,
  matchExportPreset,
} from './types';

describe('export presets', () => {
  it('covers the platforms the clipper renders for', () => {
    const ids = EXPORT_PRESETS.map((preset) => preset.id);
    expect(ids).toEqual(['everywhere', 'tiktok', 'youtube', 'square']);
    for (const preset of EXPORT_PRESETS) {
      expect(preset.note).toContain(`${preset.minSeconds}–${preset.maxSeconds} s`);
      expect(preset.maxSeconds).toBeGreaterThan(preset.minSeconds);
      // One cut has to work on every destination, Instagram included.
      expect(preset.maxSeconds).toBeLessThanOrEqual(60);
    }
  });

  it('applies the canvas and length without touching the rest', () => {
    const preset = EXPORT_PRESETS.find((item) => item.id === 'youtube')!;
    const next = applyExportPreset({ ...DEFAULT_AUTOCLIP_SETTINGS, count: 5 }, preset);
    expect(next.aspect).toBe('landscape');
    expect(next.maxSeconds).toBe(60);
    expect(next.count).toBe(5);
    expect(next.burnCaptions).toBe(DEFAULT_AUTOCLIP_SETTINGS.burnCaptions);
  });

  it('matches a preset only when every field agrees', () => {
    const tiktok = EXPORT_PRESETS.find((item) => item.id === 'tiktok')!;
    expect(matchExportPreset(applyExportPreset(DEFAULT_AUTOCLIP_SETTINGS, tiktok))?.id).toBe('tiktok');
    expect(matchExportPreset({ ...DEFAULT_AUTOCLIP_SETTINGS, maxSeconds: 45 })).toBeNull();
  });
});
