/**
 * Twitch Helix proxy.
 *
 * Twitch does not send CORS headers on api.twitch.tv/helix, so a browser cannot
 * call it directly. This function forwards allowlisted Helix paths using the
 * caller's own Client-Id and OAuth token. It stores nothing and holds no
 * credentials of its own — delete the request and nothing is left behind.
 *
 * Open proxy note: it will only reach the six allowlisted Helix paths and never
 * a caller-supplied host, so it cannot be used as a general-purpose proxy.
 */

import { rateLimit } from './_security.js';

const HELIX_ORIGIN = 'https://api.twitch.tv/helix';
// Token validation lives on the OAuth host, not under /helix.
const VALIDATE_URL = 'https://id.twitch.tv/oauth2/validate';
const ALLOWED_PATHS = new Set(['/users', '/streams', '/videos', '/clips', '/channels', '/validate']);

export default async function handler(request, response) {
  response.setHeader('Cache-Control', 'no-store');
  response.setHeader('Content-Type', 'application/json');

  if (!rateLimit(request, response, { name: 'twitch', limit: 240, windowMs: 60_000 })) return;

  if (request.method !== 'GET' && request.method !== 'POST') {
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

  const clientId = String(request.headers['client-id'] || '');
  const authorization = String(request.headers.authorization || '');

  if (!authorization.startsWith('Bearer ')) {
    response.status(401).json({ message: 'Missing Authorization: Bearer <token> header.' });
    return;
  }
  if (path !== '/validate' && !clientId) {
    response.status(401).json({ message: 'Missing Client-Id header.' });
    return;
  }

  const target = path === '/validate' ? new URL(VALIDATE_URL) : new URL(HELIX_ORIGIN + path);
  for (const [key, value] of Object.entries(query)) {
    if (Array.isArray(value)) value.forEach((entry) => target.searchParams.append(key, String(entry)));
    else if (value !== undefined) target.searchParams.set(key, String(value));
  }

  const headers = { Authorization: authorization, 'Client-Id': clientId || undefined };
  if (!clientId) delete headers['Client-Id'];

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 10_000);

  try {
    const upstream = await fetch(target, {
      method: request.method,
      headers,
      signal: controller.signal,
    });
    const body = await upstream.text();
    response.status(upstream.status).send(body);
  } catch (error) {
    const aborted = error && error.name === 'AbortError';
    response
      .status(aborted ? 504 : 502)
      .json({ message: aborted ? 'Twitch did not respond in time.' : 'Twitch request failed.' });
  } finally {
    clearTimeout(timeout);
  }
}
