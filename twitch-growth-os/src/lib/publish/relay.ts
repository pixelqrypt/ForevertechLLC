import { clearMetaAccount, instagramIdForPost, readMetaAccount } from '@/lib/connections/meta-oauth';
import type { PublishPlatform, PublishRequest, PublishResult, RelayConfig } from './types';

interface RelayRow {
  platform?: unknown;
  ok?: unknown;
  id?: unknown;
  url?: unknown;
  message?: unknown;
  pending?: unknown;
  containerId?: unknown;
}

/**
 * A Vercel function must answer inside 60 s, and Instagram often needs longer
 * to process a clip. The relay therefore answers "still working" and the same
 * upload is asked about again here, on a timer, until Instagram finishes.
 */
const CHECK_ROUNDS = 12;
const CHECK_WAIT_MS = 20_000;

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function asString(value: unknown): string | undefined {
  return typeof value === 'string' && value ? value : undefined;
}

/**
 * Send one rendered clip to a relay the user controls.
 *
 * Contract (multipart/form-data, CORS from this origin required):
 *   platforms  JSON array of platform ids
 *   metadata   JSON ClipMetadata
 *   fileName   string
 *   file       the video, last part
 * Auth: `Authorization: Bearer <token>` when a token is configured.
 * Response: {"results":[{"platform":"tiktok","ok":true,"id":"…","url":"…","message":"…"}]}
 */
export async function postToRelay(
  config: RelayConfig,
  request: PublishRequest,
): Promise<PublishResult[]> {
  const endpoint = config.endpoint.trim();
  if (!endpoint) throw new Error('Set a relay endpoint before posting.');
  if (request.platforms.length === 0) throw new Error('Choose at least one platform.');

  const form = new FormData();
  form.set('platforms', JSON.stringify(request.platforms));
  form.set('metadata', JSON.stringify(request.metadata));
  form.set('fileName', request.fileName);
  form.append('file', request.file, request.fileName);

  const headers: Record<string, string> = { Accept: 'application/json' };
  if (config.token?.trim()) headers.Authorization = `Bearer ${config.token.trim()}`;

  let response: Response;
  try {
    response = await fetch(endpoint, { method: 'POST', headers, body: form });
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error);
    throw new Error(
      `Could not reach the relay at ${endpoint}. It must be online and allow CORS from this origin. ${detail}`,
    );
  }

  const text = await response.text().catch(() => '');
  if (!response.ok) {
    throw new Error(
      `The relay rejected the post (${response.status}). ${text.slice(0, 300) || response.statusText}`,
    );
  }

  let payload: unknown;
  try {
    payload = JSON.parse(text);
  } catch {
    throw new Error('The relay did not return JSON. Expected {"results": [...]}.');
  }

  const rows = (payload as { results?: unknown })?.results;
  const list: RelayRow[] = Array.isArray(rows) ? (rows as RelayRow[]) : [];
  return toResults(list, request.platforms);
}

/** Turns the relay's rows into one result per platform, in the asked order. */
export function toResults(list: RelayRow[], platforms: PublishPlatform[]): PublishResult[] {
  return platforms.map((platform) => {
    const row = list.find((item) => item?.platform === platform);
    if (!row) {
      return {
        platform,
        ok: false,
        message: 'No result returned for this platform.',
      };
    }
    const ok = Boolean(row.ok);
    return {
      platform,
      ok,
      id: asString(row.id),
      url: asString(row.url),
      message: asString(row.message) ?? (ok ? 'Posted.' : 'Failed.'),
      ...(row.pending === true ? { pending: true } : {}),
      ...(asString(row.containerId) ? { containerId: asString(row.containerId) } : {}),
    };
  });
}

/**
 * This site's own posting service. The app always uses it, so nobody has to
 * paste an endpoint.
 */
export const SITE_RELAY_ENDPOINT = '/api/social';

/** True when the endpoint is this site's own relay, which posts by URL. */
export function isSiteRelay(endpoint: string): boolean {
  const raw = (endpoint || '').trim();
  if (!raw) return false;
  if (raw.startsWith('/')) return /^\/api\/social\/?$/.test(raw);
  try {
    const base = typeof window === 'undefined' ? 'https://example.invalid' : window.location.origin;
    return /^\/api\/social\/?$/.test(new URL(raw, base).pathname);
  } catch {
    return false;
  }
}

/**
 * Sends the clip to this site's relay: the file goes to Blob first, then the
 * relay gets a public URL. Facebook and Instagram fetch the video themselves,
 * and the function body limit is far below one clip.
 *
 * The visitor's own Facebook sign-in travels with the post, so the clip lands
 * on a Page that person manages. Without it, the relay uses the accounts the
 * site itself holds.
 */
export async function postToSiteRelay(
  config: RelayConfig,
  request: PublishRequest & { onUploadProgress?: (ratio: number) => void },
): Promise<PublishResult[]> {
  const endpoint = config.endpoint.trim();
  if (!endpoint) throw new Error('Set a relay endpoint before posting.');
  if (request.platforms.length === 0) throw new Error('Choose at least one platform.');

  const meta = readMetaAccount();
  const accounts = meta
    ? {
        metaToken: meta.accessToken,
        facebookPageId: meta.pageId || undefined,
        // The typed id wins: a Page can answer without its Instagram account.
        instagramBusinessId: instagramIdForPost() || undefined,
      }
    : undefined;

  const metaToken = meta?.accessToken?.trim() || '';
  const savedSiteToken = config.token?.trim() || '';
  // The visitor's own Facebook sign-in goes first. A site token saved in this
  // browser by an older version used to go first: one stale value there made
  // every upload fail, even right after a fresh Facebook sign-in. The saved
  // token is still tried after the sign-in, so a working one keeps working.
  const candidates = [metaToken, savedSiteToken].filter(
    (value, index, all) => Boolean(value) && all.indexOf(value) === index,
  );
  if (candidates.length === 0) {
    // The key comes only from a sign-in or the relay token. Without one the
    // upload cannot start, and the storage error would name the wrong thing.
    throw new Error(
      'Your Facebook sign-in has ended, so the clip cannot be stored. Press Connect Facebook & Instagram again, then press Post.',
    );
  }

  const { uploadClipToBlob } = await import('./blob');

  let bearer = candidates[0];
  let fileUrl = '';
  let refusal = '';
  let metaRefused = false;
  for (const candidate of candidates) {
    bearer = candidate;
    try {
      fileUrl = await uploadClipToBlob(request.file, request.fileName, {
        token: candidate,
        onProgress: request.onUploadProgress,
      });
      break;
    } catch (error) {
      const detail = error instanceof Error ? error.message : String(error);
      // The storage route asks Facebook about the sign-in before it issues a
      // key, so this sentence means Facebook itself refused it. Keeping a dead
      // sign-in would make every later press fail the same way, so it is
      // forgotten here and the card stops offering Facebook and Instagram as
      // ready. A saved site token is still tried if this browser has one.
      if (!detail.toLowerCase().includes('sign-in is not valid any more')) {
        throw new Error(`The clip could not be put in temporary storage. ${detail}`);
      }
      refusal = detail;
      if (candidate === metaToken) {
        metaRefused = true;
        clearMetaAccount();
      }
    }
  }
  if (!fileUrl) {
    throw new Error(
      metaRefused
        ? `The clip was not stored, because the saved Facebook sign-in no longer works. The app forgot it. Press Connect Facebook & Instagram again, press Continue on the Facebook page, then press Post.`
        : `The clip could not be put in temporary storage. ${refusal}`,
    );
  }

  const target = endpoint;
  const headers: Record<string, string> = {
    Accept: 'application/json',
    'Content-Type': 'application/json',
  };
  headers.Authorization = `Bearer ${bearer}`;

  const post = async (body: Record<string, unknown>, platforms: PublishPlatform[]) => {
    const response = await fetch(target, {
      method: 'POST',
      headers,
      body: JSON.stringify(body),
    });

    const text = await response.text().catch(() => '');
    if (!response.ok) {
      throw new Error(
        `The relay rejected the post (${response.status}). ${text.slice(0, 300) || response.statusText}`,
      );
    }

    let payload: unknown;
    try {
      payload = JSON.parse(text);
    } catch {
      throw new Error('The relay did not return JSON. Expected {"results": [...]}.');
    }
    const rows = (payload as { results?: unknown })?.results;
    return toResults(Array.isArray(rows) ? (rows as RelayRow[]) : [], platforms);
  };

  /** Asks the relay about an Instagram upload it already made. */
  const check = async (containerId: string): Promise<PublishResult> => {
    const separator = target.includes('?') ? '&' : '?';
    const instagramId = instagramIdForPost();
    const accountParam = instagramId ? `&account=${encodeURIComponent(instagramId)}` : '';
    const response = await fetch(
      `${target}${separator}instagram=${encodeURIComponent(containerId)}${accountParam}`,
      { method: 'GET', headers },
    );
    const text = await response.text().catch(() => '');
    if (!response.ok) {
      throw new Error(
        `The relay rejected the Instagram check (${response.status}). ${text.slice(0, 300) || response.statusText}`,
      );
    }
    let payload: unknown;
    try {
      payload = JSON.parse(text);
    } catch {
      throw new Error('The relay did not return JSON for the Instagram check.');
    }
    const row = (payload || {}) as RelayRow;
    const ok = Boolean(row.ok);
    return {
      platform: 'instagram',
      ok,
      id: asString(row.id),
      url: asString(row.url),
      message: asString(row.message) ?? (ok ? 'Posted to Instagram Reels.' : 'Instagram is still processing this clip.'),
      ...(row.pending === true ? { pending: true } : {}),
      ...(asString(row.containerId) ? { containerId: asString(row.containerId) } : {}),
    };
  };

  let results = await post(
    {
      platforms: request.platforms,
      metadata: request.metadata,
      fileName: request.fileName,
      fileUrl,
      ...(accounts ? { accounts } : {}),
    },
    request.platforms,
  );

  // The same container is asked about on a cheap GET, so the clip is not sent
  // a second time and the temporary copy stays in Blob until Instagram is done.
  for (let round = 0; round < CHECK_ROUNDS; round += 1) {
    const waiting = results.find(
      (row) => row.platform === 'instagram' && row.pending && row.containerId,
    );
    if (!waiting?.containerId) break;
    await sleep(CHECK_WAIT_MS);
    try {
      const checked = await check(waiting.containerId);
      results = results.map((row) => (row.platform === 'instagram' ? checked : row));
      if (!checked.pending) break;
    } catch (error) {
      const message = error instanceof Error ? error.message : 'The relay could not be reached.';
      results = results.map((row) =>
        row.platform === 'instagram' ? { ...row, message: `${row.message} ${message}` } : row,
      );
      break;
    }
  }

  const stillWaiting = results.find((row) => row.platform === 'instagram' && row.pending);
  if (stillWaiting) {
    const minutes = Math.round((CHECK_ROUNDS * CHECK_WAIT_MS) / 6000) / 10;
    results = results.map((row) =>
      row.platform === 'instagram'
        ? {
            ...row,
            message: `${row.message} The app checked for ${minutes} min. If the clip does not appear on Instagram, press Post again later.`,
          }
        : row,
    );
  }
  return results;
}

/**
 * One entry point for every non-YouTube destination: this site's relay gets a
 * URL, any other relay keeps the documented multipart contract.
 */
export async function postClipToRelay(
  config: RelayConfig,
  request: PublishRequest & { onUploadProgress?: (ratio: number) => void },
): Promise<PublishResult[]> {
  if (isSiteRelay(config.endpoint)) return postToSiteRelay(config, request);
  return postToRelay(config, request);
}
