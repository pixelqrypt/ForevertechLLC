/**
 * The AutoClip page keeps its work when the tab is left.
 *
 * The list of moments, the transcript and the settings are small, so they live
 * in localStorage. Finished clips are video files, so their bytes live in
 * IndexedDB next to the other local videos. A batch that was still running when
 * the page closed is written down as `pending`, and the page cuts it again when
 * it opens.
 *
 * A browser cannot keep working with no page open. This module makes leaving
 * the tab safe: switching tabs keeps the work, and closing the tab resumes it
 * on the next visit instead of throwing it away.
 */
import { deleteVideoFile, getVideoFile, putVideoFile } from '@/lib/sources/db';
import { clampMaxSeconds, type AutoClipCandidate, type AutoClipJob, type AutoClipSettings } from './types';

const KEY = 'tgos.autoclip.session.v1';
const CLIPS_KEY = 'tgos.autoclip.clips.v1';
const CLIP_PREFIX = 'autoclip:';
/** Newest finished clips kept on the device; older files are deleted. */
export const SAVED_CLIP_LIMIT = 12;

export interface AutoClipSession {
  sourceId: string;
  candidates: AutoClipCandidate[];
  transcript: string;
  settings: AutoClipSettings;
  windowStartMs: number;
  windowMinutes: number;
  windowCount: number;
  /** Jobs the user asked for that had not finished when the page closed. */
  pending: AutoClipJob[];
  savedAt: number;
}

function isCandidate(value: unknown): value is AutoClipCandidate {
  if (!value || typeof value !== 'object') return false;
  const row = value as Partial<AutoClipCandidate>;
  return (
    typeof row.id === 'string' &&
    typeof row.startMs === 'number' &&
    typeof row.endMs === 'number' &&
    typeof row.score === 'number' &&
    typeof row.reason === 'string'
  );
}

function isJob(value: unknown): value is AutoClipJob {
  if (!isCandidate(value)) return false;
  const row = value as Partial<AutoClipJob>;
  return typeof row.caption === 'string' && typeof row.title === 'string';
}

function isSettings(value: unknown): value is AutoClipSettings {
  if (!value || typeof value !== 'object') return false;
  const row = value as Partial<AutoClipSettings>;
  return (
    typeof row.count === 'number' &&
    typeof row.minSeconds === 'number' &&
    typeof row.maxSeconds === 'number' &&
    typeof row.burnCaptions === 'boolean' &&
    (row.aspect === 'vertical' || row.aspect === 'landscape' || row.aspect === 'square')
  );
}

/** The last saved page, or null when there is nothing worth restoring. */
export function readSession(): AutoClipSession | null {
  try {
    const raw = window.localStorage.getItem(KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<AutoClipSession>;
    if (!parsed || typeof parsed.sourceId !== 'string' || !parsed.sourceId) return null;
    if (!isSettings(parsed.settings)) return null;
    return {
      sourceId: parsed.sourceId,
      candidates: Array.isArray(parsed.candidates) ? parsed.candidates.filter(isCandidate) : [],
      transcript: typeof parsed.transcript === 'string' ? parsed.transcript : '',
      settings: { ...parsed.settings, maxSeconds: clampMaxSeconds(parsed.settings.maxSeconds) },
      windowStartMs: typeof parsed.windowStartMs === 'number' ? parsed.windowStartMs : 0,
      windowMinutes: typeof parsed.windowMinutes === 'number' ? parsed.windowMinutes : 1,
      windowCount: typeof parsed.windowCount === 'number' ? parsed.windowCount : 12,
      pending: Array.isArray(parsed.pending) ? parsed.pending.filter(isJob) : [],
      savedAt: typeof parsed.savedAt === 'number' ? parsed.savedAt : 0,
    };
  } catch {
    return null;
  }
}

export function saveSession(session: AutoClipSession): void {
  try {
    window.localStorage.setItem(KEY, JSON.stringify(session));
  } catch {
    // Private mode or a full quota: the page still works for this visit.
  }
}

function readClipIds(): string[] {
  try {
    const raw = window.localStorage.getItem(CLIPS_KEY);
    const parsed = raw ? (JSON.parse(raw) as unknown) : [];
    return Array.isArray(parsed) ? parsed.filter((id): id is string => typeof id === 'string') : [];
  } catch {
    return [];
  }
}

function writeClipIds(ids: string[]): void {
  try {
    window.localStorage.setItem(CLIPS_KEY, JSON.stringify(ids));
  } catch {
    // Ignore: the clip still downloads in this visit.
  }
}

/** Stores a finished clip so it is still there after a reload or a closed tab. */
export async function saveClip(id: string, blob: Blob): Promise<boolean> {
  try {
    await putVideoFile(`${CLIP_PREFIX}${id}`, blob);
  } catch {
    return false;
  }
  const kept = [id, ...readClipIds().filter((item) => item !== id)].slice(0, SAVED_CLIP_LIMIT);
  const dropped = readClipIds().filter((item) => !kept.includes(item));
  for (const item of dropped) void deleteVideoFile(`${CLIP_PREFIX}${item}`).catch(() => undefined);
  writeClipIds(kept);
  return true;
}

export async function readClip(id: string): Promise<Blob | null> {
  return await getVideoFile(`${CLIP_PREFIX}${id}`).catch(() => null);
}

export async function deleteClip(id: string): Promise<void> {
  writeClipIds(readClipIds().filter((item) => item !== id));
  await deleteVideoFile(`${CLIP_PREFIX}${id}`).catch(() => undefined);
}
