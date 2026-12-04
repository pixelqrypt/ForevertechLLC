/**
 * The video library that lives on the app's own server instead of in this
 * browser.
 *
 * Conversion still happens here, with FFmpeg WebAssembly — the server only
 * stores the file and hands the bytes back. That makes an uploaded MP4
 * available on another device (or to a viewer who has the link) without a
 * download step of their own.
 *
 * The backend is the long-lived Node server in `server.mjs` (deployed on
 * Render), because Vercel functions have no disk and cap request bodies.
 * `VITE_MEDIA_API_URL` overrides the address; `same-origin` means "wherever
 * this page is served from".
 */

const FALLBACK_SERVER = 'https://twitch-growth-os.onrender.com';

export interface HostedVideo {
  id: string;
  name: string;
  size: number;
  type: string;
  addedAt: number;
  /** Server-relative address; use hostedVideoUrl for an absolute one. */
  url: string;
  downloadUrl: string;
}

function configuredBase(): string {
  const raw = String(import.meta.env.VITE_MEDIA_API_URL ?? '').trim();
  if (!raw) return FALLBACK_SERVER;
  if (raw === 'same-origin' || raw === '/') return '';
  return raw.replace(/\/+$/, '');
}

export const mediaServerBase = configuredBase();

/** True when this page and the video server are the same deployment. */
export const mediaServerIsSameOrigin = mediaServerBase === '';

function absolute(path: string): string {
  return `${mediaServerBase}${path}`;
}

function messageFromText(text: string): string {
  try {
    const payload = JSON.parse(text) as { message?: unknown };
    if (typeof payload.message === 'string' && payload.message.trim()) return payload.message;
  } catch {
    // Not JSON: fall through to the raw text.
  }
  return text.trim().slice(0, 240);
}

async function errorText(response: Response): Promise<string> {
  const text = await response.text().catch(() => '');
  const message = messageFromText(text);
  if (message) return message;
  return `The video server answered ${response.status}.`;
}

/** A sleeping free server needs time to wake before the first byte. */
const WAKE_TIMEOUT_MS = 90_000;

async function request(path: string, init?: RequestInit, timeoutMs = WAKE_TIMEOUT_MS): Promise<Response> {
  const controller = new AbortController();
  const timer = window.setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(absolute(path), { ...init, signal: controller.signal });
  } catch (caught) {
    if (caught instanceof DOMException && caught.name === 'AbortError') {
      throw new Error('The video server did not answer in time. It sleeps when idle — try again in a minute.');
    }
    throw new Error('The video server could not be reached. Check the connection and try again.');
  } finally {
    window.clearTimeout(timer);
  }
}

export async function listHostedVideos(): Promise<HostedVideo[]> {
  const response = await request('/api/videos');
  if (!response.ok) throw new Error(await errorText(response));
  const payload = (await response.json().catch(() => ({}))) as { videos?: unknown };
  return Array.isArray(payload.videos) ? (payload.videos as HostedVideo[]) : [];
}

/** Upload one file straight from the browser, with real upload progress. */
export function uploadHostedVideo(
  file: File,
  onProgress?: (ratio: number) => void,
): Promise<HostedVideo> {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open('POST', absolute('/api/videos'));
    xhr.timeout = 30 * 60 * 1000;
    xhr.setRequestHeader('Content-Type', file.type || 'application/octet-stream');
    xhr.setRequestHeader('X-Filename', encodeURIComponent(file.name));

    xhr.upload.onprogress = (event) => {
      if (event.lengthComputable && event.total > 0) onProgress?.(event.loaded / event.total);
    };

    xhr.onload = () => {
      if (xhr.status === 201) {
        try {
          const payload = JSON.parse(xhr.responseText) as { video?: HostedVideo };
          if (payload.video) {
            resolve(payload.video);
            return;
          }
        } catch {
          // Fall through to the honest error below.
        }
        reject(new Error('The server saved the file but answered with something unexpected.'));
        return;
      }
      reject(new Error(messageFromText(xhr.responseText) || `The server answered ${xhr.status}.`));
    };
    xhr.onerror = () =>
      reject(
        new Error(
          'The upload could not reach the server. If it was asleep, wait a minute and try again.',
        ),
      );
    xhr.ontimeout = () =>
      reject(new Error('The upload timed out. A very large file on a slow connection can exceed the limit.'));

    xhr.send(file);
  });
}

export async function removeHostedVideo(id: string): Promise<void> {
  const response = await request(`/api/videos?id=${encodeURIComponent(id)}`, { method: 'DELETE' }, 30_000);
  if (!response.ok) throw new Error(await errorText(response));
}

/** Absolute address of a stored video, for download links and <video>. */
export function hostedVideoUrl(video: Pick<HostedVideo, 'id'>, download = false): string {
  return absolute(`/api/videos?id=${encodeURIComponent(video.id)}${download ? '&download=1' : ''}`);
}

/** Read a stored video back into this browser as a File, with progress. */
export async function fetchHostedVideo(
  video: HostedVideo,
  onProgress?: (ratio: number) => void,
): Promise<File> {
  const response = await request(
    `/api/videos?id=${encodeURIComponent(video.id)}`,
    undefined,
    10 * 60 * 1000,
  );
  if (!response.ok) throw new Error(await errorText(response));

  const type = video.type || 'video/mp4';
  if (!response.body) {
    const blob = await response.blob();
    return new File([blob], video.name, { type });
  }

  const total = Number(response.headers.get('content-length') ?? 0) || video.size || 0;
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let received = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    if (value) {
      chunks.push(value);
      received += value.byteLength;
      if (total > 0) onProgress?.(Math.min(1, received / total));
    }
  }
  return new File(chunks as BlobPart[], video.name, { type });
}
