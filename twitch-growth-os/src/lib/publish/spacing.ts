/**
 * Spacing for auto-send.
 *
 * Platforms count posts per day, and YouTube's upload quota is the tightest of
 * them (about six uploads a day). A run that cuts ten clips must not send them
 * all at once. Every send asks for a slot: the first one is now, and each later
 * one is one full gap after the one before. The day's count and the last slot
 * are kept in localStorage, so a reload keeps both the spacing and the total.
 */

export const PACE_KEY = 'tgos.publish.pace.v1';
/** Fired after today's count is reset, so open cards and senders refresh. */
export const PACE_EVENT = 'tgos:pace';

/** 20 minutes apart and six a day keeps a run under YouTube's upload quota. */
export const DEFAULT_GAP_MINUTES = 20;
export const DEFAULT_PER_DAY = 6;

export interface PaceLimits {
  /** Minutes between two auto-posts. 0 sends straight away. */
  gapMinutes: number;
  /** Clips per local calendar day, counted once per clip. */
  perDay: number;
}

export interface PublishPace {
  /** Local calendar day that `count` belongs to, as YYYY-MM-DD. */
  day: string;
  count: number;
  /** When the last slot was handed out, so a reload keeps the gap. */
  lastAt: number;
}

export type Slot = { ok: true; at: number } | { ok: false; at: number; message: string };

type Store = Pick<Storage, 'getItem' | 'setItem'>;

function pad(value: number): string {
  return value < 10 ? `0${value}` : String(value);
}

export function dayKey(at: number): string {
  const date = new Date(at);
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

/** Keeps a stored limit usable: a gap of at most a day, at least one clip a day. */
export function clampLimits(limits: PaceLimits): PaceLimits {
  const gap = Math.round(limits.gapMinutes);
  const perDay = Math.round(limits.perDay);
  return {
    gapMinutes: Number.isFinite(gap) ? Math.min(1440, Math.max(0, gap)) : DEFAULT_GAP_MINUTES,
    perDay: Number.isFinite(perDay) ? Math.min(48, Math.max(1, perDay)) : DEFAULT_PER_DAY,
  };
}

function defaultStore(): Store | null {
  try {
    return typeof window === 'undefined' ? null : window.localStorage;
  } catch {
    return null;
  }
}

export function readPace(now: number, store: Store | null = defaultStore()): PublishPace {
  const day = dayKey(now);
  const fallback: PublishPace = { day, count: 0, lastAt: 0 };
  if (!store) return fallback;
  try {
    const raw = store.getItem(PACE_KEY);
    if (!raw) return fallback;
    const parsed = JSON.parse(raw) as Partial<PublishPace> | null;
    const lastAt = typeof parsed?.lastAt === 'number' && parsed.lastAt > 0 ? parsed.lastAt : 0;
    const storedDay = typeof parsed?.day === 'string' ? parsed.day : day;
    const count =
      typeof parsed?.count === 'number' && parsed.count > 0 ? Math.floor(parsed.count) : 0;
    // A new day starts the count again, but the gap still runs over midnight.
    return { day, count: storedDay === day ? count : 0, lastAt };
  } catch {
    return fallback;
  }
}

function writePace(pace: PublishPace, store: Store | null): void {
  if (!store) return;
  try {
    store.setItem(PACE_KEY, JSON.stringify(pace));
  } catch {
    // Private mode or a full quota: the spacing holds for this page only.
  }
}

/** When the next free slot opens, without taking it. */
export function nextSlot(
  limits: PaceLimits,
  now: number,
  store: Store | null = defaultStore(),
): number {
  const safe = clampLimits(limits);
  const pace = readPace(now, store);
  return Math.max(now, pace.lastAt + safe.gapMinutes * 60_000);
}

/** Clips used today, the day's limit, and when the next clip may go. */
export function paceSummary(
  limits: PaceLimits,
  now: number,
  store: Store | null = defaultStore(),
): { used: number; limit: number; nextAt: number } {
  const safe = clampLimits(limits);
  const pace = readPace(now, store);
  return {
    used: pace.count,
    limit: safe.perDay,
    nextAt: Math.max(now, pace.lastAt + safe.gapMinutes * 60_000),
  };
}

/**
 * Takes the next slot. The slot counts against the day at once, so two clips
 * that finish together cannot take the same one, and a failed upload keeps it —
 * a refusal counts against a platform's limit too.
 */
export function reserveSlot(
  limits: PaceLimits,
  now: number,
  store: Store | null = defaultStore(),
): Slot {
  const safe = clampLimits(limits);
  const pace = readPace(now, store);
  const at = Math.max(now, pace.lastAt + safe.gapMinutes * 60_000);
  if (pace.count >= safe.perDay) {
    return {
      ok: false,
      at,
      message: `Auto-send has used today's ${safe.perDay} clip${
        safe.perDay === 1 ? '' : 's'
      }. Press “Reset today” in Auto-send progress to send again now, raise “Most clips per day” in “1 · Where clips go”, or post this clip by hand.`,
    };
  }
  writePace({ day: pace.day, count: pace.count + 1, lastAt: at }, store);
  return { ok: true, at };
}

/** Clears today's count and the wait, so the next clip can go now. */
export function resetPace(now: number, store: Store | null = defaultStore()): PublishPace {
  const pace: PublishPace = { day: dayKey(now), count: 0, lastAt: 0 };
  writePace(pace, store);
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent(PACE_EVENT));
  }
  return pace;
}

/** A clock time for a message, for example 14:05. */
export function formatSlotTime(at: number): string {
  const date = new Date(at);
  return `${pad(date.getHours())}:${pad(date.getMinutes())}`;
}
