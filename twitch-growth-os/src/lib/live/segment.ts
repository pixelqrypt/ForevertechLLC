/**
 * Segment maths for the live clipper.
 *
 * The browser records the captured screen into WebM chunks. One recording
 * session is a segment: chunk 0 carries the WebM header, and the chunks that
 * follow are clusters. A segment is therefore only readable as a whole — drop
 * the first chunk and nothing decodes — which is why the clipper keeps one
 * segment in memory and rotates it only while the stream is quiet.
 */
import { MIN_CLIP_SECONDS } from '@/lib/autoclip/types';
import type { ClipWindow } from './detect';

export interface SegmentInfo {
  /** Wall-clock time the segment's first chunk starts at. */
  startMs: number;
  /** Wall-clock time of the newest chunk. */
  endMs: number;
  /** Total bytes held. */
  bytes: number;
  /** Whether the first (header) chunk is still held. */
  hasHeader: boolean;
}

/** Bytes in the chunks, for the "buffer" readout. */
export function segmentBytes(chunks: Blob[]): number {
  return chunks.reduce((total, chunk) => total + chunk.size, 0);
}

/**
 * Where to cut inside a segment so the clip covers the moment.
 *
 * Returns offsets relative to the segment start, because that is the timeline
 * the recorded blob has. `maxMs` caps the clip length; a moment that starts
 * before the segment simply begins at the segment's first frame instead of
 * claiming frames that were never recorded.
 */
export function clipOffsets(
  segmentStartMs: number,
  window: ClipWindow,
  maxMs: number,
): { startMs: number; endMs: number } {
  const endMs = Math.max(segmentStartMs, window.endMs);
  const earliest = Math.max(segmentStartMs, endMs - Math.max(1_000, maxMs));
  // A cut never asks for less than the shortest clip a platform takes; the
  // extra frames come from before the moment, never after it.
  const floorMs = Math.min(MIN_CLIP_SECONDS * 1_000, Math.max(1_000, maxMs));
  const startMs = Math.max(earliest, Math.min(window.startMs, endMs - floorMs));
  return {
    startMs: Math.round(startMs - segmentStartMs),
    endMs: Math.round(endMs - segmentStartMs),
  };
}

/** True when the segment has grown past `maxMs` and should be rotated. */
export function shouldRotate(
  segment: SegmentInfo,
  nowMs: number,
  options: { maxAgeMs: number; quietAfterMs: number; quietForMs: number },
): boolean {
  const age = nowMs - segment.startMs;
  if (age >= options.maxAgeMs) return true;
  return age >= options.quietAfterMs && options.quietForMs >= 4_000;
}

/** `2:07` for elapsed times in the live panel. */
export function elapsedLabel(ms: number): string {
  const total = Math.max(0, Math.round(ms / 1000));
  const minutes = Math.floor(total / 60);
  const seconds = total % 60;
  return `${minutes}:${String(seconds).padStart(2, '0')}`;
}
