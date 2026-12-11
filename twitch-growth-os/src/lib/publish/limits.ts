/**
 * The caps each platform puts on posts, and the ledger that keeps auto-send
 * under them.
 *
 * A long run of clips is only worth something if the platforms take the posts.
 * Every platform caps published posts in a rolling window, and the app's own
 * "Most clips per day" cannot know those numbers. This file holds the ones the
 * platform documents itself, counts what this browser really posted, and refuses
 * a destination that has no room left instead of letting the platform answer
 * with an error.
 *
 * Numbers and where they come from:
 *   YouTube   100 videos.insert calls a day per Google Cloud project, in its own
 *             quota bucket (developers.google.com/youtube/v3/determine_quota_cost)
 *   Instagram 50 published posts in a rolling 24 hours for the Instagram login
 *             path (developers.facebook.com/docs/instagram-platform)
 *
 * Facebook Pages, TikTok, X and LinkedIn do not publish a simple daily post cap
 * for this path, so no cap is invented for them: the user's own day limit paces
 * them, and a refusal still teaches the learner. A cap that is not in this table
 * is null, and the card says "your own limit only".
 */
import { platformLabel } from './platforms';
import type { PublishPlatform } from './types';

export const POST_LEDGER_KEY = 'tgos.publish.posts.v1';
/** A week is enough: every window here is a day. */
const KEEP_DAYS = 7;
const DAY_MS = 24 * 60 * 60 * 1000;

export interface PlatformCap {
  /** Posts allowed inside the window. */
  cap: number;
  windowMs: number;
  /** Plain words for the card. */
  label: string;
  /** Where the number comes from, for a person who wants to check it. */
  source: string;
}

export const PLATFORM_CAPS: Partial<Record<PublishPlatform, PlatformCap>> = {
  youtube: {
    cap: 100,
    windowMs: DAY_MS,
    label: '100 uploads a day',
    source: 'YouTube Data API: videos.insert has its own bucket of 100 calls a day',
  },
  instagram: {
    cap: 50,
    windowMs: DAY_MS,
    label: '50 posts in a rolling 24 hours',
    source: 'Meta content publishing: 50 published posts per 24 hours',
  },
};

export interface PostRow {
  platform: PublishPlatform;
  at: number;
}

type Store = Pick<Storage, 'getItem' | 'setItem'>;

function defaultStore(): Store | null {
  try {
    return typeof window === 'undefined' ? null : window.localStorage;
  } catch {
    return null;
  }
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

export function readPostLedger(
  store: Store | null = defaultStore(),
  now = Date.now(),
): PostRow[] {
  if (!store) return [];
  try {
    const raw = store.getItem(POST_LEDGER_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return [];
    const oldest = now - KEEP_DAYS * DAY_MS;
    return parsed
      .filter(
        (row): row is PostRow =>
          Boolean(row) &&
          isPlatform((row as PostRow).platform) &&
          typeof (row as PostRow).at === 'number' &&
          (row as PostRow).at > oldest,
      )
      .sort((left, right) => right.at - left.at);
  } catch {
    return [];
  }
}

/** Counts a post the platform accepted. A refused upload takes no room. */
export function notePost(
  platform: PublishPlatform,
  at = Date.now(),
  store: Store | null = defaultStore(),
): void {
  if (!store) return;
  try {
    const rows = [{ platform, at }, ...readPostLedger(store, at)].slice(0, 500);
    store.setItem(POST_LEDGER_KEY, JSON.stringify(rows));
  } catch {
    // Private mode or a full quota: the cap cannot be counted on this device.
  }
}

export interface PlatformRoom {
  platform: PublishPlatform;
  /** Null when the platform publishes no simple cap for this path. */
  cap: number | null;
  windowMs: number;
  used: number;
  /** Null when there is no cap to fill. */
  left: number | null;
  /** When the oldest post in the window leaves it, so room opens. */
  nextAt: number | null;
  label: string;
}

export function roomFor(
  platform: PublishPlatform,
  now = Date.now(),
  store: Store | null = defaultStore(),
): PlatformRoom {
  const rule = PLATFORM_CAPS[platform];
  const rows = readPostLedger(store, now);
  if (!rule) {
    return {
      platform,
      cap: null,
      windowMs: DAY_MS,
      used: rows.filter((row) => row.platform === platform).length,
      left: null,
      nextAt: null,
      label: 'your own daily limit only',
    };
  }
  const inside = rows
    .filter((row) => row.platform === platform && now - row.at < rule.windowMs)
    .sort((left, right) => left.at - right.at);
  const used = inside.length;
  const left = Math.max(0, rule.cap - used);
  return {
    platform,
    cap: rule.cap,
    windowMs: rule.windowMs,
    used,
    left,
    nextAt: left > 0 ? null : inside[0] ? inside[0].at + rule.windowMs : null,
    label: rule.label,
  };
}

export interface RoomRefusal {
  platform: PublishPlatform;
  message: string;
}

/**
 * Drops the destinations that have no room left, with a message that names the
 * limit and when the next slot opens. Everything else goes through unchanged.
 */
export function filterByRoom(
  platforms: PublishPlatform[],
  now = Date.now(),
  store: Store | null = defaultStore(),
): { allowed: PublishPlatform[]; refused: RoomRefusal[] } {
  const allowed: PublishPlatform[] = [];
  const refused: RoomRefusal[] = [];
  for (const platform of platforms) {
    const room = roomFor(platform, now, store);
    if (room.left === null || room.left > 0) {
      allowed.push(platform);
      continue;
    }
    const opensAt = room.nextAt
      ? `${new Date(room.nextAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}`
      : 'later';
    refused.push({
      platform,
      message: `${platformLabel(platform)} takes ${room.label}, and this browser already used ${room.used} of them. This clip skips ${platformLabel(platform)}; room opens at ${opensAt}. Post it by hand now if it cannot wait.`,
    });
  }
  return { allowed, refused };
}

/** One line per platform for the long-run card. */
export function capLines(platforms: PublishPlatform[]): string[] {
  return platforms.map((platform) => {
    const rule = PLATFORM_CAPS[platform];
    return rule
      ? `${platformLabel(platform)}: ${rule.label} (the platform's own limit).`
      : `${platformLabel(platform)}: no published daily cap, so your own day limit paces it.`;
  });
}
