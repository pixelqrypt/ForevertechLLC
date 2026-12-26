/**
 * Video library backend for the Convert tab.
 *
 * A static site cannot keep an uploaded MP4: Vercel functions have a small
 * request body limit and no disk that survives a request. This handler runs on
 * the app's own long-lived Node server (`npm start`, deployed on Render), where
 * it streams the upload to disk and serves it back with Range support so the
 * browser converter can read it. Nothing is transcoded here — the file is only
 * stored and handed back.
 *
 * Contract
 *   GET    /api/videos            → { videos: [{ id, name, size, type, addedAt, url, downloadUrl }] }
 *   GET    /api/videos?id=<id>    → the file (206 with Range, ?download=1 to save)
 *   POST   /api/videos            → body is the raw file, headers: Content-Type, X-Filename
 *   DELETE /api/videos?id=<id>    → { ok: true }
 *
 * Environment (all optional)
 *   MEDIA_DIR          where files are written; default ./var/media
 *   MEDIA_MAX_BYTES    largest accepted upload; default 1 GiB
 *   MEDIA_UPLOAD_KEY   when set, POST and DELETE require X-Upload-Key with it
 *
 * Files are kept on the server's disk. A redeploy or restart can wipe them, so
 * the UI says so instead of promising permanent storage.
 */
import { createReadStream, createWriteStream } from 'node:fs';
import { once } from 'node:events';
import { mkdir, readFile, readdir, rename, stat, unlink, writeFile } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import { join } from 'node:path';
import { applyCors, rateLimit } from './_security.js';

const MEDIA_DIR = (process.env.MEDIA_DIR || '').trim() || join(process.cwd(), 'var', 'media');
const MAX_BYTES = Number((process.env.MEDIA_MAX_BYTES || '').trim()) || 1024 * 1024 * 1024;
const UPLOAD_KEY = (process.env.MEDIA_UPLOAD_KEY || '').trim();

const EXTENSIONS = new Set(['mp4', 'webm', 'mov', 'm4v', 'mkv', 'avi', 'ogv', 'ogg', 'bin']);
const MIME_EXTENSIONS = {
  'video/mp4': 'mp4',
  'video/webm': 'webm',
  'video/quicktime': 'mov',
  'video/x-m4v': 'm4v',
  'video/x-matroska': 'mkv',
  'video/x-msvideo': 'avi',
  'video/ogg': 'ogv',
};

const CORS = {
  'Access-Control-Allow-Methods': 'GET, HEAD, POST, DELETE, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type, X-Filename, X-Upload-Key',
  'Access-Control-Max-Age': '86400',
};

function cors(response) {
  for (const [name, value] of Object.entries(CORS)) response.setHeader(name, value);
}

function sendJson(response, status, payload) {
  cors(response);
  response.statusCode = status;
  response.setHeader('Content-Type', 'application/json; charset=utf-8');
  response.setHeader('Cache-Control', 'no-store');
  response.end(JSON.stringify(payload));
}

/**
 * Parse one `Range: bytes=…` header against a known file size.
 * Returns null when the header should be ignored (missing, malformed, or a
 * suffix request for zero bytes), so the caller can answer 200 with the file.
 */
export function parseRange(header, size) {
  if (!header || !Number.isFinite(size) || size <= 0) return null;
  const match = /^bytes=(\d*)-(\d*)$/.exec(String(header).trim());
  if (!match) return null;

  const [, rawStart, rawEnd] = match;
  if (!rawStart && !rawEnd) return null;

  let start;
  let end;
  if (!rawStart) {
    const length = Number(rawEnd);
    if (!Number.isFinite(length) || length <= 0) return null;
    start = Math.max(0, size - length);
    end = size - 1;
  } else {
    start = Number(rawStart);
    end = rawEnd ? Number(rawEnd) : size - 1;
  }

  if (!Number.isFinite(start) || !Number.isFinite(end) || start > end || start >= size) return null;
  return { start, end: Math.min(end, size - 1) };
}

/** A safe display name: no path, no control characters, extension kept. */
export function cleanFileName(raw) {
  let decoded = String(raw || '');
  try {
    decoded = decodeURIComponent(decoded);
  } catch {
    // Keep the raw value when it is not valid percent-encoding.
  }
  const base = decoded.split(/[\\/]/).pop() || '';
  const cleaned = base
    // eslint-disable-next-line no-control-regex
    .replace(/[\u0000-\u001f\u007f]/g, '')
    .replace(/["'<>|]/g, '')
    .trim();
  if (!cleaned) return 'video.mp4';
  return cleaned.slice(-120) || 'video.mp4';
}

function extensionFor(name, type) {
  const fromName = (name.match(/\.([a-z0-9]{2,5})$/i) || [])[1];
  if (fromName && EXTENSIONS.has(fromName.toLowerCase())) return fromName.toLowerCase();
  return MIME_EXTENSIONS[type] || 'mp4';
}

function publicItem(meta) {
  const url = `/api/videos?id=${encodeURIComponent(meta.id)}`;
  return {
    id: meta.id,
    name: meta.name,
    size: meta.size,
    type: meta.type,
    addedAt: meta.addedAt,
    url,
    downloadUrl: `${url}&download=1`,
  };
}

function metaPath(id) {
  return join(MEDIA_DIR, `${id}.json`);
}

function filePath(meta) {
  return join(MEDIA_DIR, `${meta.id}.${meta.ext}`);
}

async function readMeta(id) {
  try {
    const raw = await readFile(metaPath(id), 'utf8');
    const meta = JSON.parse(raw);
    return meta && meta.id === id ? meta : null;
  } catch {
    return null;
  }
}

async function listVideos() {
  let names;
  try {
    names = await readdir(MEDIA_DIR);
  } catch {
    return [];
  }

  const found = [];
  for (const name of names) {
    if (!name.endsWith('.json')) continue;
    const meta = await readMeta(name.slice(0, -'.json'.length));
    if (meta) found.push(publicItem(meta));
  }
  found.sort((a, b) => (b.addedAt || 0) - (a.addedAt || 0));
  return found;
}

function authorised(request) {
  if (!UPLOAD_KEY) return true;
  return String(request.headers['x-upload-key'] || '') === UPLOAD_KEY;
}

async function receiveUpload(request, response) {
  if (!authorised(request)) {
    sendJson(response, 401, { message: 'This server needs an upload key.' });
    return;
  }

  const type = String(request.headers['content-type'] || '')
    .split(';')[0]
    .trim()
    .toLowerCase();
  if (type && type !== 'application/octet-stream' && !type.startsWith('video/')) {
    sendJson(response, 415, { message: `That upload was ${type}. Only video files are accepted.` });
    return;
  }

  const declared = Number(request.headers['content-length'] || 0);
  if (declared > MAX_BYTES) {
    sendJson(response, 413, {
      message: `That file is ${(declared / (1024 * 1024)).toFixed(0)} MB. This server accepts up to ${(
        MAX_BYTES /
        (1024 * 1024)
      ).toFixed(0)} MB per file.`,
    });
    return;
  }

  await mkdir(MEDIA_DIR, { recursive: true });

  const id = randomUUID();
  const name = cleanFileName(request.headers['x-filename'] || 'video.mp4');
  const ext = extensionFor(name, type);
  const partPath = join(MEDIA_DIR, `${id}.part`);
  const finalPath = join(MEDIA_DIR, `${id}.${ext}`);

  const sink = createWriteStream(partPath);
  let written = 0;
  try {
    for await (const chunk of request) {
      written += chunk.length;
      if (written > MAX_BYTES) {
        const tooBig = new Error('Too large.');
        tooBig.code = 'TOO_LARGE';
        throw tooBig;
      }
      if (!sink.write(chunk)) await once(sink, 'drain');
    }
    sink.end();
    await once(sink, 'finish');
  } catch (error) {
    sink.destroy();
    await unlink(partPath).catch(() => undefined);
    if (error && error.code === 'TOO_LARGE') {
      sendJson(response, 413, {
        message: `That upload passed the ${(MAX_BYTES / (1024 * 1024)).toFixed(0)} MB limit for one file.`,
      });
      return;
    }
    sendJson(response, 400, { message: 'The upload stopped before the file finished.' });
    return;
  }

  if (!written) {
    await unlink(partPath).catch(() => undefined);
    sendJson(response, 400, { message: 'That upload was empty.' });
    return;
  }

  await rename(partPath, finalPath);
  const meta = {
    id,
    name,
    ext,
    size: written,
    type: type.startsWith('video/') ? type : 'video/mp4',
    addedAt: Date.now(),
  };
  await writeFile(metaPath(id), JSON.stringify(meta), 'utf8');
  sendJson(response, 201, { video: publicItem(meta) });
}

async function sendVideo(request, response, id, download) {
  const meta = await readMeta(id);
  if (!meta) {
    sendJson(response, 404, { message: 'No video with that id is on the server.' });
    return;
  }

  let info;
  try {
    info = await stat(filePath(meta));
  } catch {
    sendJson(response, 404, { message: 'That video was removed from the server.' });
    return;
  }

  cors(response);
  response.setHeader('Content-Type', meta.type || 'video/mp4');
  response.setHeader('Accept-Ranges', 'bytes');
  response.setHeader('Cache-Control', 'private, no-store');
  const safeName = String(meta.name || 'video.mp4').replace(/["\\]/g, '');
  response.setHeader(
    'Content-Disposition',
    download ? `attachment; filename="${safeName}"` : `inline; filename="${safeName}"`,
  );

  const range = parseRange(request.headers.range, info.size);
  if (range) {
    response.statusCode = 206;
    response.setHeader('Content-Range', `bytes ${range.start}-${range.end}/${info.size}`);
    response.setHeader('Content-Length', String(range.end - range.start + 1));
    if (request.method === 'HEAD') {
      response.end();
      return;
    }
    createReadStream(filePath(meta), { start: range.start, end: range.end }).pipe(response);
    return;
  }

  response.statusCode = 200;
  response.setHeader('Content-Length', String(info.size));
  if (request.method === 'HEAD') {
    response.end();
    return;
  }
  createReadStream(filePath(meta)).pipe(response);
}

async function removeVideo(request, response, id) {
  if (!authorised(request)) {
    sendJson(response, 401, { message: 'This server needs an upload key to remove files.' });
    return;
  }

  const meta = await readMeta(id);
  if (!meta) {
    sendJson(response, 404, { message: 'No video with that id is on the server.' });
    return;
  }

  await unlink(filePath(meta)).catch(() => undefined);
  await unlink(metaPath(id)).catch(() => undefined);
  sendJson(response, 200, { ok: true, removed: id });
}

export default async function handler(request, response) {
  const method = String(request.method || 'GET').toUpperCase();

  applyCors(request, response, {
    methods: 'GET, HEAD, POST, DELETE, OPTIONS',
    headers: 'Content-Type, X-Filename, X-Upload-Key',
  });

  if (method === 'OPTIONS') {
    cors(response);
    response.statusCode = 204;
    response.end();
    return;
  }

  // Vercel has no persistent disk and caps request bodies, so this handler only
  // does real work on the long-lived server. Say so instead of failing on write.
  if (process.env.VERCEL) {
    sendJson(response, 501, {
      message:
        'Uploads need the app server with a disk (the Render deployment), not the Vercel function.',
    });
    return;
  }

  if (
    !rateLimit(request, response, {
      name: 'videos',
      limit: method === 'POST' || method === 'DELETE' ? 60 : 300,
      windowMs: 60_000,
    })
  ) {
    return;
  }

  const query = request.query || {};
  const id = typeof query.id === 'string' ? query.id : '';
  if (id && !/^[a-zA-Z0-9-]{8,64}$/.test(id)) {
    sendJson(response, 400, { message: 'That video id is not valid.' });
    return;
  }

  if (method === 'GET' || method === 'HEAD') {
    if (id) {
      await sendVideo(request, response, id, query.download === '1');
      return;
    }
    sendJson(response, 200, { videos: await listVideos(), maxBytes: MAX_BYTES });
    return;
  }

  if (method === 'POST') {
    await receiveUpload(request, response);
    return;
  }

  if (method === 'DELETE') {
    if (!id) {
      sendJson(response, 400, { message: 'Send ?id=<video id> to remove a file.' });
      return;
    }
    await removeVideo(request, response, id);
    return;
  }

  sendJson(response, 405, { message: 'Method not allowed.' });
}
