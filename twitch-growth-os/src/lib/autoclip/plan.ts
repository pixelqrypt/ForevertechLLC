import { MIN_CLIP_SECONDS, type AutoClipCandidate, type AutoClipJob, type Cue } from './types';
import { captionTextFor } from './transcript';
import { readManualCaption, readManualTitle } from '@/lib/publish/manual-caption';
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

/** Words that start a sentence but say nothing about the scene. */
const OPENING_FILLERS = new Set([
  'so',
  'and',
  'but',
  'like',
  'yeah',
  'yep',
  'okay',
  'ok',
  'well',
  'um',
  'uh',
  'oh',
  'hmm',
  'look',
  'listen',
  'dude',
  'bro',
]);

const STOP_WORDS = new Set([
  'the', 'and', 'that', 'this', 'with', 'have', 'just', 'what', 'when', 'where', 'there',
  'from', 'they', 'them', 'then', 'your', 'you', 'for', 'are', 'was', 'were', 'not', 'but',
  'his', 'her', 'its', 'our', 'out', 'into', 'about', 'like', 'really', 'very', 'here', 'now',
  'going', 'gonna', 'know', 'think', 'want', 'some', 'will', 'can', 'could', 'would', 'should',
]);

function wordsOf(text: string): string[] {
  return text.split(/\s+/).filter(Boolean);
}

/** A line with no opening filler, a capital letter and one ending mark. */
function tidyTitle(text: string): string {
  const words = wordsOf(text.replace(/^[^\p{L}\p{N}]+/u, ''));
  while (words.length > 2 && OPENING_FILLERS.has(words[0].toLocaleLowerCase().replace(/[^\p{L}]/gu, ''))) {
    words.shift();
  }
  const line = words.join(' ').replace(/[\s,;:–—-]+$/u, '').trim();
  if (!line) return '';
  return line.charAt(0).toLocaleUpperCase() + line.slice(1);
}

/**
 * The sentence in the subtitle window that describes the scene best.
 *
 * It reads the transcript lines that fall inside the clip and keeps the richest
 * clause: long enough to say what happened, short enough to be a title. It does
 * not watch the video, so it only ever uses the words that were said. With no
 * transcript it keeps the timestamp, because an invented title looks like spam.
 */
export function sceneTitleFromCaption(caption: string, startMs: number, maxChars = 70): string {
  if (!caption.trim()) return titleFromCaption('', startMs, maxChars);

  const sentences = caption
    .split(/(?<=[.!?])\s+/)
    .map((line) => line.trim())
    .filter(Boolean);
  let best = '';
  let bestScore = -1;

  for (const sentence of sentences) {
    const clauses = sentence.split(/[,;:—–]|\s-\s/).map((line) => line.trim()).filter(Boolean);
    for (const clause of clauses.length > 0 ? clauses : [sentence]) {
      const count = wordsOf(clause).length;
      // Two words are too thin to name a scene; 14 are already a paragraph.
      if (count < 3) continue;
      const score = Math.min(count, 12) - (count > 18 ? 4 : 0);
      if (score > bestScore) {
        bestScore = score;
        best = clause;
      }
    }
  }

  const title = tidyTitle(best) || tidyTitle(caption);
  if (!title) return titleFromCaption('', startMs, maxChars);
  if (title.length <= maxChars) return title;
  const cut = title.slice(0, maxChars);
  const atWord = cut.lastIndexOf(' ');
  return `${(atWord > 24 ? cut.slice(0, atWord) : cut).trim()}…`;
}

/** Up to three long, meaningful words from the subtitles, for the tag list. */
export function tagsFromCaption(caption: string, limit = 3): string[] {
  const seen = new Set<string>();
  const words = wordsOf(caption.toLocaleLowerCase().replace(/[^\p{L}\p{N}'\s]/gu, ' '))
    .map((word) => word.replace(/^'+|'+$/g, ''))
    .filter((word) => word.length >= 4 && !STOP_WORDS.has(word) && !/^\d+$/.test(word));
  const ranked = [...new Set(words)].sort((left, right) => right.length - left.length);
  const out: string[] = [];
  for (const word of ranked) {
    if (seen.has(word)) continue;
    seen.add(word);
    out.push(word);
    if (out.length >= limit) break;
  }
  return out;
}

/**
 * The short title line at the top of a clip: the first words said in it.
 *
 * The clipping repos write a punchy hook with a language model. This page has
 * no model, so it uses the clip's own first clause. That keeps the promise:
 * every word on the clip was said in the clip.
 */
export function hookFromCaption(caption: string, maxChars = 42): string {
  const clean = caption.replace(/\s+/g, ' ').trim();
  if (!clean) return '';
  const clause = clean.split(/[.!?;:—–]|,\s/)[0]?.trim() || clean;
  let line = '';
  for (const word of clause.split(' ')) {
    const next = line ? `${line} ${word}` : word;
    if (next.length > maxChars && line) break;
    line = next;
  }
  return line.replace(/[^\p{L}\p{N}\s'’]/gu, '').trim().toUpperCase();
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
  const minMs = MIN_CLIP_SECONDS * 1_000;
  return candidates.map((candidate) => {
    // A moment found at the very start or end of a recording can be a second
    // long. It is grown to the shortest clip a platform takes, with the extra
    // frames taken from the recording itself.
    const startMs = Math.max(0, Math.min(candidate.startMs, candidate.endMs - minMs));
    const endMs = Math.max(candidate.endMs, startMs + minMs);
    const caption = cues.length ? captionTextFor(cues, startMs, endMs, 180) : '';
    return {
      ...candidate,
      startMs,
      endMs,
      caption,
      title: sceneTitleFromCaption(caption, startMs, options.maxTitleChars),
    };
  });
}

/** Post metadata for a job; the description always says where the clip came from. */
export function buildMetadata(
  job: AutoClipJob,
  options: {
    sourceTitle: string;
    channel?: string;
    tags?: string[];
    /** Pass `manual: false` to read only the automatic title and post text. */
    manual?: boolean;
  },
): ClipMetadata {
  const parts: string[] = [];
  if (job.caption) parts.push(job.caption);
  parts.push(
    `Clip from ${options.sourceTitle} at ${timestampLabel(job.startMs)}. Cut, reframed and captioned in the browser.`,
  );

  const tags = new Set<string>(options.tags ?? []);
  // Tags taken from what was said, so a viewer can find the clip by its scene.
  for (const word of tagsFromCaption(job.caption)) tags.add(word);
  tags.add('shorts');
  tags.add('clips');
  if (options.channel) tags.add(options.channel.replace(/^#/, ''));

  // A title or caption the user typed replaces the automatic text everywhere:
  // the card, Copy and every send.
  const userText = options.manual !== false;
  const manualTitle = userText ? readManualTitle(job.id) : '';
  const manual = userText ? readManualCaption(job.id) : '';

  return {
    title: manualTitle || job.title,
    description: manual || parts.join('\n\n'),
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
