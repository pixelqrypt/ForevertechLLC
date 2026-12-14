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
    const personOk = given ? await metaTokenOk(given) : false;
    if (!personOk) {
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

/** True when Facebook itself accepts this as a user token. */
async function metaTokenOk(value) {
  try {
    const url = new URL(`${GRAPH}/me`);
    url.searchParams.set('fields', 'id');
    url.searchParams.set('access_token', value);
    const response = await fetch(url, { signal: AbortSignal.timeout?.(8000) });
    if (!response.ok) return false;
    const data = await response.json();
    return Boolean(String(data?.id || ''));
  } catch {
    return false;
  }
}

function safeParse(raw) {
  try {
    return JSON.parse(raw);
  } catch {
    return null;
  }
}
