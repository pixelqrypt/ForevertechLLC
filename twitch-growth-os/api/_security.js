/**
 * Shared, small protection helpers for the API routes.
 *
 * rateLimit: an in-memory fixed-window limit per caller IP. Serverless
 * instances do not share memory, so this slows a single caller down but is not
 * a global limit. Put Vercel Firewall (or a host rate limit) in front too.
 *
 * applyCors: only the site's own origins may read a response from another
 * origin. Same-origin calls need no CORS header. A local preview host that
 * matches the request Host is also allowed, so development keeps working.
 */

const ALLOWED_ORIGINS = new Set([
  'https://www.pixelclip.tech',
  'https://pixelclip.tech',
]);

const buckets = new Map();
const MAX_BUCKETS = 5000;

function prune(now) {
  if (buckets.size <= MAX_BUCKETS) return;
  for (const [key, entry] of buckets) {
    if (!entry || entry.resetAt <= now) buckets.delete(key);
  }
}

export function clientIp(request) {
  const forwarded = String(request.headers?.['x-forwarded-for'] || '')
    .split(',')[0]
    .trim();
  const real = String(request.headers?.['x-real-ip'] || '').trim();
  return forwarded || real || request.socket?.remoteAddress || 'unknown';
}

/**
 * Returns true while the caller is under the limit. When the limit is passed,
 * sends a 429 JSON answer and returns false.
 */
export function rateLimit(request, response, { name, limit, windowMs }) {
  if (!name || !Number.isFinite(limit) || !Number.isFinite(windowMs)) return true;
  const now = Date.now();
  prune(now);
  const key = `${name}:${clientIp(request)}`;
  let entry = buckets.get(key);
  if (!entry || entry.resetAt <= now) {
    entry = { count: 0, resetAt: now + windowMs };
    buckets.set(key, entry);
  }
  entry.count += 1;
  const remaining = Math.max(0, limit - entry.count);
  response.setHeader('X-RateLimit-Limit', String(limit));
  response.setHeader('X-RateLimit-Remaining', String(remaining));
  if (entry.count <= limit) return true;

  const retryAfter = Math.max(1, Math.ceil((entry.resetAt - now) / 1000));
  response.statusCode = 429;
  response.setHeader('Retry-After', String(retryAfter));
  response.setHeader('Content-Type', 'application/json; charset=utf-8');
  response.setHeader('Cache-Control', 'no-store');
  response.end(
    JSON.stringify({
      message: 'Too many requests. Wait a moment and try again.',
      retryAfter,
    }),
  );
  return false;
}

/** Sets CORS headers for the site's own origins only. */
export function applyCors(request, response, { methods, headers, maxAge = '600' } = {}) {
  const origin = String(request.headers?.origin || '').trim();
  response.setHeader('Vary', 'Origin');
  if (origin) {
    let allowed = ALLOWED_ORIGINS.has(origin);
    if (!allowed) {
      try {
        const parsed = new URL(origin);
        const host = String(request.headers?.host || '')
          .split(',')[0]
          .trim()
          .toLowerCase();
        if (host && parsed.host.toLowerCase() === host) allowed = true;
      } catch {
        allowed = false;
      }
    }
    if (allowed) response.setHeader('Access-Control-Allow-Origin', origin);
  }
  if (methods) response.setHeader('Access-Control-Allow-Methods', methods);
  if (headers) response.setHeader('Access-Control-Allow-Headers', headers);
  if (maxAge) response.setHeader('Access-Control-Max-Age', String(maxAge));
}
