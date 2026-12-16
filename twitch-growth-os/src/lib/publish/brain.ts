/**
 * The pre-post check for a clip — the app's "brain" for a post.
 *
 * It reads facts about the file and the words, then answers three questions:
 * which destinations can take this clip, what text must change first, and does
 * the clip look like a repeat of a recent post.
 *
 * It is a set of rules taken from each platform's own documentation, not a
 * trained model: this page has no model to call, and a guess would be worse
 * than a named number. It cannot watch the video, hear the music, or know who
 * recorded the stream. Those stay the user's job, and the panel says so.
 *
 * Limits used here:
 *   YouTube Shorts   up to 3 min, square or vertical (support.google.com/youtube/answer/15424877)
 *   Instagram Reels  3 to 60 s here (the API takes longer, but the relay can wait
 *                    only about a minute for Meta to process it), 9:16, 720 px, 300 MB
 *   Facebook Page    3 s at least; 9:16 fills the phone; 4 GB at most
 *   TikTok           3 s to 10 min, but this relay does not post there yet
 *   X                140 s without Premium
 *   LinkedIn         3 s to 10 min
 */
import { platformLabel } from './platforms';
import { MIN_CLIP_SECONDS } from '@/lib/autoclip/types';
import { postIssues, tidyMetadata } from './check';
import { normalTitle } from './title';
import type { ClipMetadata, PublishPlatform } from './types';

export interface ClipFacts {
  seconds: number;
  /** File width in pixels, when it is known. */
  width?: number;
  height?: number;
  /** File size in bytes, when it is known. */
  bytes?: number;
  /** The text as it would go out, before the tidy step. */
  metadata: ClipMetadata;
}

export interface PlatformLimit {
  id: PublishPlatform;
  label: string;
  minSeconds: number;
  maxSeconds?: number;
  /** True when the platform files a wide video as something else. */
  vertical: boolean;
  minWidth?: number;
  maxBytes?: number;
  /** One plain line for the card. */
  note: string;
}

const MB = 1024 * 1024;

export const PLATFORM_LIMITS: PlatformLimit[] = [
  {
    id: 'youtube',
    label: 'YouTube Shorts',
    minSeconds: 1,
    maxSeconds: 180,
    vertical: true,
    note: 'Up to 3 minutes, square or vertical. A wide file is filed as a normal video, not a Short.',
  },
  {
    id: 'instagram',
    label: 'Instagram Reels',
    minSeconds: 3,
    // The API takes 15 minutes, but Meta must process the upload before it
    // publishes, and the relay can wait only about a minute for that. A clip of
    // 60 seconds or less finishes in time, so 60 is the cap that works here.
    maxSeconds: 60,
    vertical: true,
    minWidth: 720,
    maxBytes: 300 * MB,
    note: '3 to 60 seconds, 9:16. A longer clip is still processing when the relay stops waiting.',
  },
  {
    id: 'facebook',
    label: 'Facebook',
    minSeconds: 3,
    maxBytes: 4096 * MB,
    vertical: false,
    note: 'Page video takes any length; 9:16 fills the phone. A Reel is 3 to 90 seconds.',
  },
  {
    id: 'tiktok',
    label: 'TikTok',
    minSeconds: 3,
    maxSeconds: 600,
    vertical: false,
    note: '3 seconds to 10 minutes, but this site’s relay does not post there yet.',
  },
  {
    id: 'x',
    label: 'X',
    minSeconds: 1,
    maxSeconds: 140,
    vertical: false,
    note: '140 seconds without Premium.',
  },
  {
    id: 'linkedin',
    label: 'LinkedIn',
    minSeconds: 3,
    maxSeconds: 600,
    vertical: false,
    note: '3 seconds to 10 minutes.',
  },
];

export function limitFor(platform: PublishPlatform): PlatformLimit | null {
  return PLATFORM_LIMITS.find((limit) => limit.id === platform) ?? null;
}

function secondsLabel(seconds: number): string {
  if (seconds % 60 === 0 && seconds >= 60) {
    const minutes = seconds / 60;
    return `${minutes} minute${minutes === 1 ? '' : 's'}`;
  }
  return `${seconds} second${seconds === 1 ? '' : 's'}`;
}

/** Why this length does not fit a destination, or null when it does. */
export function lengthRefusal(limit: PlatformLimit, rawSeconds: number): string | null {
  const seconds = Math.round(rawSeconds);
  if (seconds < limit.minSeconds) {
    return `This clip is ${secondsLabel(seconds)}. ${limit.label} needs at least ${limit.minSeconds} seconds.`;
  }
  if (limit.maxSeconds !== undefined && seconds > limit.maxSeconds) {
    const fix =
      limit.id === 'instagram'
        ? ' Open Clip pool and press “Make 59 s clip for all platforms” to make one that fits.'
        : '';
    return `This clip is ${secondsLabel(seconds)}. ${limit.label} takes ${secondsLabel(
      limit.maxSeconds,
    )} at most.${fix}`;
  }
  return null;
}

/** Why a destination cannot take this clip, or null when it can. */
export function refusalFor(limit: PlatformLimit, facts: ClipFacts): string | null {
  const length = lengthRefusal(limit, facts.seconds);
  if (length) return length;
  if (limit.vertical && facts.width && facts.height && facts.width > facts.height) {
    return `This clip is ${facts.width} wide by ${facts.height} tall. ${limit.label} fills the phone with a square or vertical clip, so a wide file is the wrong shape there.`;
  }
  if (limit.minWidth && facts.width && facts.width < limit.minWidth) {
    return `${limit.label} needs a video at least ${limit.minWidth} pixels wide. This clip is ${facts.width}.`;
  }
  if (limit.maxBytes && facts.bytes && facts.bytes > limit.maxBytes) {
    return `${limit.label} takes ${Math.round(limit.maxBytes / MB)} MB at most. This clip is ${Math.round(
      facts.bytes / MB,
    )} MB.`;
  }
  return null;
}

export interface RecentPost {
  title: string;
  bytes?: number;
  at: number;
}

export const HISTORY_KEY = 'tgos.publish.history.v1';
/** A repeat older than this is not a "reused content" signal any more. */
const REPEAT_DAYS = 7;
const KEEP_DAYS = 14;
const KEEP_MAX = 60;

type Store = Pick<Storage, 'getItem' | 'setItem'>;

function defaultStore(): Store | null {
  try {
    return typeof window === 'undefined' ? null : window.localStorage;
  } catch {
    return null;
  }
}

export function readHistory(store: Store | null = defaultStore(), now = Date.now()): RecentPost[] {
  if (!store) return [];
  try {
    const raw = store.getItem(HISTORY_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return [];
    const oldest = now - KEEP_DAYS * 24 * 60 * 60 * 1000;
    return parsed
      .filter(
        (row): row is RecentPost =>
          Boolean(row) &&
          typeof (row as RecentPost).title === 'string' &&
          typeof (row as RecentPost).at === 'number' &&
          (row as RecentPost).at > oldest,
      )
      .sort((left, right) => right.at - left.at)
      .slice(0, KEEP_MAX);
  } catch {
    return [];
  }
}

/** Keeps the last posts so the next clip can see that it repeats one. */
export function recordPost(post: RecentPost, store: Store | null = defaultStore()): void {
  if (!store) return;
  const kept = [post, ...readHistory(store, post.at).filter((row) => row.at !== post.at)].slice(
    0,
    KEEP_MAX,
  );
  try {
    store.setItem(HISTORY_KEY, JSON.stringify(kept));
  } catch {
    // Private mode or a full quota: the next clip just cannot see this one.
  }
}

function agoLabel(ms: number): string {
  const minutes = Math.max(1, Math.round(ms / 60_000));
  if (minutes < 60) return `${minutes} minute${minutes === 1 ? '' : 's'} ago`;
  const hours = Math.round(minutes / 60);
  if (hours < 24) return `${hours} hour${hours === 1 ? '' : 's'} ago`;
  const days = Math.round(hours / 24);
  return `${days} day${days === 1 ? '' : 's'} ago`;
}

/** The recent post this clip repeats, by title or by the exact same file. */
export function repeatOf(
  metadata: ClipMetadata,
  bytes: number | undefined,
  recent: RecentPost[],
  now: number,
): { post: RecentPost; sameFile: boolean } | null {
  const window = REPEAT_DAYS * 24 * 60 * 60 * 1000;
  const title = normalTitle(metadata.title);
  const fresh = recent.filter((row) => now - row.at < window);
  if (title) {
    const sameTitle = fresh.find((row) => normalTitle(row.title) === title);
    if (sameTitle) return { post: sameTitle, sameFile: bytes !== undefined && sameTitle.bytes === bytes };
  }
  if (bytes !== undefined) {
    const sameFile = fresh.find((row) => row.bytes === bytes);
    if (sameFile) return { post: sameFile, sameFile: true };
  }
  return null;
}

export interface BrainDecision {
  /** `hold` means nothing is sent: no destination takes the file, or it has no title. */
  verdict: 'send' | 'hold';
  /** 0 to 100: how much of the app's own check the clip passes. */
  score: number;
  /** One sentence a person can read in a hurry. */
  headline: string;
  /** Every problem, in the order a person would fix them. */
  reasons: string[];
  /** Destinations that can take this clip. */
  destinations: PublishPlatform[];
  /** Destinations that cannot, with the number that refuses it. */
  refused: { platform: PublishPlatform; message: string }[];
  /** The text after the tidy step; this is what gets posted. */
  metadata: ClipMetadata;
}

export interface DecideOptions {
  platforms: PublishPlatform[];
  recent?: RecentPost[];
  now?: number;
}

/**
 * The decision for one clip: destinations, text, and the reasons behind both.
 * Nothing is sent and nothing is saved here; the caller acts on the result.
 */
export function decide(facts: ClipFacts, options: DecideOptions): BrainDecision {
  const now = options.now ?? Date.now();
  const metadata = tidyMetadata(facts.metadata);
  const issues = postIssues(metadata);
  const seconds = Math.round(facts.seconds);

  // One cut goes to every chosen destination. Instagram Reels and Facebook
  // refuse a clip under 3 seconds, so a shorter clip is held whole: posting it
  // to the rest and failing on those two only fills the card with failures.
  const shortestAllowed = Math.max(
    MIN_CLIP_SECONDS,
    ...options.platforms.map((platform) => limitFor(platform)?.minSeconds ?? 0),
  );
  const tooShort = seconds < shortestAllowed;

  const destinations: PublishPlatform[] = [];
  const refused: { platform: PublishPlatform; message: string }[] = [];
  if (tooShort) {
    const message = `This clip is ${secondsLabel(seconds)}. A clip needs at least ${shortestAllowed} seconds, because Instagram Reels and Facebook refuse anything shorter.`;
    for (const platform of options.platforms) refused.push({ platform, message });
  }
  for (const platform of tooShort ? [] : options.platforms) {
    const limit = limitFor(platform);
    if (!limit) {
      destinations.push(platform);
      continue;
    }
    const message = refusalFor(limit, { ...facts, metadata });
    if (message) refused.push({ platform, message });
    else destinations.push(platform);
  }

  const reasons: string[] = [];
  for (const issue of issues) reasons.push(`${issue.message} ${issue.hint}`);
  for (const row of refused) reasons.push(row.message);

  const repeat = repeatOf(metadata, facts.bytes, options.recent ?? [], now);
  if (repeat) {
    const what = repeat.sameFile
      ? 'This is the same file you posted'
      : `You posted a clip titled “${repeat.post.title}”`;
    reasons.push(
      `${what} ${agoLabel(now - repeat.post.at)}. Change the title (and the cut), so the two clips do not look like one video posted twice.`,
    );
  }

  if (seconds < 8 || seconds > 60) {
    reasons.push(
      `This clip is ${secondsLabel(seconds)}. A clip between 8 and 60 seconds holds attention best on every platform.`,
    );
  }

  let score = 100 - issues.length * 8 - refused.length * 10;
  if (repeat) score -= 20;
  if (seconds < 8 || seconds > 60) score -= 5;
  score = Math.max(0, Math.min(100, score));

  // The raw title, before the tidy step fills in “Untitled clip”: only a
  // person can give a clip its own words, and a guessed title looks like spam.
  const noTitle = !facts.metadata.title.trim();
  const verdict: BrainDecision['verdict'] =
    noTitle || destinations.length === 0 ? 'hold' : 'send';

  let headline: string;
  if (noTitle) {
    headline = 'Held: the clip needs a title before it can post.';
  } else if (destinations.length === 0) {
    headline = `Held: none of the ${options.platforms.length} chosen destinations can take this clip as it is.`;
  } else {
    const names = destinations.map(platformLabel).join(', ');
    headline = `Ready for ${names}. Check score ${score} of 100.`;
  }

  return { verdict, score, headline, reasons, destinations, refused, metadata };
}

export interface ClipShape {
  seconds: number;
  width: number;
  height: number;
}

/**
 * Reads the real duration and frame size from the file. A browser can read
 * metadata without decoding the whole video, so this is quick; a format the
 * browser cannot open answers null and the shape checks are skipped.
 */
export function probeClip(file: Blob, timeoutMs = 4000): Promise<ClipShape | null> {
  if (typeof document === 'undefined') return Promise.resolve(null);
  return new Promise((resolve) => {
    const url = URL.createObjectURL(file);
    const video = document.createElement('video');
    let done = false;
    const finish = (shape: ClipShape | null) => {
      if (done) return;
      done = true;
      URL.revokeObjectURL(url);
      video.removeAttribute('src');
      resolve(shape);
    };
    const timer = setTimeout(() => finish(null), timeoutMs);
    video.preload = 'metadata';
    video.muted = true;
    video.onloadedmetadata = () => {
      clearTimeout(timer);
      const seconds = video.duration;
      const width = video.videoWidth;
      const height = video.videoHeight;
      finish(
        Number.isFinite(seconds) && seconds > 0 && width > 0 && height > 0
          ? { seconds, width, height }
          : null,
      );
    };
    video.onerror = () => {
      clearTimeout(timer);
      finish(null);
    };
    video.src = url;
  });
}
