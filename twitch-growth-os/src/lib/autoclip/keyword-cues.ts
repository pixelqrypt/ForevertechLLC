/**
 * Turns "the speaker said a trigger word" transcript lines into clip candidates.
 *
 * A transcript is the only way this app can know what was said in a recording:
 * the browser cannot transcribe a video file by itself, so a source without
 * subtitles only gets loudness detection. Pure, so the timing rules are tested.
 */
import { findSpokenKeyword } from '@/lib/live/keywords';
import type { AutoClipCandidate, Cue } from './types';

export interface KeywordCueOptions {
  minSeconds: number;
  maxSeconds: number;
  /** Kept before the line so the cut starts just before the word. */
  leadMs?: number;
  /** Kept after the line so the reaction is inside the clip. */
  tailMs?: number;
  /** Windows closer than this become one clip instead of two. */
  mergeMs?: number;
}

const DEFAULTS = { leadMs: 3_000, tailMs: 4_000, mergeMs: 2_000 };

interface Window {
  startMs: number;
  endMs: number;
  keyword: string;
}

/**
 * One candidate per spoken trigger, in transcript order.
 *
 * Overlapping windows (a phrase repeated inside a few seconds, or the same
 * words in two consecutive cues) are merged, so a burst of "clip it clip it"
 * makes one clip rather than five.
 */
export function candidatesFromKeywordCues(
  cues: Cue[],
  keywords: string[],
  options: KeywordCueOptions,
): AutoClipCandidate[] {
  if (cues.length === 0 || keywords.length === 0) return [];
  const leadMs = options.leadMs ?? DEFAULTS.leadMs;
  const tailMs = options.tailMs ?? DEFAULTS.tailMs;
  const mergeMs = options.mergeMs ?? DEFAULTS.mergeMs;
  const maxMs = Math.max(1, options.maxSeconds) * 1000;
  const minMs = Math.max(1, options.minSeconds) * 1000;

  const windows: Window[] = [];
  for (const cue of cues) {
    const keyword = findSpokenKeyword(cue.text, keywords);
    if (!keyword) continue;
    const startMs = Math.max(0, cue.startMs - leadMs);
    let endMs = Math.min(startMs + maxMs, cue.endMs + tailMs);
    if (endMs - startMs < minMs) endMs = Math.min(startMs + maxMs, startMs + minMs);
    windows.push({ startMs, endMs, keyword });
    // Two triggers inside one window are one clip, not two.
    const last = windows.length > 1 ? windows[windows.length - 2] : null;
    if (last && startMs - last.endMs <= mergeMs) {
      last.endMs = Math.min(last.startMs + maxMs, Math.max(last.endMs, endMs));
      last.startMs = Math.min(last.startMs, startMs);
      windows.pop();
    }
  }

  return windows.map((window, index) => ({
    id: `spoken-${window.startMs}-${index}`,
    startMs: window.startMs,
    endMs: window.endMs,
    score: 100,
    reason: `Someone said “${window.keyword}” here.`,
  }));
}

/** Drop loudness candidates that land on a spoken trigger already found. */
export function mergeCandidates(
  spoken: AutoClipCandidate[],
  loudness: AutoClipCandidate[],
): AutoClipCandidate[] {
  const kept = loudness.filter((candidate) => {
    return !spoken.some((hit) => {
      const overlap = Math.min(hit.endMs, candidate.endMs) - Math.max(hit.startMs, candidate.startMs);
      if (overlap <= 0) return false;
      const shorter = Math.min(hit.endMs - hit.startMs, candidate.endMs - candidate.startMs);
      return shorter > 0 && overlap / shorter > 0.5;
    });
  });
  return [...spoken, ...kept].sort((a, b) => a.startMs - b.startMs);
}
