import { tidyMetadata } from './check';
import type { ClipMetadata } from './types';

const MAX_TITLE = 100;
const INIT_URL =
  'https://www.googleapis.com/upload/youtube/v3/videos?uploadType=resumable&part=snippet,status';

/** YouTube rejects titles over 100 characters; trim without breaking mid-word. */
export function normaliseTitle(title: string): string {
  const clean = title.replace(/\s+/g, ' ').trim();
  if (!clean) return 'Untitled clip';
  if (clean.length <= MAX_TITLE) return clean;
  const cut = clean.slice(0, MAX_TITLE - 1);
  const lastSpace = cut.lastIndexOf(' ');
  const base = lastSpace > MAX_TITLE * 0.6 ? cut.slice(0, lastSpace) : cut;
  return `${base.trimEnd()}…`;
}

function googleMessage(text: string): string | null {
  try {
    const payload = JSON.parse(text) as { error?: { message?: unknown } };
    const message = payload?.error?.message;
    return typeof message === 'string' ? message : null;
  } catch {
    return null;
  }
}

async function describeFailure(response: Response, stage: string): Promise<string> {
  const text = await response.text().catch(() => '');
  const message = googleMessage(text) ?? text.slice(0, 240) ?? response.statusText;
  if (response.status === 401) {
    return `YouTube rejected the token while trying to ${stage} (401). ${message}`;
  }
  if (response.status === 403) {
    return `YouTube refused to ${stage} (403). The token may lack youtube.upload, the channel may be unverified, or the quota is exhausted. ${message}`;
  }
  return `Could not ${stage} (${response.status}). ${message}`;
}

function putSession(url: string, file: Blob, onProgress?: (ratio: number) => void): Promise<string> {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open('PUT', url, true);
    xhr.setRequestHeader('Content-Type', file.type || 'video/mp4');
    xhr.upload.onprogress = (event) => {
      if (event.lengthComputable && event.total > 0) {
        onProgress?.(Math.min(1, event.loaded / event.total));
      }
    };
    xhr.onload = () => {
      if (xhr.status < 200 || xhr.status >= 300) {
        const message = googleMessage(xhr.responseText) ?? xhr.responseText.slice(0, 240);
        reject(new Error(`YouTube stopped accepting bytes (${xhr.status}). ${message}`));
        return;
      }
      try {
        const body = JSON.parse(xhr.responseText) as { id?: unknown };
        if (typeof body.id === 'string' && body.id) {
          resolve(body.id);
          return;
        }
      } catch {
        // Fall through to the explicit error below.
      }
      reject(new Error('YouTube accepted the upload but did not return a video id.'));
    };
    xhr.onerror = () => {
      reject(
        new Error(
          'The video transfer to YouTube failed. A browser upload only works when googleapis.com allows this origin (CORS) and the connection stays up.',
        ),
      );
    };
    xhr.ontimeout = () => reject(new Error('The YouTube upload timed out.'));
    xhr.send(file);
  });
}

export interface YouTubeUploadOptions {
  accessToken: string;
  file: Blob;
  metadata: ClipMetadata;
  onProgress?: (ratio: number) => void;
}

/**
 * Resumable upload to YouTube, exactly as documented for the Data API:
 * POST the metadata, then PUT the bytes to the returned session URI.
 * This is the one destination that works from a static page with a user token.
 */
export async function uploadToYouTube(
  options: YouTubeUploadOptions,
): Promise<{ videoId: string; url: string }> {
  const token = options.accessToken.trim();
  if (!token) throw new Error('A YouTube OAuth token with youtube.upload is required.');

  // Tidy here as well as in the panel: every upload path passes this point, so
  // a shouted title or a pile of hashtags cannot slip through from a caller.
  const metadata = tidyMetadata(options.metadata);
  const snippet = {
    title: normaliseTitle(metadata.title),
    description: metadata.description.slice(0, 5000),
    tags: metadata.tags.slice(0, 15),
    categoryId: metadata.categoryId || '20',
  };

  let init: Response;
  try {
    init = await fetch(INIT_URL, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json; charset=UTF-8',
        'X-Upload-Content-Type': options.file.type || 'video/mp4',
        'X-Upload-Content-Length': String(options.file.size),
      },
      body: JSON.stringify({
        snippet,
        status: { privacyStatus: options.metadata.privacy, selfDeclaredMadeForKids: false },
      }),
    });
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error);
    throw new Error(
      `Could not reach YouTube to start the upload. This needs googleapis.com to allow this origin (CORS) and a working connection. ${detail}`,
    );
  }

  if (!init.ok) throw new Error(await describeFailure(init, 'start the upload'));

  const location = init.headers.get('Location');
  if (!location) {
    throw new Error('YouTube did not return an upload session URL, so the video was not sent.');
  }

  const videoId = await putSession(location, options.file, options.onProgress);
  return { videoId, url: `https://www.youtube.com/shorts/${videoId}` };
}
