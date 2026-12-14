/**
 * Puts one clip in Vercel Blob so the relay can hand Facebook or Instagram a
 * public link.
 *
 * Instagram and Facebook fetch the video themselves, and a Vercel function
 * refuses a body bigger than 4.5 MB. The file therefore goes straight from this
 * browser to the store; the site's own route only issues the key.
 *
 * The key is asked for here, by hand, instead of through the library's
 * `handleUploadUrl`: the library turns every refusal into "Failed to retrieve
 * the client token", which tells nobody what to fix. The route answers with the
 * real reason (no store, an ended Facebook sign-in, a wrong relay token), and
 * that sentence reaches the screen.
 */
import { put } from '@vercel/blob/client';

export interface BlobUploadOptions {
  /** The relay token or Facebook sign-in, checked by /api/blob-upload. */
  token?: string;
  onProgress?: (ratio: number) => void;
}

/** Where the site's route issues one key. */
const KEY_URL = '/api/blob-upload';

interface KeyAnswer {
  clientToken?: unknown;
  message?: unknown;
}

/** Asks the route for one upload key, or throws with the route's reason. */
async function askForKey(pathname: string, token?: string): Promise<string> {
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  if (token) headers.Authorization = `Bearer ${token}`;

  let response: Response;
  try {
    response = await fetch(KEY_URL, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        type: 'blob.generate-client-token',
        payload: { pathname, clientPayload: null, multipart: true },
      }),
    });
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error);
    throw new Error(`The site could not be reached to start the upload. ${detail}`);
  }

  const answer = (await response.json().catch(() => null)) as KeyAnswer | null;
  const key = typeof answer?.clientToken === 'string' ? answer.clientToken : '';
  if (response.ok && key) return key;

  const reason = typeof answer?.message === 'string' ? answer.message.trim() : '';
  throw new Error(
    reason || `The upload key was refused (${response.status} ${response.statusText}).`,
  );
}

/** Uploads the clip and returns its public https URL. */
export async function uploadClipToBlob(
  file: Blob,
  fileName: string,
  options: BlobUploadOptions = {},
): Promise<string> {
  const safeName = (fileName || 'clip.mp4').replace(/[^a-zA-Z0-9._-]/g, '-').slice(-80);
  const token = options.token?.trim() || undefined;
  const clientToken = await askForKey(safeName, token);

  const result = await put(safeName, file, {
    access: 'public',
    token: clientToken,
    multipart: true,
    contentType: file.type || 'video/mp4',
    onUploadProgress: options.onProgress
      ? (event) => options.onProgress?.(event.percentage / 100)
      : undefined,
  });
  return result.url;
}
