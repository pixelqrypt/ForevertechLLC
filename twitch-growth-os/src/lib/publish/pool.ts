/**
 * The clip pool: clips the app has already checked, kept until enough of them
 * are good enough to post.
 *
 * A burst of clips posted one after another is what makes a platform stop
 * accepting them. So a clip is scored with the same check the card shows, and
 * it waits here. Nothing posts until the pool holds the number of ready clips
 * the user set. A ready clip is one the check would send and whose score is at
 * least READY_SCORE; everything else stays in the pool as held.
 *
 * The pool holds only facts and small metadata, never video: the file itself
 * stays in the app's own store, and a send reads it back by clip id.
 */
import { MIN_CLIP_SECONDS, type AutoClipJob } from '@/lib/autoclip/types';
import type { StoredLiveClip } from '@/lib/live/clip-store';
import { lengthRefusal, limitFor, type BrainDecision } from './brain';
import type { PublishPlatform } from './types';

export const POOL_KEY = 'tgos.publish.pool.v1';
export const POOL_MIN_KEY = 'tgos.publish.pool-min.v3';
/** Fired after each change, so an open card redraws at once. */
export const POOL_EVENT = 'tgos:pool-changed';

/** One ready clip is enough to send; the pool only waits when the user asks. */
export const DEFAULT_POOL_MIN = 1;
export const MIN_POOL_MIN = 1;
export const MAX_POOL_MIN = 24;
/** A clip below this score is kept, but it is not counted as ready. */
export const READY_SCORE = 60;
/** Newest entries kept, so the stored list cannot grow without bound. */
export const POOL_LIMIT = 40;

export type PoolKind = 'live' | 'job';
export type PoolVerdict = 'ready' | 'hold';

export interface PoolRefusal {
  platform: PublishPlatform;
  message: string;
}

export interface PoolEntry {
  /** The clip id: one entry per clip, so adding again updates its own row. */
  id: string;
  title: string;
  /** The post text the check would send under the clip, kept for the pool card. */
  description?: string;
  seconds: number;
  /** 0 to 100, from the same check the card shows. */
  score: number;
  verdict: PoolVerdict;
  reasons: string[];
  destinations: PublishPlatform[];
  refused: PoolRefusal[];
  kind: PoolKind;
  addedAt: number;
  /** kind `job`: enough to read the clip's own file back and send it. */
  job?: AutoClipJob;
  /** kind `live`: the stored live clip, which points at its own file. */
  clip?: StoredLiveClip;
  /**
   * When set, this clip belongs to one destination only. An Instagram cut made
   * for Reels sends to Instagram and never posts the same file to the rest.
   */
  onlyPlatforms?: PublishPlatform[];
}

function storage(): Storage | null {
  try {
    return typeof window === 'undefined' ? null : window.localStorage;
  } catch {
    return null;
  }
}

function number(value: unknown, fallback: number): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : fallback;
}

function isPlatform(value: unknown): value is PublishPlatform {
  return (
    value === 'youtube' ||
    value === 'tiktok' ||
    value === 'instagram' ||
    value === 'x' ||
    value === 'facebook' ||
    value === 'linkedin' ||
    value === 'custom'
  );
}

function toEntry(value: unknown): PoolEntry | null {
  if (!value || typeof value !== 'object') return null;
  const row = value as Partial<PoolEntry>;
  if (typeof row.id !== 'string' || !row.id) return null;
  const kind: PoolKind = row.kind === 'live' ? 'live' : 'job';
  const seconds = Math.max(0, number(row.seconds, 0));
  const refused: PoolRefusal[] = Array.isArray(row.refused)
    ? row.refused.flatMap((entry) => {
        if (!entry || typeof entry !== 'object') return [];
        const refusal = entry as PoolRefusal;
        if (!isPlatform(refusal.platform)) return [];
        return [
          {
            platform: refusal.platform,
            message: typeof refusal.message === 'string' ? refusal.message : '',
          },
        ];
      })
    : [];

  // A stored row can be older than the app's own rules. A destination the clip
  // is now too long or too short for moves to refused, so a saved 63 second clip
  // cannot count as ready for Instagram Reels.
  const destinations: PublishPlatform[] = [];
  for (const platform of Array.isArray(row.destinations)
    ? row.destinations.filter(isPlatform)
    : []) {
    const limit = limitFor(platform);
    const message = limit && seconds > 0 ? lengthRefusal(limit, seconds) : null;
    if (message) {
      if (!refused.some((item) => item.platform === platform)) refused.push({ platform, message });
    } else {
      destinations.push(platform);
    }
  }

  const reasons = Array.isArray(row.reasons)
    ? row.reasons.filter((reason): reason is string => typeof reason === 'string')
    : [];
  for (const item of refused) {
    if (item.message && !reasons.includes(item.message)) reasons.push(item.message);
  }

  const onlyPlatforms = Array.isArray(row.onlyPlatforms)
    ? row.onlyPlatforms.filter(isPlatform)
    : [];

  return {
    id: row.id,
    title: typeof row.title === 'string' && row.title ? row.title : 'Clip',
    ...(typeof row.description === 'string' && row.description.trim()
      ? { description: row.description.trim() }
      : {}),
    seconds,
    score: Math.max(0, Math.min(100, number(row.score, 0))),
    // A clip shorter than a platform takes, or one no destination can take, is
    // not ready, even when an older build scored it as ready.
    verdict:
      row.verdict === 'ready' &&
      destinations.length > 0 &&
      (seconds === 0 || seconds >= MIN_CLIP_SECONDS)
        ? 'ready'
        : 'hold',
    reasons,
    destinations,
    refused,
    kind,
    addedAt: number(row.addedAt, Date.now()),
    ...(row.job && typeof row.job === 'object' ? { job: row.job } : {}),
    ...(row.clip && typeof row.clip === 'object' ? { clip: row.clip } : {}),
    ...(onlyPlatforms.length > 0 ? { onlyPlatforms } : {}),
  };
}

export function readPool(): PoolEntry[] {
  const store = storage();
  if (!store) return [];
  try {
    const raw = store.getItem(POOL_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return [];
    return parsed
      .map(toEntry)
      .filter((entry): entry is PoolEntry => Boolean(entry))
      .sort((left, right) => right.addedAt - left.addedAt)
      .slice(0, POOL_LIMIT);
  } catch {
    return [];
  }
}

function writePool(list: PoolEntry[]): void {
  const kept = list
    .filter((entry) => Boolean(entry))
    .sort((left, right) => right.addedAt - left.addedAt)
    .slice(0, POOL_LIMIT);
  try {
    storage()?.setItem(POOL_KEY, JSON.stringify(kept));
  } catch {
    // Private mode or a full quota: the pool still works for this page.
  }
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent(POOL_EVENT));
  }
}

/** The pool entry for one checked clip. Only a pass at READY_SCORE is ready. */
export function entryFromDecision(input: {
  id: string;
  title: string;
  seconds: number;
  kind: PoolKind;
  decision: BrainDecision;
  job?: AutoClipJob;
  clip?: StoredLiveClip;
  addedAt?: number;
  onlyPlatforms?: PublishPlatform[];
}): PoolEntry {
  const ready = input.decision.verdict === 'send' && input.decision.score >= READY_SCORE;
  const description = input.decision.metadata.description.trim();
  return {
    id: input.id,
    title: input.decision.metadata.title.trim() || input.title || 'Clip',
    ...(description ? { description } : {}),
    seconds: Math.max(0, Math.round(input.seconds)),
    score: Math.round(input.decision.score),
    verdict: ready ? 'ready' : 'hold',
    reasons: [...input.decision.reasons],
    destinations: [...input.decision.destinations],
    refused: input.decision.refused.map((row) => ({ ...row })),
    kind: input.kind,
    addedAt: input.addedAt ?? Date.now(),
    ...(input.job ? { job: input.job } : {}),
    ...(input.clip ? { clip: input.clip } : {}),
    ...(input.onlyPlatforms && input.onlyPlatforms.length > 0
      ? { onlyPlatforms: [...input.onlyPlatforms] }
      : {}),
  };
}

/** Adds one clip, or updates the row for a clip that is already in the pool. */
export function addToPool(entry: PoolEntry): PoolEntry[] {
  const list = readPool().filter((row) => row.id !== entry.id);
  writePool([entry, ...list]);
  return readPool();
}

/** Replaces one pool clip with another in one write and one event. */
export function replaceInPool(removeId: string, entry: PoolEntry): PoolEntry[] {
  const list = readPool().filter((row) => row.id !== removeId && row.id !== entry.id);
  writePool([entry, ...list]);
  return readPool();
}

export function removeFromPool(id: string): void {
  const list = readPool();
  if (!list.some((row) => row.id === id)) return;
  writePool(list.filter((row) => row.id !== id));
}

export function clearPool(): void {
  writePool([]);
}

export function readyCount(entries: PoolEntry[] = readPool()): number {
  return entries.filter((row) => row.verdict === 'ready').length;
}

/** True when a length fits one destination's own window. */
export function fitsPlatform(platform: PublishPlatform, seconds: number): boolean {
  const limit = limitFor(platform);
  if (!limit) return true;
  // An unknown length is not refused here: the check that made the row already
  // read the file.
  if (!(seconds > 0)) return true;
  return lengthRefusal(limit, seconds) === null;
}

export interface PlatformPool {
  platform: PublishPlatform;
  /** Ready clips that this destination can take. */
  ready: number;
  /** Pool clips this destination refuses, with the sentence that says why. */
  refused: number;
  refusals: PoolRefusal[];
  /** Pool ids that count as ready for this destination. */
  readyIds: string[];
  /** Pool ids that this destination refuses. */
  refusedIds: string[];
}

/**
 * One destination's own pool inside the shared one. Instagram Reels has a tight
 * window of its own, so a clip that is ready for Facebook can still be refused
 * there, and only clips inside 3 to 60 seconds count as ready for it.
 */
export function platformPool(
  platform: PublishPlatform,
  entries: PoolEntry[] = readPool(),
): PlatformPool {
  let ready = 0;
  const refusals: PoolRefusal[] = [];
  const readyIds: string[] = [];
  const refusedIds: string[] = [];
  for (const entry of entries) {
    if (
      entry.verdict === 'ready' &&
      entry.destinations.includes(platform) &&
      fitsPlatform(platform, entry.seconds)
    ) {
      ready += 1;
      readyIds.push(entry.id);
      continue;
    }
    const row = entry.refused.find((item) => item.platform === platform);
    if (row) {
      refusals.push({ ...row });
      refusedIds.push(entry.id);
    }
  }
  return { platform, ready, refused: refusals.length, refusals, readyIds, refusedIds };
}

/** The sentence the pool card shows for Instagram Reels. */
export function reelsMessage(pool: PlatformPool): string {
  const limit = limitFor('instagram');
  const from = limit?.minSeconds ?? MIN_CLIP_SECONDS;
  const to = limit?.maxSeconds ?? 60;
  return `Instagram Reels pool: ${pool.ready} ready, ${pool.refused} refused. A Reel is ${from} to ${to} seconds.`;
}

/** The user's setting: how many ready clips the pool must hold before sending. */
export function clampThreshold(value: number): number {
  if (!Number.isFinite(value)) return DEFAULT_POOL_MIN;
  return Math.max(MIN_POOL_MIN, Math.min(MAX_POOL_MIN, Math.round(value)));
}

export function readThreshold(): number {
  const store = storage();
  if (!store) return DEFAULT_POOL_MIN;
  try {
    const raw = store.getItem(POOL_MIN_KEY);
    if (!raw) return DEFAULT_POOL_MIN;
    return clampThreshold(Number(raw));
  } catch {
    return DEFAULT_POOL_MIN;
  }
}

export function writeThreshold(value: number): number {
  const next = clampThreshold(value);
  try {
    storage()?.setItem(POOL_MIN_KEY, String(next));
  } catch {
    // Private mode: the setting lasts for this page only.
  }
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent(POOL_EVENT));
  }
  return next;
}

export interface PoolStatus {
  entries: PoolEntry[];
  /** Clips the check would send and that score at least READY_SCORE. */
  ready: number;
  /** Clips kept but not ready. */
  held: number;
  threshold: number;
  /** True when the pool holds enough ready clips to release one. */
  enough: boolean;
  /** Instagram Reels has its own count: 3 to 60 seconds only. */
  reels: PlatformPool;
}

export function poolStatus(entries: PoolEntry[] = readPool(), threshold = readThreshold()): PoolStatus {
  const ready = readyCount(entries);
  const min = clampThreshold(threshold);
  return {
    entries,
    ready,
    held: entries.length - ready,
    threshold: min,
    enough: ready >= min,
    reels: platformPool('instagram', entries),
  };
}

/** The sentence both senders use while clips wait. */
export function heldMessage(status: PoolStatus): string {
  const many = status.threshold !== 1;
  return `Held in the pool: ${status.ready} of ${status.threshold} ready clip${many ? 's' : ''}. Nothing posts until ${status.threshold} ${many ? 'are' : 'is'} ready.`;
}

/**
 * Clips that are sending right now. A release skips them, so the same clip
 * cannot go out twice when two senders run in the same page.
 */
const sending = new Set<string>();

export function markSending(ids: string[]): void {
  for (const id of ids) sending.add(id);
}

export function unmarkSending(ids: string[]): void {
  for (const id of ids) sending.delete(id);
}

export function isSending(id: string): boolean {
  return sending.has(id);
}

/** Ready clips, best score first and then oldest first. */
export function orderedReady(entries: PoolEntry[] = readPool()): PoolEntry[] {
  return entries
    .filter((row) => row.verdict === 'ready' && !isSending(row.id))
    .sort((left, right) => right.score - left.score || left.addedAt - right.addedAt);
}

/** The best ready clips for this release, never more than the day's room. */
export function releaseList(room: number, entries: PoolEntry[] = readPool()): PoolEntry[] {
  if (room <= 0) return [];
  return orderedReady(entries).slice(0, room);
}
