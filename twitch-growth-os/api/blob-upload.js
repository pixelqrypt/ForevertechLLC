/**
 * Gives the browser a short-lived key for one Vercel Blob upload.
 *
 * A Vercel function caps the request body at 4.5 MB, and a clip is bigger, so
 * the file cannot pass through the function. Vercel Blob client uploads solve
 * that: the browser asks this route for a key, sends the file straight to the
 * store, then hands `/api/social` the public URL.
 *
 * A caller gets a key in one of two ways: with the site's own relay token, or
 * with a Facebook sign-in Facebook itself accepts. Both are checked before a
 * key is issued, so a stranger cannot fill the store. Nothing is kept here.
 */
import { handleUpload } from '@vercel/blob/client';
import { list } from '@vercel/blob';
import { rateLimit } from './_security.js';

const GRAPH = 'https://graph.facebook.com/v21.0';

const MAX_BYTES = 200 * 1024 * 1024;
const ALLOWED_TYPES = [
  'video/mp4',
  'video/webm',
  'video/quicktime',
  'video/x-m4v',
  'video/x-matroska',
];

function sendJson(response, status, payload) {
  response.statusCode = status;
  response.setHeader('Content-Type', 'application/json; charset=utf-8');
  response.setHeader('Cache-Control', 'no-store');
  response.end(JSON.stringify(payload));
}

function safeEqual(a, b) {
  const left = String(a || '');
  const right = String(b || '');
  if (!right || left.length !== right.length) return false;
  let diff = 0;
  for (let index = 0; index < left.length; index += 1) {
    diff |= left.charCodeAt(index) ^ right.charCodeAt(index);
  }
  return diff === 0;
}

export default async function handler(request, response) {
  if (String(request.method || '').toUpperCase() !== 'POST') {
    sendJson(response, 405, { message: 'Method not allowed.' });
    return;
  }

  if (!rateLimit(request, response, { name: 'blob-upload', limit: 40, windowMs: 60_000 })) return;

  const body = typeof request.body === 'string' ? safeParse(request.body) : request.body;

  // A health check anyone may run: it says whether clips can be stored at all,
  // and nothing about who may store them. The app shows this when a key is
  // refused for a reason the route could not name.
  if (body && body.type === 'blob.store-check') {
    await storeCheck(response);
    return;
  }

  const token = String(process.env.SOCIAL_RELAY_TOKEN || '').trim();

  const header = String(request.headers?.authorization || '');
  const given = header.toLowerCase().startsWith('bearer ')
    ? header.slice(7).trim()
    : String(request.headers?.['x-relay-token'] || '').trim();
  const siteTokenOk = token ? safeEqual(given, token) : false;
  if (!siteTokenOk) {
    const check = given ? await metaTokenCheck(given) : { ok: false, reason: 'missing', detail: '' };
    // Facebook not answering is not a dead sign-in, and must not be reported as
    // one: the person would sign in again for nothing.
    if (!check.ok && check.reason === 'unreachable') {
      sendJson(response, 503, {
        message: `Facebook did not answer, so the clip was not stored. Your sign-in was not checked. Press Post again in a moment.${check.detail ? ` Facebook said: ${check.detail}` : ''}`,
      });
      return;
    }
    if (!check.ok) {
      sendJson(response, token || given ? 401 : 503, {
        message: !token && !given
          ? 'Uploads are not switched on. Add SOCIAL_RELAY_TOKEN in Vercel, then redeploy.'
          : given
            ? 'That Facebook sign-in is not valid any more. Press Connect Facebook & Instagram again.'
            : 'The relay token does not match SOCIAL_RELAY_TOKEN.',
      });
      return;
    }
  }

  if (!String(process.env.BLOB_READ_WRITE_TOKEN || '').trim()) {
    sendJson(response, 503, {
      message:
        'No Blob store is connected. In Vercel open Storage, create a Blob store, connect it to this project, then redeploy.',
    });
    return;
  }

  if (!body || body.type !== 'blob.generate-client-token') {
    sendJson(response, 400, { message: 'This route only issues upload keys.' });
    return;
  }

  try {
    const result = await handleUpload({
      body,
      request,
      onBeforeGenerateToken: async () => ({
        allowedContentTypes: ALLOWED_TYPES,
        maximumSizeInBytes: MAX_BYTES,
        addRandomSuffix: true,
      }),
    });
    sendJson(response, 200, result);
  } catch (error) {
    sendJson(response, 400, {
      message: error instanceof Error ? error.message : 'The upload key could not be made.',
    });
  }
}

/** Reads one row from the store, so a missing or broken store is named. */
async function storeCheck(response) {
  const token = String(process.env.BLOB_READ_WRITE_TOKEN || '').trim();
  if (!token) {
    sendJson(response, 503, {
      ok: false,
      message:
        'No Blob store is connected. In Vercel open Storage, create a Blob store, connect it to this project, then redeploy.',
    });
    return;
  }
  try {
    await list({ token, limit: 1 });
    sendJson(response, 200, { ok: true, message: 'Clip storage is on.' });
  } catch (error) {
    sendJson(response, 503, {
      ok: false,
      message: `The Blob store did not answer. ${
        error instanceof Error ? error.message : 'No reason given.'
      }`,
    });
  }
}

/** Codes Facebook uses for "too many calls, try again", not "bad token". */
const BUSY_CODES = new Set([4, 17, 32, 613]);

/**
 * Whether Facebook itself accepts this as a user token.
 *
 * Two different failures must not read the same: a refused token needs a new
 * sign-in, while an unanswered call needs only another try. `reason` says which
 * one happened, so the message can name the right fix.
 */
async function metaTokenCheck(value) {
  let lastDetail = '';
  for (let attempt = 0; attempt < 2; attempt += 1) {
    try {
      const url = new URL(`${GRAPH}/me`);
      url.searchParams.set('fields', 'id');
      url.searchParams.set('access_token', value);
      const signal =
        typeof AbortSignal.timeout === 'function' ? AbortSignal.timeout(12_000) : undefined;
      const response = await fetch(url, signal ? { signal } : {});
      const data = await response.json().catch(() => null);
      if (response.ok && String(data?.id || '')) return { ok: true, detail: '' };

      const error = data && typeof data === 'object' ? data.error || {} : {};
      const code = Number(error.code || 0);
      const detail = String(error.message || '').trim();
      // Code 190 is an expired, ended or withdrawn sign-in. Another try cannot
      // revive it, so the answer goes straight back.
      if (code === 190 || response.status === 401 || response.status === 403) {
        return { ok: false, reason: 'refused', detail };
      }
      lastDetail = detail || `Facebook answered ${response.status}.`;
      if (BUSY_CODES.has(code) || response.status === 429 || response.status >= 500) continue;
      return { ok: false, reason: 'refused', detail };
    } catch (error) {
      lastDetail = error instanceof Error ? error.message : 'Facebook did not answer.';
    }
  }
  return { ok: false, reason: 'unreachable', detail: lastDetail };
}

function safeParse(raw) {
  try {
    return JSON.parse(raw);
  } catch {
    return null;
  }
}
