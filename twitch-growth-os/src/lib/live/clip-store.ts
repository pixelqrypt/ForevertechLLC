/**
 * Finished live clips are kept in the same IndexedDB database as other local
 * video files, with a small metadata list in localStorage for quick reads.
 * A clip has to still be there after Stop, a reload or another tab — not only
 * in the tab's memory.
 */
import type { Cue } from '@/lib/autoclip/types';
import { deleteVideoFile, getVideoFile, putVideoFile } from '@/lib/sources/db';

const KEY = 'tgos.live.clips.v1';
/** Newest clips kept; older files are deleted so the device does not fill up. */
export const STORED_CLIP_LIMIT = 12;

export interface StoredLiveClip {
  id: string;
  title: string;
  /** The words heard inside the clip; used for the post's text. */
  caption?: string;
  /** Timed subtitle lines on the clip's own clock (0 = first frame). */
  cues?: Cue[];
  createdAt: number;
  seconds: number;
  ext: string;
  note: string;
  size: number;
}

function isClip(value: unknown): value is StoredLiveClip {
  if (!value || typeof value !== 'object') return false;
  const clip = value as Partial<StoredLiveClip>;
  return (
    typeof clip.id === 'string' &&
    typeof clip.title === 'string' &&
    typeof clip.createdAt === 'number' &&
    typeof clip.seconds === 'number' &&
    typeof clip.ext === 'string' &&
    typeof clip.note === 'string' &&
    typeof clip.size === 'number'
  );
}

function read(): StoredLiveClip[] {
  try {
    const raw = window.localStorage.getItem(KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as unknown;
    return Array.isArray(parsed) ? parsed.filter(isClip) : [];
  } catch {
    return [];
  }
}

function write(clips: StoredLiveClip[]): void {
  try {
    window.localStorage.setItem(KEY, JSON.stringify(clips));
  } catch {
    // Private mode or a full quota: the clip still works for this session.
  }
}

/** Newest first. */
export function listStoredClips(): StoredLiveClip[] {
  return read().sort((a, b) => b.createdAt - a.createdAt);
}

/** Stores the bytes and the entry; false when this browser refused the file. */
export async function saveStoredClip(clip: StoredLiveClip, blob: Blob): Promise<boolean> {
  try {
    await putVideoFile(clip.id, blob);
  } catch {
    return false;
  }
  const kept = [clip, ...read().filter((item) => item.id !== clip.id)].slice(0, STORED_CLIP_LIMIT);
  const dropped = read().filter((item) => !kept.some((keptClip) => keptClip.id === item.id));
  for (const item of dropped) void deleteVideoFile(item.id).catch(() => undefined);
  write(kept);
  return true;
}

export async function storedClipBlob(id: string): Promise<Blob | null> {
  return await getVideoFile(id).catch(() => null);
}

export async function deleteStoredClip(id: string): Promise<void> {
  write(read().filter((item) => item.id !== id));
  await deleteVideoFile(id).catch(() => undefined);
}
