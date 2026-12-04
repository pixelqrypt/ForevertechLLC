import type { AutoClipCandidate, AutoClipJob, Cue } from './types';
import { captionTextFor } from './transcript';
import type { ClipMetadata } from '@/lib/publish/types';

/** 00:01:02 — timestamps in the UI and in captions. */
export function timestampLabel(ms: number): string {
  const total = Math.max(0, Math.round(ms / 1000));
  const hours = Math.floor(total / 3600);
  const minutes = Math.floor((total % 3600) / 60);
  const seconds = total % 60;
  return hours > 0
    ? `${hours}:${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}`
    : `${minutes}:${String(seconds).padStart(2, '0')}`;
}

/** First clause of the transcript, or a timestamp-based fallback. Never invented. */
export function titleFromCaption(caption: string, startMs: number, maxChars = 70): string {
  const firstClause = caption.split(/(?<=[.!?])\s+/)[0]?.trim() ?? '';
  const base = firstClause || `Clip at ${timestampLabel(startMs)}`;
  if (base.length <= maxChars) return base;
  const cut = base.slice(0, maxChars);
  const atWord = cut.lastIndexOf(' ');
  return `${(atWord > 24 ? cut.slice(0, atWord) : cut).trim()}…`;
}

/**
 * Turn detected candidates into render jobs. Caption and title come from the
 * transcript when one is loaded; with no transcript the caption stays empty and
 * the title is just the timestamp — nothing is written for the user.
 */
export function buildJobs(
  candidates: AutoClipCandidate[],
  cues: Cue[],
  options: { maxTitleChars?: number } = {},
): AutoClipJob[] {
  return candidates.map((candidate) => {
    const caption = cues.length
      ? captionTextFor(cues, candidate.startMs, candidate.endMs, 180)
      : '';
    return {
      ...candidate,
      caption,
      title: titleFromCaption(caption, candidate.startMs, options.maxTitleChars),
    };
  });
}

/** Post metadata for a job; the description always says where the clip came from. */
export function buildMetadata(
  job: AutoClipJob,
  options: { sourceTitle: string; channel?: string; tags?: string[] },
): ClipMetadata {
  const parts: string[] = [];
  if (job.caption) parts.push(job.caption);
  parts.push(
    `Clip from ${options.sourceTitle} at ${timestampLabel(job.startMs)}. Cut, reframed and captioned in the browser.`,
  );

  const tags = new Set<string>(options.tags ?? []);
  tags.add('shorts');
  tags.add('clips');
  if (options.channel) tags.add(options.channel.replace(/^#/, ''));

  return {
    title: job.title,
    description: parts.join('\n\n'),
    tags: [...tags].filter(Boolean).slice(0, 15),
    privacy: 'public',
    categoryId: '20',
  };
}

/** Safe, stable file name: `clip-01-0m42s.mp4`. */
export function clipFileName(job: Pick<AutoClipJob, 'startMs'>, index: number): string {
  const start = Math.round(job.startMs / 1000);
  return `clip-${String(index + 1).padStart(2, '0')}-${Math.floor(start / 60)}m${start % 60}s.mp4`;
}
