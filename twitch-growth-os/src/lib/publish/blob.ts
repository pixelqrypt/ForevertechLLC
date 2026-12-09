/**
 * Puts one clip in Vercel Blob so the relay can hand Facebook or Instagram a
 * public link.
 *
 * Instagram and Facebook fetch the video themselves, and a Vercel function
 * refuses a body bigger than 4.5 MB. The file therefore goes straight from this
 * browser to the store; the site's own route only issues the key.
 */
import { upload } from '@vercel/blob/client';

export interface BlobUploadOptions {
  /** The relay token, checked by /api/blob-upload before it issues a key. */
  token?: string;
  onProgress?: (ratio: number) => void;
}

/** Uploads the clip and returns its public https URL. */
export async function uploadClipToBlob(
  file: Blob,
  fileName: string,
  options: BlobUploadOptions = {},
): Promise<string> {
  const safeName = (fileName || 'clip.mp4').replace(/[^a-zA-Z0-9._-]/g, '-').slice(-80);
  const result = await upload(safeName, file, {
    access: 'public',
    handleUploadUrl: '/api/blob-upload',
    multipart: true,
    contentType: file.type || 'video/mp4',
    headers: options.token ? { Authorization: `Bearer ${options.token}` } : undefined,
    onUploadProgress: options.onProgress
      ? (event) => options.onProgress?.(event.percentage / 100)
      : undefined,
  });
  return result.url;
}
