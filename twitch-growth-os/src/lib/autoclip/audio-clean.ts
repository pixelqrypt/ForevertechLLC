/**
 * Cheap, local sound cleanup before speech recognition.
 *
 * It removes DC offset and low rumble (below about 80 Hz), then lifts quiet
 * speech evenly and soft-limits peaks. The length and timing stay the same, so
 * subtitle times still line up with the video.
 */
export function cleanAudioSamples(samples: Float32Array, sampleRate = 16_000): Float32Array {
  if (samples.length === 0) return samples;
  const out = new Float32Array(samples.length);

  // Remove the average value first: a DC offset wastes headroom and can make
  // the speech model hear a steady hum.
  let sum = 0;
  for (let index = 0; index < samples.length; index += 1) sum += samples[index];
  const dc = sum / samples.length;

  // One-pole high-pass at 80 Hz, the usual bottom edge for speech. Rumble from
  // a desk, fan or game bass mostly sits below this line.
  const dt = 1 / sampleRate;
  const rc = 1 / (2 * Math.PI * 80);
  const alpha = rc / (rc + dt);
  let previousInput = samples[0] - dc;
  let previousOutput = 0;
  let energy = 0;
  for (let index = 0; index < samples.length; index += 1) {
    const input = samples[index] - dc;
    const filtered = alpha * (previousOutput + input - previousInput);
    previousInput = input;
    previousOutput = filtered;
    out[index] = filtered;
    energy += filtered * filtered;
  }

  const rms = Math.sqrt(energy / out.length);
  // Near-silence must not be lifted into a wall of noise. Otherwise bring
  // quiet speech up toward a comfortable level, capped so background noise
  // does not explode.
  const gain = rms > 0.0005 ? Math.min(8, Math.max(0.5, 0.12 / rms)) : 1;

  let peak = 0;
  for (let index = 0; index < out.length; index += 1) {
    const shaped = Math.tanh(out[index] * gain) * 0.95;
    out[index] = shaped;
    const magnitude = Math.abs(shaped);
    if (magnitude > peak) peak = magnitude;
  }
  if (peak > 0.98) {
    const scale = 0.98 / peak;
    for (let index = 0; index < out.length; index += 1) out[index] *= scale;
  }
  return out;
}
