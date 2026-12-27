/**
 * Node entry point for hosts that run one long-lived process (Render, Fly, a VM)
 * instead of Vercel's serverless functions.
 *
 * It does two things and nothing else:
 *   1. serves the built SPA from ./dist, falling back to index.html for client routes
 *   2. routes /api/<name> to ./api/<name>.js, giving the handler the small subset
 *      of Vercel's request/response helpers those two files use
 *
 * The handlers themselves are untouched, so Vercel and this server run the same
 * proxy code.
 */
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { extname, join, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = fileURLToPath(new URL('.', import.meta.url));
const DIST = join(HERE, 'dist');
const PORT = Number(process.env.PORT || 10000);
// Bind every interface: Render's proxy reaches the process over the private
// network, so listening on the container hostname alone answers 502.
const HOST = '0.0.0.0';

const APP_CSP =
  "default-src 'self'; base-uri 'self'; object-src 'none'; frame-ancestors 'self'; form-action 'self'; script-src 'self' 'unsafe-inline' 'unsafe-eval' 'wasm-unsafe-eval' blob: https://accounts.google.com https://apis.google.com https://extension-files.twitch.tv https://unpkg.com https://cdn.jsdelivr.net; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob: https:; media-src 'self' blob: data: https:; font-src 'self' data:; connect-src 'self' https: wss: blob:; worker-src 'self' blob:; child-src 'self' blob:; frame-src 'self' https://accounts.google.com https://www.youtube.com https://www.youtube-nocookie.com https://player.twitch.tv https://player.vimeo.com https://www.facebook.com https://www.twitch.tv https://kick.com; manifest-src 'self'; upgrade-insecure-requests";

const EXT_CSP =
  "default-src 'self'; script-src 'self' https://extension-files.twitch.tv; style-src 'self' 'unsafe-inline'; img-src 'self' data:; font-src 'self'; connect-src 'self' https://extension-files.twitch.tv; frame-src 'none'; object-src 'none'; base-uri 'none'; form-action 'none'; frame-ancestors https://www.twitch.tv https://twitch.tv https://*.twitch.tv https://dashboard.twitch.tv https://dev.twitch.tv https://player.twitch.tv";

const OVERLAY_CSP =
  "default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self' data:; font-src 'self'; connect-src 'self'; frame-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'self'";

const HANDLERS = new Set(['twitch', 'youtube', 'videos', 'kick']);

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.png': 'image/png',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.txt': 'text/plain; charset=utf-8',
  '.map': 'application/json; charset=utf-8',
};

/** Adds the Vercel-style shortcuts the api/ handlers rely on. */
function decorate(response) {
  response.status = (code) => {
    response.statusCode = code;
    return response;
  };
  response.json = (payload) => {
    response.setHeader('Content-Type', 'application/json');
    response.end(JSON.stringify(payload));
    return response;
  };
  response.send = (payload) => {
    if (payload && typeof payload === 'object') return response.json(payload);
    response.end(String(payload ?? ''));
    return response;
  };
}

/**
 * Only JSON bodies are read up front. A video upload is streamed straight to
 * disk by the handler, so consuming it here would throw the file away.
 */
async function readBody(request) {
  const type = String(request.headers['content-type'] || '');
  if (!type.includes('application/json')) return undefined;
  const chunks = [];
  for await (const chunk of request) chunks.push(chunk);
  const raw = Buffer.concat(chunks).toString('utf8');
  if (!raw) return undefined;
  try {
    return JSON.parse(raw);
  } catch {
    return raw;
  }
}

async function serveStatic(response, pathname) {
  let relative = '';
  try {
    relative = decodeURIComponent(pathname).replace(/^\/+/, '');
  } catch {
    response.statusCode = 400;
    response.end('Bad request');
    return;
  }
  const candidate = join(DIST, relative || 'index.html');
  if (!candidate.startsWith(DIST + sep)) {
    response.statusCode = 403;
    response.end('Forbidden');
    return;
  }

  try {
    const file = await readFile(candidate);
    response.setHeader('Content-Type', MIME[extname(candidate)] || 'application/octet-stream');
    if (relative.startsWith('assets/')) {
      response.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
    }
    response.end(file);
  } catch {
    // A client-side route, not a file: hand back the SPA shell.
    const shell = await readFile(join(DIST, 'index.html'));
    response.setHeader('Content-Type', MIME['.html']);
    response.setHeader('Cache-Control', 'no-store');
    response.end(shell);
  }
}

const server = createServer(async (request, response) => {
  const url = new URL(request.url || '/', `http://${request.headers.host || 'localhost'}`);
  const isExt = url.pathname === '/ext' || url.pathname.startsWith('/ext/');
  const isOverlay = url.pathname.startsWith('/overlay/');

  response.setHeader('X-Content-Type-Options', 'nosniff');
  response.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  response.setHeader('X-Permitted-Cross-Domain-Policies', 'none');
  if (isExt) {
    response.setHeader('Content-Security-Policy', EXT_CSP);
    response.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
  } else if (isOverlay) {
    response.setHeader('Content-Security-Policy', OVERLAY_CSP);
    response.setHeader('X-Frame-Options', 'SAMEORIGIN');
    response.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
  } else {
    response.setHeader('Content-Security-Policy', APP_CSP);
    response.setHeader('X-Frame-Options', 'SAMEORIGIN');
    response.setHeader('Cross-Origin-Opener-Policy', 'same-origin-allow-popups');
    response.setHeader('Permissions-Policy', 'camera=(self), microphone=(self), geolocation=()');
  }

  if (url.pathname.startsWith('/api/')) {
    // /api/videos carries its ids in the query string, so the first segment is
    // the handler name.
    const name = url.pathname
      .slice('/api/'.length)
      .replace(/\/+$/, '')
      .replace(/\.js$/, '')
      .split('/')[0];
    if (!HANDLERS.has(name)) {
      response.statusCode = 404;
      response.setHeader('Content-Type', 'application/json');
      response.end(JSON.stringify({ message: `Unknown API route: ${name || '(missing)'}` }));
      return;
    }

    try {
      const { default: handler } = await import(`./api/${name}.js`);
      request.query = Object.fromEntries(url.searchParams.entries());
      if (request.method !== 'GET' && request.method !== 'HEAD') {
        request.body = await readBody(request);
      }
      request.cookies = {};
      decorate(response);
      await handler(request, response);
    } catch (error) {
      if (!response.writableEnded) {
        response.statusCode = 500;
        response.setHeader('Content-Type', 'application/json');
        response.end(JSON.stringify({ message: 'Handler failed.' }));
      }
      console.error(`[api/${name}]`, error);
    }
    return;
  }

  if (request.method !== 'GET' && request.method !== 'HEAD') {
    response.statusCode = 405;
    response.end('Method not allowed');
    return;
  }

  await serveStatic(response, url.pathname);
});

// Video uploads stream the file body, so a slow connection must be allowed to
// finish: the default five-minute request timeout would cut a large upload off.
server.requestTimeout = 30 * 60 * 1000;
server.headersTimeout = 60 * 1000;

server.listen(PORT, HOST, () => {
  console.log(`listening on http://${HOST}:${PORT}`);
});
