/**
 * Sound effects for a rendered clip, synthesised here as a WAV.
 *
 * No sound file is downloaded and none is sampled from someone else's
 * recording: every effect is generated from a formula in this file, mixed under
 * the clip's own audio by the same ffmpeg pass that cuts it. That keeps the
 * effects license-free and makes them exactly reproducible (and testable).
 */

export type SoundEffectId =
  | 'none'
  | 'boom'
  | 'impact'
  | 'ding'
  | 'pop'
  | 'whoosh'
  | 'horn'
  | 'drumroll';

export interface SoundEffect {
  id: SoundEffectId;
  label: string;
  /** What it sounds like, in the words the UI shows. */
  note: string;
  seconds: number;
}

export const SOUND_EFFECTS: SoundEffect[] = [
  { id: 'none', label: 'No sound', note: 'Keep the clip’s own audio only.', seconds: 0 },
  { id: 'boom', label: 'Boom', note: 'A deep drop as the moment lands.', seconds: 1.2 },
  { id: 'impact', label: 'Impact', note: 'A short thud with a little grit.', seconds: 0.8 },
  { id: 'ding', label: 'Ding', note: 'A bright bell for a win.', seconds: 0.9 },
  { id: 'pop', label: 'Pop', note: 'A quick cartoon pop.', seconds: 0.18 },
  { id: 'whoosh', label: 'Whoosh', note: 'Air rushing past a cut.', seconds: 0.9 },
  { id: 'horn', label: 'Horn', note: 'A wobbly air-horn style blast.', seconds: 0.95 },
  { id: 'drumroll', label: 'Drum roll', note: 'A short roll before the punchline.', seconds: 1.3 },
];

export function soundEffect(id: SoundEffectId): SoundEffect {
  return SOUND_EFFECTS.find((effect) => effect.id === id) ?? SOUND_EFFECTS[0];
}

/** Deterministic noise, so the same effect always produces the same bytes. */
function mulberry32(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let value = state;
    value = Math.imul(value ^ (value >>> 15), value | 1);
    value ^= value + Math.imul(value ^ (value >>> 7), value | 61);
    return ((value ^ (value >>> 14)) >>> 0) / 4294967296;
  };
}

const TAU = Math.PI * 2;

function synth(id: SoundEffectId, seconds: number, sampleRate: number): Float32Array {
  const length = Math.max(1, Math.round(seconds * sampleRate));
  const samples = new Float32Array(length);
  const noise = mulberry32(id.length * 7919 + id.charCodeAt(0));
  let phase = 0;

  for (let index = 0; index < length; index += 1) {
    const t = index / sampleRate;
    const progress = length > 1 ? index / (length - 1) : 0;
    let value = 0;

    switch (id) {
      case 'boom': {
        // A low sine whose pitch falls away instead of a flat tone.
        const frequency = 42 + 130 * Math.exp(-2.4 * t);
        phase += (TAU * frequency) / sampleRate;
        value = Math.sin(phase) * Math.exp(-4.6 * t);
        break;
      }
      case 'impact': {
        const thud = Math.sin(TAU * 72 * t) * 0.75;
        const grit = (noise() * 2 - 1) * 0.45 * Math.exp(-40 * t);
        value = (thud + grit) * Math.exp(-8.5 * t);
        break;
      }
      case 'ding': {
        value =
          Math.sin(TAU * 1318.5 * t) * 0.62 * Math.exp(-5.4 * t) +
          Math.sin(TAU * 1975.5 * t) * 0.32 * Math.exp(-7.6 * t);
        break;
      }
      case 'pop': {
        const frequency = 320 + 1500 * progress;
        phase += (TAU * frequency) / sampleRate;
        value = Math.sin(phase) * Math.exp(-18 * t);
        break;
      }
      case 'whoosh': {
        // One-pole low-pass with a cutoff that opens then closes.
        const cutoff = 260 + 3600 * Math.sin(Math.PI * progress) ** 2;
        const coefficient = Math.min(0.98, (TAU * cutoff) / sampleRate);
        const previous = index > 0 ? samples[index - 1] : 0;
        value = previous + coefficient * ((noise() * 2 - 1) - previous);
        value *= Math.sin(Math.PI * progress) ** 2 * 0.9;
        break;
      }
      case 'horn': {
        const base = 392;
        const tone =
          Math.sin(TAU * base * t) +
          0.5 * Math.sin(TAU * base * 2 * t) +
          0.28 * Math.sin(TAU * base * 3 * t);
        const wobble = 0.68 + 0.32 * Math.sin(TAU * 5.5 * t);
        value = (tone / 1.78) * wobble * Math.min(1, t * 40) * Math.min(1, (seconds - t) * 12);
        break;
      }
      case 'drumroll': {
        const gate = Math.sin(TAU * 17 * t) > 0.15 ? 1 : 0.12;
        value = (noise() * 2 - 1) * gate * Math.exp(-1.3 * t) * 0.8;
        break;
      }
      default:
        value = 0;
    }

    samples[index] = value;
  }

  // Fade the very edges so the mix never starts or ends on a click.
  const fade = Math.min(Math.round(sampleRate * 0.008), Math.floor(length / 4));
  for (let index = 0; index < fade; index += 1) {
    const gain = index / fade;
    samples[index] *= gain;
    samples[length - 1 - index] *= gain;
  }

  let peak = 0;
  for (const sample of samples) peak = Math.max(peak, Math.abs(sample));
  if (peak > 0.9) {
    const scale = 0.9 / peak;
    for (let index = 0; index < length; index += 1) samples[index] *= scale;
  }
  return samples;
}

/** 16-bit mono PCM WAV bytes, ready for `ffmpeg.writeFile('effect.wav', …)`. */
export function encodeWav(samples: Float32Array, sampleRate: number): Uint8Array {
  const bytes = new Uint8Array(44 + samples.length * 2);
  const view = new DataView(bytes.buffer);
  const text = (offset: number, value: string) => {
    for (let index = 0; index < value.length; index += 1) {
      view.setUint8(offset + index, value.charCodeAt(index));
    }
  };

  text(0, 'RIFF');
  view.setUint32(4, 36 + samples.length * 2, true);
  text(8, 'WAVE');
  text(12, 'fmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true); // PCM
  view.setUint16(22, 1, true); // mono
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  text(36, 'data');
  view.setUint32(40, samples.length * 2, true);

  for (let index = 0; index < samples.length; index += 1) {
    const clamped = Math.max(-1, Math.min(1, samples[index]));
    view.setInt16(44 + index * 2, Math.round(clamped * 32767), true);
  }
  return bytes;
}

/** The WAV for one effect; null when no effect is selected. */
export function soundWav(id: SoundEffectId, sampleRate = 44_100): Uint8Array | null {
  const effect = soundEffect(id);
  if (effect.id === 'none' || effect.seconds <= 0) return null;
  return encodeWav(synth(effect.id, effect.seconds, sampleRate), sampleRate);
}
