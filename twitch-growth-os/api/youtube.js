/**
 * YouTube Data API v3 proxy.
 *
 * The browser could call googleapis.com directly, but routing through this
 * route keeps every provider behind one same-origin pattern, keeps API keys out
 * of URL logs on third-party origins, and makes the allowlist explicit.
 *
 * Only the read endpoints this app uses are reachable; the handler stores
 * nothing and holds no credentials of its own.
 */

import { rateLimit } from './_security.js';

const YOUTUBE_ORIGIN = 'https://www.googleapis.com/youtube/v3';
const ALLOWED_PATHS = new Set([
  '/videos',
  '/liveBroadcasts',
  '/liveChatMessages',
  '/channels',
  '/search',
]);

export default async function handler(request, response) {
  response.setHeader('Cache-Control', 'no-store');
  response.setHeader('Content-Type', 'application/json');

  if (!rateLimit(request, response, { name: 'youtube', limit: 240, windowMs: 60_000 })) return;

  if (request.method !== 'GET') {
    response.status(405).json({ message: 'Method not allowed' });
    return;
  }

  const query = { ...(request.query || {}) };
  const path = String(query.path || '');
  delete query.path;

  if (!ALLOWED_PATHS.has(path)) {
    response.status(400).json({ message: `Path not allowed: ${path || '(missing)'}` });
    return;
  }

  const authorization = String(request.headers.authorization || '');
  if (!query.key && !authorization.startsWith('Bearer ')) {
    response.status(401).json({ message: 'Send an API key (?key=) or an Authorization: Bearer <token> header.' });
    return;
  }

  const target = new URL(YOUTUBE_ORIGIN + path);
  for (const [key, value] of Object.entries(query)) {
    if (Array.isArray(value)) value.forEach((entry) => target.searchParams.append(key, String(entry)));
    else if (value !== undefined) target.searchParams.set(key, String(value));
  }

  const headers = { Accept: 'application/json' };
  if (authorization) headers.Authorization = authorization;

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 10_000);

  try {
    const upstream = await fetch(target, { headers, signal: controller.signal });
    const body = await upstream.text();
    response.status(upstream.status).send(body);
  } catch (error) {
    const aborted = error && error.name === 'AbortError';
    response
      .status(aborted ? 504 : 502)
      .json({ message: aborted ? 'YouTube did not respond in time.' : 'YouTube request failed.' });
  } finally {
    clearTimeout(timeout);
  }
}
