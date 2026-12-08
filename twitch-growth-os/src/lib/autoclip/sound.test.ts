import { describe, expect, it } from 'vitest';
import { SOUND_EFFECTS, encodeWav, soundEffect, soundWav } from './sound';

function header(bytes: Uint8Array): string {
  return String.fromCharCode(...bytes.slice(0, 4));
}

describe('sound effects', () => {
  it('offers no sound plus real generated effects', () => {
    expect(SOUND_EFFECTS[0].id).toBe('none');
    expect(SOUND_EFFECTS.length).toBeGreaterThan(4);
    expect(SOUND_EFFECTS.every((effect) => effect.label.length > 0)).toBe(true);
  });

  it('unknown ids fall back to no sound instead of throwing', () => {
    expect(soundEffect('nope' as never).id).toBe('none');
  });

  it('writes a valid 16-bit mono WAV sized to the effect', () => {
    const wav = soundWav('boom');
    expect(wav).not.toBeNull();
    const bytes = wav as Uint8Array;
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    const sampleRate = view.getUint32(24, true);
    const dataBytes = view.getUint32(40, true);

    expect(header(bytes)).toBe('RIFF');
    expect(String.fromCharCode(...bytes.slice(8, 12))).toBe('WAVE');
    expect(sampleRate).toBe(44_100);
    expect(view.getUint16(22, true)).toBe(1);
    expect(dataBytes).toBe(soundEffect('boom').seconds * sampleRate * 2);
    expect(bytes.byteLength).toBe(44 + dataBytes);
  });

  it('actually makes a sound, without clipping the encoder', () => {
    for (const effect of SOUND_EFFECTS.filter((item) => item.id !== 'none')) {
      const wav = soundWav(effect.id) as Uint8Array;
      const view = new DataView(wav.buffer, wav.byteOffset, wav.byteLength);
      let peak = 0;
      for (let offset = 44; offset < wav.byteLength; offset += 2) {
        peak = Math.max(peak, Math.abs(view.getInt16(offset, true)));
      }
      expect(peak, effect.id).toBeGreaterThan(500);
      expect(peak, effect.id).toBeLessThanOrEqual(32767);
    }
  });

  it('returns nothing for the empty choice', () => {
    expect(soundWav('none')).toBeNull();
  });

  it('encodes silence as a silent WAV rather than garbage', () => {
    const wav = encodeWav(new Float32Array(10), 44_100);
    expect(header(wav)).toBe('RIFF');
    expect(wav.slice(44).every((byte) => byte === 0)).toBe(true);
  });
});
