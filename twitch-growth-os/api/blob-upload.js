/**
 * Gives the browser a short-lived key for one Vercel Blob upload.
 *
 * A Vercel function caps the request body at 4.5 MB, and a clip is bigger, so
 * the file cannot pass through the function. Vercel Blob client uploads solve
 * that: the browser asks this route for a key, sends the file straight to the
 * store, then hands `/api/social` the public URL.
 *
 * Only a caller with SOCIAL_RELAY_TOKEN gets a key, so a stranger cannot fill
 * the store. Nothing is kept here.
 */
import { handleUpload } from '@vercel/blob/client';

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

  const token = String(process.env.SOCIAL_RELAY_TOKEN || '').trim();
  if (!token) {
    sendJson(response, 503, {
      message:
        'Uploads are not switched on. Add SOCIAL_RELAY_TOKEN in Vercel, redeploy, then type the same value in the relay token field.',
    });
    return;
  }

  const header = String(request.headers?.authorization || '');
  const given = header.toLowerCase().startsWith('bearer ')
    ? header.slice(7).trim()
    : String(request.headers?.['x-relay-token'] || '').trim();
  if (!safeEqual(given, token)) {
    sendJson(response, 401, { message: 'The relay token does not match SOCIAL_RELAY_TOKEN.' });
    return;
  }

  if (!String(process.env.BLOB_READ_WRITE_TOKEN || '').trim()) {
    sendJson(response, 503, {
      message:
        'No Blob store is connected. In Vercel open Storage, create a Blob store, connect it to this project, then redeploy.',
    });
    return;
  }

  const body = typeof request.body === 'string' ? safeParse(request.body) : request.body;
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

function safeParse(raw) {
  try {
    return JSON.parse(raw);
  } catch {
    return null;
  }
}
