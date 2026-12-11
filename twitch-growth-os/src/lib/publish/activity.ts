/**
 * The live state of auto-send, shown on the AutoClip & Publish tab.
 *
 * A send runs in the browser, so its progress exists only while this page is
 * open. Every change is written to localStorage, so the card reads the same
 * state after a tab switch. The video itself cannot be stored there, so its
 * preview is kept in memory and shows only for a clip this page still holds.
 */
import type { PublishPlatform, PublishResult } from './types';

export const SEND_ACTIVITY_KEY = 'tgos.publish.activity.v1';
/** Fired after each change, so an open card redraws at once. */
export const SEND_ACTIVITY_EVENT = 'tgos:send-activity';

export type SendStage = 'processing' | 'waiting' | 'sending' | 'done' | 'failed';
export type SendDestinationState = 'waiting' | 'sending' | 'done' | 'failed';

export interface SendDestination {
  platform: PublishPlatform;
  state: SendDestinationState;
  message?: string;
}

export interface SendActivity {
  /** The clip id: one entry per clip, so a resend updates its own row. */
  id: string;
  title: string;
  fileName: string;
  size: number;
  seconds: number;
  stage: SendStage;
  /** 0 to 1 of the step in this stage: the cut, the upload or the publish. */
  progress: number;
  startedAt: number;
  updatedAt: number;
  /** The time slot while the clip waits its turn. */
  at?: number;
  message?: string;
  destinations: SendDestination[];
}

/** Only the newest few matter: the card shows one send and its last results. */
const KEEP = 6;
const STAGES = new Set<SendStage>(['processing', 'waiting', 'sending', 'done', 'failed']);
const DESTINATION_STATES = new Set<SendDestinationState>([
  'waiting',
  'sending',
  'done',
  'failed',
]);
const PLATFORMS = new Set<PublishPlatform>([
  'youtube',
  'tiktok',
  'instagram',
  'x',
  'facebook',
  'linkedin',
  'custom',
]);

/** Blob URLs for the clips this page can still play, keyed by clip id. */
const previews = new Map<string, string>();

function store(): Storage | null {
  try {
    return typeof window === 'undefined' ? null : window.localStorage;
  } catch {
    return null;
  }
}

function number(value: unknown, fallback: number): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : fallback;
}

function toDestination(value: unknown): SendDestination | null {
  if (!value || typeof value !== 'object') return null;
  const row = value as { platform?: unknown; state?: unknown; message?: unknown };
  if (typeof row.platform !== 'string' || !PLATFORMS.has(row.platform as PublishPlatform)) {
    return null;
  }
  const state = DESTINATION_STATES.has(row.state as SendDestinationState)
    ? (row.state as SendDestinationState)
    : 'waiting';
  return {
    platform: row.platform as PublishPlatform,
    state,
    ...(typeof row.message === 'string' && row.message ? { message: row.message } : {}),
  };
}

function toActivity(value: unknown): SendActivity | null {
  if (!value || typeof value !== 'object') return null;
  const row = value as Partial<SendActivity>;
  if (typeof row.id !== 'string' || !row.id) return null;
  if (!STAGES.has(row.stage as SendStage)) return null;
  return {
    id: row.id,
    title: typeof row.title === 'string' && row.title ? row.title : 'Clip',
    fileName: typeof row.fileName === 'string' ? row.fileName : '',
    size: number(row.size, 0),
    seconds: number(row.seconds, 0),
    stage: row.stage as SendStage,
    progress: Math.min(1, Math.max(0, number(row.progress, 0))),
    startedAt: number(row.startedAt, Date.now()),
    updatedAt: number(row.updatedAt, Date.now()),
    ...(typeof row.at === 'number' ? { at: row.at } : {}),
    ...(typeof row.message === 'string' && row.message ? { message: row.message } : {}),
    destinations: Array.isArray(row.destinations)
      ? row.destinations.map(toDestination).filter((entry): entry is SendDestination => Boolean(entry))
      : [],
  };
}

export function readSendActivity(): SendActivity[] {
  const storage = store();
  if (!storage) return [];
  try {
    const raw = storage.getItem(SEND_ACTIVITY_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return [];
    return parsed
      .map(toActivity)
      .filter((entry): entry is SendActivity => Boolean(entry))
      .slice(0, KEEP);
  } catch {
    return [];
  }
}

function writeSendActivity(list: SendActivity[]): void {
  const kept = list.slice(0, KEEP);
  // No preview outlives its entry: the browser is told to free the file.
  for (const [id, url] of previews) {
    if (!kept.some((entry) => entry.id === id)) {
      URL.revokeObjectURL(url);
      previews.delete(id);
    }
  }
  try {
    store()?.setItem(SEND_ACTIVITY_KEY, JSON.stringify(kept));
  } catch {
    // Private mode or a full quota: the card still updates in this tab.
  }
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent(SEND_ACTIVITY_EVENT));
  }
}

/** One row per destination the user picked, with a refused one marked at once. */
export function sendDestinations(
  platforms: PublishPlatform[],
  refused: Array<{ platform: PublishPlatform; message: string }> = [],
): SendDestination[] {
  return platforms.map((platform) => {
    const no = refused.find((row) => row.platform === platform);
    return no
      ? { platform, state: 'failed', message: no.message }
      : { platform, state: 'waiting' };
  });
}

/** Adds a clip to the card, or moves a resend back to the top. */
export function startSend(input: {
  id: string;
  title: string;
  fileName: string;
  size: number;
  seconds: number;
  destinations: SendDestination[];
  stage?: SendStage;
}): string {
  const now = Date.now();
  const entry: SendActivity = {
    id: input.id,
    title: input.title,
    fileName: input.fileName,
    size: input.size,
    seconds: input.seconds,
    stage: input.stage ?? 'processing',
    progress: 0,
    startedAt: now,
    updatedAt: now,
    destinations: input.destinations,
  };
  writeSendActivity([entry, ...readSendActivity().filter((row) => row.id !== input.id)]);
  return entry.id;
}

/** Changes one clip's row, and moves it to the top: it is the one acting now. */
export function patchSend(id: string, patch: Partial<Omit<SendActivity, 'id'>>): void {
  const list = readSendActivity();
  const found = list.find((entry) => entry.id === id);
  if (!found) return;
  const updated = { ...found, ...patch, updatedAt: Date.now() };
  writeSendActivity([updated, ...list.filter((entry) => entry.id !== id)]);
}

/** Marks the destinations a step has reached, such as the relay or YouTube. */
export function markDestinations(
  id: string,
  platforms: PublishPlatform[],
  state: SendDestinationState,
): void {
  const wanted = new Set(platforms);
  const list = readSendActivity();
  let seen = false;
  const next = list.map((entry) => {
    if (entry.id !== id) return entry;
    seen = true;
    return {
      ...entry,
      updatedAt: Date.now(),
      destinations: entry.destinations.map((row) =>
        wanted.has(row.platform) ? { ...row, state } : row,
      ),
    };
  });
  if (!seen) return;
  writeSendActivity(next);
}

/**
 * Closes a clip's row with what each destination answered. One posted
 * destination is enough for the clip to count as sent; the rest keep their own
 * word, so a mixed run stays readable.
 */
export function finishSend(id: string, results: PublishResult[]): void {
  const list = readSendActivity();
  let seen = false;
  const next = list.map((entry) => {
    if (entry.id !== id) return entry;
    seen = true;
    const destinations = entry.destinations.map((row) => {
      const answer = results.find((result) => result.platform === row.platform);
      if (!answer) return row;
      return {
        ...row,
        state: answer.ok ? ('done' as const) : ('failed' as const),
        message: answer.message,
      };
    });
    const failed = destinations.filter((row) => row.state === 'failed');
    const posted = destinations.some((row) => row.state === 'done');
    return {
      ...entry,
      updatedAt: Date.now(),
      stage: posted ? ('done' as const) : ('failed' as const),
      progress: posted ? 1 : entry.progress,
      message:
        posted && failed.length === 0
          ? 'Every destination took the clip.'
          : failed.length > 0
            ? failed[0].message
            : 'No destination answered.',
      destinations,
    };
  });
  if (!seen) return;
  writeSendActivity(next);
}

/** Keeps the clip's own video for the card, so the user sees what is going out. */
export function rememberPreview(id: string, blob: Blob): string | null {
  try {
    const old = previews.get(id);
    if (old) URL.revokeObjectURL(old);
    const url = URL.createObjectURL(blob);
    previews.set(id, url);
    return url;
  } catch {
    return null;
  }
}

/** The video for a clip this page still holds; undefined after a reload. */
export function previewOf(id: string): string | undefined {
  return previews.get(id);
}
