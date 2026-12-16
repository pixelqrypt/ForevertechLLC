/**
 * Subtitle helpers for live clips and their 59 second cuts.
 *
 * A stored clip keeps its cues on the clip's own clock (0 = first frame), so a
 * later cut can slice the words inside its window and burn them into the new
 * file. Older clips have only plain caption text; that text is spread over the
 * clip as a last resort when the speech model cannot read the sound.
 */
import type { Cue } from '@/lib/autoclip/types';

/** Keep the cues that overlap [startMs, endMs] and move them to start at 0. */
export function clipCues(cues: Cue[], startMs: number, endMs: number): Cue[] {
  const from = Math.max(0, startMs);
  const to = Math.max(from, endMs);
  return cues
    .filter((cue) => cue.endMs > from && cue.startMs < to)
    .map((cue) => {
      const clipStart = Math.max(from, cue.startMs);
      const clipEnd = Math.min(to, cue.endMs);
      return {
        ...cue,
        text: cue.text.replace(/\s+/g, ' ').trim(),
        startMs: Math.max(0, Math.round(clipStart - from)),
        endMs: Math.max(0, Math.round(clipEnd - from)),
      };
    })
    .filter((cue) => cue.text && cue.endMs > cue.startMs)
    .sort((left, right) => left.startMs - right.startMs);
}

/** All spoken lines of a clip as one paragraph for the post text. */
export function captionFromCues(cues: Cue[]): string {
  return cues
    .map((cue) => cue.text.replace(/\s+/g, ' ').trim())
    .filter(Boolean)
    .join(' ')
    .trim();
}

/**
 * Make simple timed lines from plain caption text. This is only used when no
 * timed cues were stored and the speech model failed, so the clip still shows
 * the words the app already had instead of no subtitles at all.
 */
export function cuesFromText(text: string, durationMs: number, maxChars = 42): Cue[] {
  const clean = text.replace(/\s+/g, ' ').trim();
  if (!clean || durationMs <= 0) return [];
  const words = clean.split(' ').filter(Boolean);
  const chunks: string[] = [];
  let current = '';
  for (const word of words) {
    const candidate = current ? `${current} ${word}` : word;
    if (candidate.length <= maxChars || !current) {
      current = candidate;
      continue;
    }
    chunks.push(current);
    current = word;
  }
  if (current) chunks.push(current);
  if (chunks.length === 0) return [];

  const totalChars = chunks.reduce((sum, chunk) => sum + chunk.length, 0) || 1;
  const cues: Cue[] = [];
  let cursor = 0;
  chunks.forEach((chunk, index) => {
    const last = index === chunks.length - 1;
    const share = chunk.length / totalChars;
    const end = last
      ? durationMs
      : Math.min(durationMs, cursor + Math.max(1_200, Math.round(durationMs * share)));
    if (end > cursor) cues.push({ startMs: cursor, endMs: end, text: chunk });
    cursor = end;
  });
  return cues;
}
