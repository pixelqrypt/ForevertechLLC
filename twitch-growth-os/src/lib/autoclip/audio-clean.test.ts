import { describe, expect, it } from 'vitest';
import { cleanAudioSamples } from './audio-clean';

describe('cleanAudioSamples', () => {
  it('removes a DC offset and lifts quiet speech', () => {
    const samples = new Float32Array(16_000);
    for (let index = 0; index < samples.length; index += 1) {
      samples[index] = 0.5 + 0.02 * Math.sin((index / 16_000) * 2 * Math.PI * 200);
    }
    const cleaned = cleanAudioSamples(samples, 16_000);
    const mean = cleaned.reduce((sum, value) => sum + value, 0) / cleaned.length;
    const peak = Math.max(...cleaned.map((value) => Math.abs(value)));
    expect(Math.abs(mean)).toBeLessThan(0.02);
    expect(peak).toBeGreaterThan(0.05);
    expect(peak).toBeLessThanOrEqual(0.981);
    expect(cleaned.every((value) => Number.isFinite(value))).toBe(true);
  });

  it('leaves near-silence quiet', () => {
    const silence = new Float32Array(1_600);
    const cleaned = cleanAudioSamples(silence, 16_000);
    expect(Math.max(...cleaned.map((value) => Math.abs(value)))).toBeLessThan(0.01);
  });
});
