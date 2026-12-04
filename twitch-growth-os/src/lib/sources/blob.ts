import type { VideoSource } from '@/types/twitch-growth';
import { getVideoFile } from './db';

/** Files that could not be persisted (quota, private mode) live for this session. */
const sessionFiles = new Map<string, Blob>();

export function rememberSessionFile(id: string, blob: Blob): void {
  sessionFiles.set(id, blob);
}

export function forgetSessionFile(id: string): void {
  sessionFiles.delete(id);
}

export function sessionFile(id: string): Blob | null {
  return sessionFiles.get(id) ?? null;
}

/**
 * Bytes for a source: the IndexedDB copy of a local file, or a fetch of a direct
 * video URL. Returns null when the source has no bytes the browser can read
 * (YouTube/Twitch/Vimeo pages, or a file added in another browser).
 */
export async function loadSourceBlob(source: VideoSource): Promise<Blob | null> {
  if (source.kind === 'file' || source.hasLocalFile) {
    const local = sessionFiles.get(source.id) ?? (await getVideoFile(source.id).catch(() => null));
    if (local) return local;
  }

  if (source.kind === 'direct' && source.url) {
    let response: Response;
    try {
      response = await fetch(source.url);
    } catch {
      throw new Error(
        'That host did not allow this browser to download the video (CORS). Download the file and add it from disk instead.',
      );
    }
    if (!response.ok) throw new Error(`Downloading the video failed (${response.status}).`);
    return await response.blob();
  }

  return null;
}
