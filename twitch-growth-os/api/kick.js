/**
 * Kick sign-in helper.
 *
 * Kick's OAuth 2.1 flow needs the app's Client Secret for the token exchange,
 * and a secret must never reach the browser. This route performs that exchange
 * (and the profile read) with the environment's secret and returns only the
 * visitor's own token and channel name. It stores nothing.
 *
 * Environment
 *   VITE_KICK_CLIENT_ID  the app's public Client ID (also used by the build)
 *   KICK_CLIENT_ID       optional — a server-side name for the same value
 *   KICK_CLIENT_SECRET   required — the app's secret, set in Vercel only
 *
 * Contract (JSON, same origin)
 *   POST { action: 'exchange', code, codeVerifier, redirectUri, clientId? }
 *     → { ok: true, accessToken, refreshToken, expiresIn, scope }
 *   GET  ?me=1, Authorization: Bearer <visitor's Kick token>
 *     → { ok: true, user: { user_id, name, profile_picture }, channel: { slug, ... } }
 */

const TOKEN_URL = 'https://id.kick.com/oauth/token';
const API_ORIGIN = 'https://api.kick.com/public/v1';
const TIMEOUT_MS = 15_000;

function env(name) {
  return String(process.env[name] || '').trim();
}

function bodyOf(request) {
  const raw = request.body;
  if (!raw) return {};
  if (typeof raw === 'string') {
    try {
      return JSON.parse(raw);
    } catch {
      return {};
    }
  }
  return typeof raw === 'object' ? raw : {};
}

function sendJson(response, status, payload) {
  response.statusCode = status;
  response.setHeader('Content-Type', 'application/json; charset=utf-8');
  response.setHeader('Cache-Control', 'no-store');
  response.end(JSON.stringify(payload));
}

async function requestJson(url, init, label) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
  try {
    const upstream = await fetch(url, { ...init, signal: controller.signal });
    const text = await upstream.text();
    let payload = null;
    try {
      payload = text ? JSON.parse(text) : null;
    } catch {
      payload = null;
    }
    return { ok: upstream.ok, status: upstream.status, payload, text };
  } catch (error) {
    const aborted = error && error.name === 'AbortError';
    throw new Error(
      aborted ? `${label} did not answer in time.` : `${label} request failed. Check the connection and try again.`,
    );
  } finally {
    clearTimeout(timer);
  }
}

function detailOf(result, fallback) {
  const payload = result.payload;
  if (payload && typeof payload === 'object') {
    const text = payload.error_description || payload.message || payload.error;
    if (typeof text === 'string' && text.trim()) return text.trim();
  }
  return String(result.text || '').slice(0, 200).trim() || fallback;
}

function firstRow(payload) {
  const data = payload && typeof payload === 'object' ? payload.data : null;
  if (Array.isArray(data)) return data[0] && typeof data[0] === 'object' ? data[0] : {};
  return data && typeof data === 'object' ? data : {};
}

async function exchangeCode(body, response) {
  const secret = env('KICK_CLIENT_SECRET');
  const clientId =
    env('KICK_CLIENT_ID') || env('VITE_KICK_CLIENT_ID') || String(body.clientId || '').trim();
  if (!secret) {
    sendJson(response, 503, {
      message:
        'Kick sign-in is not switched on for this site yet. The site owner adds KICK_CLIENT_SECRET in Vercel, then redeploys.',
    });
    return;
  }
  if (!clientId) {
    sendJson(response, 400, {
      message:
        'Kick sign-in needs the app Client ID. The site owner adds VITE_KICK_CLIENT_ID in Vercel, then redeploys.',
    });
    return;
  }

  const code = String(body.code || '').trim();
  const codeVerifier = String(body.codeVerifier || '').trim();
  const redirectUri = String(body.redirectUri || '').trim();
  if (!code || !codeVerifier || !redirectUri) {
    sendJson(response, 400, {
      message: 'Kick sign-in was incomplete. Press Sign in with Kick again.',
    });
    return;
  }

  const form = new URLSearchParams({
    grant_type: 'authorization_code',
    code,
    client_id: clientId,
    client_secret: secret,
    redirect_uri: redirectUri,
    code_verifier: codeVerifier,
  });

  const result = await requestJson(
    TOKEN_URL,
    {
      method: 'POST',
      headers: {
        'Content-Type': 'application/x-www-form-urlencoded',
        Accept: 'application/json',
      },
      body: form.toString(),
    },
    'Kick',
  );

  const token = result.payload && typeof result.payload === 'object' ? result.payload.access_token : '';
  if (!result.ok || typeof token !== 'string' || !token.trim()) {
    const detail = detailOf(result, `Kick answered ${result.status}.`);
    sendJson(response, 400, {
      message: `Kick refused the sign-in (${result.status}): ${detail} Check that the Kick app's Redirect URL matches ${redirectUri} exactly, and try again.`,
    });
    return;
  }

  sendJson(response, 200, {
    ok: true,
    accessToken: token.trim(),
    refreshToken:
      typeof result.payload.refresh_token === 'string' ? result.payload.refresh_token : '',
    expiresIn: Number(result.payload.expires_in) || 3600,
    scope: typeof result.payload.scope === 'string' ? result.payload.scope : '',
  });
}

async function readProfile(request, response) {
  const header = String(request.headers?.authorization || request.headers?.Authorization || '');
  if (!header.toLowerCase().startsWith('bearer ')) {
    sendJson(response, 401, { message: 'Sign in with Kick first.' });
    return;
  }
  const token = header.slice(7).trim();
  const headers = { Authorization: `Bearer ${token}`, Accept: 'application/json' };

  const [users, channels] = await Promise.all([
    requestJson(`${API_ORIGIN}/users`, { headers }, 'Kick'),
    requestJson(`${API_ORIGIN}/channels`, { headers }, 'Kick').catch(() => null),
  ]);

  if (!users.ok) {
    sendJson(response, users.status === 401 ? 401 : 502, {
      message:
        users.status === 401
          ? 'Kick did not accept that sign-in any more. Press Sign in with Kick again.'
          : `Kick could not read the profile: ${detailOf(users, `Kick answered ${users.status}.`)}`,
    });
    return;
  }

  sendJson(response, 200, {
    ok: true,
    user: firstRow(users.payload),
    channel: channels && channels.ok ? firstRow(channels.payload) : {},
  });
}

export default async function handler(request, response) {
  const method = String(request.method || 'GET').toUpperCase();
  try {
    if (method === 'POST') {
      const body = bodyOf(request);
      if (String(body.action || 'exchange') !== 'exchange') {
        sendJson(response, 400, { message: 'Unknown Kick action. Use exchange.' });
        return;
      }
      await exchangeCode(body, response);
      return;
    }
    if (method === 'GET') {
      if (['1', 'true', 'yes'].includes(String(request.query?.me || '').toLowerCase())) {
        await readProfile(request, response);
        return;
      }
      sendJson(response, 400, { message: 'Use ?me=1 to read the Kick profile.' });
      return;
    }
    sendJson(response, 405, { message: 'Method not allowed. Use POST to exchange or GET ?me=1.' });
  } catch (error) {
    sendJson(response, 502, {
      message: error instanceof Error && error.message ? error.message : 'Kick request failed.',
    });
  }
}
