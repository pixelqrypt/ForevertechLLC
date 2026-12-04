/**
 * Audio-based highlight detection for recordings without chat signals.
 *
 * This is deliberately simple and honest: it measures loudness over time and
 * picks sustained loud passages. It does not know what is being said, and the
 * reason string never claims otherwise.
 */
import type { AutoClipCandidate } from './types';

const DEFAULT_FRAME_MS = 250;

/** RMS per frame, normalised to 0..1 by the loudest frame. */
export function computeEnergyProfile(
  samples: Float32Array,
  sampleRate: number,
  frameMs = DEFAULT_FRAME_MS,
): number[] {
  if (samples.length === 0 || sampleRate <= 0 || frameMs <= 0) return [];
  const frameSize = Math.max(1, Math.round((sampleRate * frameMs) / 1000));
  const frames = Math.ceil(samples.length / frameSize);
  const profile: number[] = new Array(frames).fill(0);

  let peak = 0;
  for (let frame = 0; frame < frames; frame += 1) {
    const start = frame * frameSize;
    const end = Math.min(samples.length, start + frameSize);
    let sum = 0;
    for (let index = start; index < end; index += 1) {
      const value = samples[index] ?? 0;
      sum += value * value;
    }
    const count = end - start;
    const rms = count > 0 ? Math.sqrt(sum / count) : 0;
    profile[frame] = rms;
    if (rms > peak) peak = rms;
  }

  if (peak === 0) return profile;

  for (let frame = 0; frame < frames; frame += 1) {
    profile[frame] = profile[frame] / peak;
  }
  return profile;
}

interface WindowScore {
  startFrame: number;
  frames: number;
  score: number;
  peak: number;
}

export interface PickOptions {
  count: number;
  minSeconds: number;
  maxSeconds: number;
  totalMs: number;
}

function overlapRatio(
  a: { startFrame: number; frames: number },
  b: { startFrame: number; frames: number },
): number {
  const start = Math.max(a.startFrame, b.startFrame);
  const end = Math.min(a.startFrame + a.frames, b.startFrame + b.frames);
  const overlap = Math.max(0, end - start);
  const shorter = Math.min(a.frames, b.frames);
  return shorter > 0 ? overlap / shorter : 0;
}

/**
 * Pick the strongest non-overlapping windows.
 *
 * Scores are relative (best window = 100) so the list reads as "this one is how
 * much stronger than the best", never as an absolute prediction of views.
 */
export function pickCandidates(
  profile: number[],
  frameMs: number,
  options: PickOptions,
): AutoClipCandidate[] {
  if (profile.length === 0) return [];
  const count = Math.max(0, Math.floor(options.count));
  if (count === 0) return [];

  const minFrames = Math.max(1, Math.round((options.minSeconds * 1000) / frameMs));
  const maxFrames = Math.min(profile.length, Math.max(minFrames, Math.round((options.maxSeconds * 1000) / frameMs)));
  const totalMs = options.totalMs > 0 ? options.totalMs : profile.length * frameMs;

  // Prefix sums for O(1) window means.
  const prefix = new Float64Array(profile.length + 1);
  for (let index = 0; index < profile.length; index += 1) {
    prefix[index + 1] = prefix[index] + profile[index];
  }

  const allWindows: WindowScore[] = [];
  for (let frames = minFrames; frames <= maxFrames; frames += 1) {
    let best: WindowScore[] = [];
    for (let start = 0; start + frames <= profile.length; start += 1) {
      const sum = prefix[start + frames] - prefix[start];
      const mean = sum / frames;
      let peak = 0;
      for (let offset = start; offset < start + frames; offset += 1) {
        const value = profile[offset] ?? 0;
        if (value > peak) peak = value;
      }
      // Sustained loudness first, with a nudge for a sharp peak inside it.
      const score = mean + peak * 0.15;
      if (best.length < 4 || score > (best[best.length - 1]?.score ?? 0)) {
        best.push({ startFrame: start, frames, score, peak });
        best = best.sort((left, right) => right.score - left.score).slice(0, 4);
      }
    }
    allWindows.push(...best);
  }

  const ranked = allWindows.sort((left, right) => right.score - left.score);
  const accepted: WindowScore[] = [];
  for (const window of ranked) {
    if (accepted.length >= count) break;
    if (accepted.some((taken) => overlapRatio(taken, window) > 0.2)) continue;
    accepted.push(window);
  }
  if (accepted.length === 0) return [];

  const bestScore = accepted[0].score || 1;
  return accepted
    .map((window) => {
      const startMs = window.startFrame * frameMs;
      const frameEnd = (window.startFrame + window.frames) * frameMs;
      // `totalMs` can be a few ms shorter than the frame grid (buffer.duration is
      // rounded down); never let that collapse a window to zero length.
      const endMs = Math.max(startMs + frameMs, Math.min(totalMs, frameEnd));
      const seconds = Math.max(1, Math.round((endMs - startMs) / 1000));
      const peakFraction = Math.min(1, Math.max(0, window.peak));
      return {
        id: `auto-${startMs}-${endMs}`,
        startMs,
        endMs,
        score: Math.round((window.score / bestScore) * 100),
        reason: `Sustained loudness (${peakFraction.toFixed(2)} of peak) · ${seconds}s`,
      } satisfies AutoClipCandidate;
    })
    .sort((left, right) => left.startMs - right.startMs);
}

function downmix(buffer: AudioBuffer): Float32Array {
  const channels = buffer.numberOfChannels;
  if (channels <= 1) return buffer.getChannelData(0);
  const length = buffer.length;
  const mixed = new Float32Array(length);
  for (let channel = 0; channel < channels; channel += 1) {
    const data = buffer.getChannelData(channel);
    for (let index = 0; index < length; index += 1) {
      mixed[index] += data[index] / channels;
    }
  }
  return mixed;
}

/**
 * Decode a video/audio blob in the browser and return highlight candidates.
 *
 * Decoding is the browser's own audio decoder, so the result depends on the
 * codec support of the browser — not on a server.
 */
export async function detectFromAudio(
  blob: Blob,
  options: { count: number; minSeconds: number; maxSeconds: number },
  onProgress?: (ratio: number) => void,
): Promise<AutoClipCandidate[]> {
  onProgress?.(0.05);
  let context: AudioContext | null = null;
  try {
    const Ctor: typeof AudioContext | undefined =
      typeof window !== 'undefined'
        ? window.AudioContext ??
          (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext
        : undefined;
    if (!Ctor) throw new Error('AudioContext is unavailable.');
    context = new Ctor();
    const bytes = await blob.arrayBuffer();
    const buffer = await context.decodeAudioData(bytes);
    onProgress?.(0.7);

    const samples = downmix(buffer);
    const profile = computeEnergyProfile(samples, buffer.sampleRate);
    onProgress?.(0.9);

    const candidates = pickCandidates(profile, DEFAULT_FRAME_MS, {
      count: options.count,
      minSeconds: options.minSeconds,
      maxSeconds: options.maxSeconds,
      totalMs: buffer.duration * 1000,
    });
    onProgress?.(1);
    return candidates;
  } catch {
    throw new Error(
      'This file has no audio the browser can decode — captions from a transcript or chat signals still work.',
    );
  } finally {
    await context?.close().catch(() => undefined);
  }
}
