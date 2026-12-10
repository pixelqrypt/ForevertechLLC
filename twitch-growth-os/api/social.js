/**
 * The relay for the destinations that refuse a browser upload.
 *
 * Facebook and Instagram do not accept a POST body from a page: they take a
 * public video URL and fetch it themselves. A Vercel function also caps the
 * request body at 4.5 MB, so a clip cannot be pushed through this function
 * either. The path is therefore: the browser puts the clip in Vercel Blob
 * (`/api/blob-upload`), then sends this route the URL. This route holds the
 * account credentials, posts the clip, and removes the temporary copy when
 * every destination said yes.
 *
 * Contract (JSON, same origin; CORS is open so other relays can be compared)
 *   POST { platforms, metadata, fileName, fileUrl }
 *     → { results: [{ platform, ok, id?, url?, message }] }
 *   GET  → { ok, platforms: { facebook: { ready, missing }, … }, upload: { ready } }
 *   GET ?check=facebook → { ok, tokenIsPage, pageName, permissions, message }
 *        Reads /me with the Page token, so a user token is caught before a post.
 *        With FACEBOOK_APP_ID and FACEBOOK_APP_SECRET set, it also reads
 *        /debug_token and names every Page permission the token does not hold.
 * Auth: `Authorization: Bearer <SOCIAL_RELAY_TOKEN>` or `X-Relay-Token`.
 *
 * Environment
 *   SOCIAL_RELAY_TOKEN     required — the same value typed in the site's relay field
 *   FACEBOOK_PAGE_ID       the Page that receives the video
 *   FACEBOOK_PAGE_TOKEN    long-lived Page access token
 *   FACEBOOK_APP_ID        optional — with the secret, the check reads the token's scopes
 *   FACEBOOK_APP_SECRET    optional — see above; never sent to the browser
 *   INSTAGRAM_BUSINESS_ID  the Instagram professional account linked to that Page
 *   BLOB_READ_WRITE_TOKEN  added by Vercel when a Blob store is connected
 *
 * Nothing is stored here. The Page token is read from the environment on each
 * request and never sent to the browser.
 */
import { del } from '@vercel/blob';

const GRAPH = 'https://graph.facebook.com/v21.0';
const BLOB_HOST_SUFFIX = '.blob.vercel-storage.com';
/**
 * Instagram reads the video asynchronously; this is how long we wait. Twenty
 * polls of 2.5 s fit inside the function's 60 s limit with room to answer.
 */
const IG_POLLS = 20;
const IG_POLL_MS = 2500;
const MAX_BYTES = 200 * 1024 * 1024;

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type, Authorization, X-Relay-Token',
  'Access-Control-Max-Age': '86400',
};

const ALLOWED_TYPES = [
  'video/mp4',
  'video/webm',
  'video/quicktime',
  'video/x-m4v',
  'video/x-matroska',
];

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

function env(name) {
  return String(process.env[name] || '').trim();
}

/** What this deployment can do, in names only — never a value. */
export function relayConfig() {
  return {
    token: env('SOCIAL_RELAY_TOKEN'),
    pageId: env('FACEBOOK_PAGE_ID'),
    pageToken: env('FACEBOOK_PAGE_TOKEN'),
    appId: env('FACEBOOK_APP_ID'),
    appSecret: env('FACEBOOK_APP_SECRET'),
    instagramId: env('INSTAGRAM_BUSINESS_ID'),
    blobReady: Boolean(env('BLOB_READ_WRITE_TOKEN')),
  };
}

/** The env names a platform still needs, so the message names them exactly. */
export function missingFor(platform, config = relayConfig()) {
  if (platform === 'facebook') {
    const missing = [];
    if (!config.pageId) missing.push('FACEBOOK_PAGE_ID');
    if (!config.pageToken) missing.push('FACEBOOK_PAGE_TOKEN');
    return missing;
  }
  if (platform === 'instagram') {
    const missing = [];
    if (!config.instagramId) missing.push('INSTAGRAM_BUSINESS_ID');
    if (!config.pageToken) missing.push('FACEBOOK_PAGE_TOKEN');
    return missing;
  }
  if (platform === 'tiktok') {
    const missing = [];
    if (!env('TIKTOK_CLIENT_KEY')) missing.push('TIKTOK_CLIENT_KEY');
    if (!env('TIKTOK_CLIENT_SECRET')) missing.push('TIKTOK_CLIENT_SECRET');
    return missing;
  }
  if (platform === 'x') {
    const missing = [];
    if (!env('X_CLIENT_ID')) missing.push('X_CLIENT_ID');
    if (!env('X_CLIENT_SECRET')) missing.push('X_CLIENT_SECRET');
    return missing;
  }
  if (platform === 'linkedin') {
    const missing = [];
    if (!env('LINKEDIN_CLIENT_ID')) missing.push('LINKEDIN_CLIENT_ID');
    if (!env('LINKEDIN_CLIENT_SECRET')) missing.push('LINKEDIN_CLIENT_SECRET');
    return missing;
  }
  return [];
}

/** Platforms this build can actually post to today. */
const WIRED = new Set(['facebook', 'instagram']);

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

function bearerOf(request) {
  const header = String(request.headers?.authorization || '');
  if (header.toLowerCase().startsWith('bearer ')) return header.slice(7).trim();
  return String(request.headers?.['x-relay-token'] || '').trim();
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
  return raw;
}

/**
 * Facebook's own words turned into the one fix that removes them.
 * The permission text and code 100 are the pair that a user token produces.
 */
export function facebookHint(message, code) {
  const text = String(message || '');
  const lower = text.toLowerCase();
  if (code === 190 || lower.includes('session has expired') || lower.includes('validating access token')) {
    return `${text} The Page token expired or is not valid. Make a new Page token in the Graph API Explorer and put it in FACEBOOK_PAGE_TOKEN, then redeploy.`;
  }
  if (lower.includes('no permission to publish the video') || code === 200) {
    return `${text} The token cannot publish video for this Page. Use a Page token (not a user token) made by a person who can create content on the Page, with pages_show_list, pages_read_engagement, pages_manage_posts and publish_video. Put the new token in FACEBOOK_PAGE_TOKEN, then redeploy.`;
  }
  if (code === 368 || lower.includes('abusive')) {
    return `${text} Facebook has limited this action for now, which happens after a run of posts on a new Page. Wait a day, post one clip by hand in the Facebook app, then try the relay again.`;
  }
  if (code === 389 || lower.includes('fetch video file')) {
    return `${text} Facebook could not download the clip from the temporary link. Send it again.`;
  }
  if (code === 100) {
    return `${text} Facebook rejected one value in the request. Check that FACEBOOK_PAGE_ID is the numeric Page id, and that the clip link opens in a browser without a sign-in. If the Page is right, check the app mode: in Live mode a permission without Advanced access is dropped, for every account.`;
  }
  return text;
}

/** One Graph API call. Throws with Facebook's own message on a refusal. */
async function graph(path, { method = 'GET', form, query } = {}) {
  const url = new URL(GRAPH + path);
  if (query) {
    for (const [key, value] of Object.entries(query)) {
      if (value !== undefined && value !== null && value !== '') url.searchParams.set(key, String(value));
    }
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 25_000);
  const init = { method, signal: controller.signal };
  if (form) init.body = form;

  try {
    const response = await fetch(url, init);
    const text = await response.text();
    let data = {};
    try {
      data = text ? JSON.parse(text) : {};
    } catch {
      data = {};
    }
    if (!response.ok || (data && data.error)) {
      const detail = data?.error?.message || text.slice(0, 200) || `Facebook answered ${response.status}.`;
      const label = data?.error?.code ? ` (code ${data.error.code})` : '';
      const failure = new Error(`${detail}${label}`);
      // The number is needed by facebookHint; the message keeps it for a reader.
      failure.code = data?.error?.code;
      throw failure;
    }
    return data;
  } catch (error) {
    if (error && error.name === 'AbortError') throw new Error('Facebook did not answer in time.');
    throw error;
  } finally {
    clearTimeout(timer);
  }
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/**
 * Turns `/debug_token` into the plain answer a Page video post needs: which
 * permissions the token holds, which it lacks, and when it stops working.
 * `expiresAt: 0` means the token has no date of its own.
 */
export function scopeReport(debug) {
  const info = debug && typeof debug === 'object' ? (debug.data || debug) : {};
  const scopes = Array.isArray(info.scopes) ? info.scopes.map(String) : [];
  const needed = ['pages_show_list', 'pages_read_engagement', 'pages_manage_posts'];
  const missing = needed.filter((scope) => !scopes.includes(scope));
  let message;
  if (scopes.length === 0) {
    message =
      'Facebook listed no permissions for this token. Make a new Page token in the Graph API Explorer and try again.';
  } else if (missing.length > 0) {
    message = `The token is missing ${missing.join(', ')}. Tick those permissions in the Graph API Explorer, make the token again, and put it in FACEBOOK_PAGE_TOKEN. If the app is in Live mode, each one also needs Advanced access; Standard access works only in Development mode.`;
  } else {
    message =
      'The token holds every permission a Page video post needs. If the post still fails with code 100, the person who made the token cannot create content on this Page, or the app is in Live mode with Standard access only.';
  }
  return {
    checked: true,
    appId: String(info.app_id || ''),
    type: String(info.type || ''),
    scopes,
    missing,
    expiresAt: Number(info.expires_at || 0),
    dataAccessExpiresAt: Number(info.data_access_expires_at || 0),
    message,
  };
}

/** The permission answer, or the two env names that switch it on. */
async function readPermissions(config) {
  if (!config.appId || !config.appSecret) {
    return {
      checked: false,
      scopes: [],
      missing: [],
      message:
        'Add FACEBOOK_APP_ID and FACEBOOK_APP_SECRET in Vercel, then open this link again to see which permissions this token holds.',
    };
  }
  try {
    const debug = await graph('/debug_token', {
      query: { input_token: config.pageToken, access_token: `${config.appId}|${config.appSecret}` },
    });
    return scopeReport(debug);
  } catch (error) {
    return {
      checked: false,
      scopes: [],
      missing: [],
      message: facebookHint(
        error instanceof Error ? error.message : 'The permissions could not be read.',
        error?.code,
      ),
    };
  }
}

/** Caps a caption at Instagram's limit without cutting a word in half. */
export function captionOf(metadata) {
  const parts = [
    String(metadata?.title || '').trim(),
    String(metadata?.description || '').trim(),
    Array.isArray(metadata?.tags)
      ? metadata.tags
          .filter((tag) => typeof tag === 'string' && tag.trim())
          .map((tag) => (tag.startsWith('#') ? tag.trim() : `#${tag.trim().replace(/\s+/g, '')}`))
          .join(' ')
      : '',
  ].filter(Boolean);
  const caption = parts.join('\n\n');
  return caption.length > 2200 ? `${caption.slice(0, 2197).trimEnd()}…` : caption;
}

export async function postFacebook(config, { fileUrl, metadata }) {
  const form = new URLSearchParams({
    file_url: fileUrl,
    description: captionOf(metadata),
    access_token: config.pageToken,
  });
  const title = String(metadata?.title || '').trim();
  if (title) form.set('title', title.slice(0, 255));

  const data = await graph(`/${config.pageId}/videos`, { method: 'POST', form });
  const id = String(data.id || '');
  if (!id) throw new Error('Facebook accepted the video but returned no id.');
  return { id, url: `https://www.facebook.com/watch/?v=${encodeURIComponent(id)}` };
}

/** Waits until Instagram finishes processing the uploaded video. */
async function waitForInstagram(config, containerId) {
  let last = 'IN_PROGRESS';
  for (let attempt = 0; attempt < IG_POLLS; attempt += 1) {
    await sleep(IG_POLL_MS);
    const data = await graph(`/${containerId}`, {
      query: { fields: 'status_code,status', access_token: config.pageToken },
    });
    last = String(data.status_code || last);
    if (last === 'FINISHED') return 'FINISHED';
    if (last === 'ERROR' || last === 'EXPIRED') {
      const detail = String(data.status || '').trim();
      throw new Error(
        detail
          ? `Instagram refused the video: ${detail}`
          : 'Instagram could not process the video. A clip between 3 and 90 seconds, 9:16, usually works.',
      );
    }
  }
  return last;
}

export async function postInstagram(config, { fileUrl, metadata }) {
  const container = await graph(`/${config.instagramId}/media`, {
    method: 'POST',
    form: new URLSearchParams({
      media_type: 'REELS',
      video_url: fileUrl,
      caption: captionOf(metadata),
      access_token: config.pageToken,
    }),
  });
  const containerId = String(container.id || '');
  if (!containerId) throw new Error('Instagram accepted the video but returned no container id.');

  const status = await waitForInstagram(config, containerId);
  if (status !== 'FINISHED') {
    throw new Error(
      `Instagram was still processing after ${Math.round((IG_POLLS * IG_POLL_MS) / 1000)} seconds, so it was not published. Try again with a shorter clip.`,
    );
  }

  const published = await graph(`/${config.instagramId}/media_publish`, {
    method: 'POST',
    form: new URLSearchParams({ creation_id: containerId, access_token: config.pageToken }),
  });
  const id = String(published.id || '');
  if (!id) throw new Error('Instagram published the clip but returned no id.');

  let url = '';
  try {
    const info = await graph(`/${id}`, { query: { fields: 'permalink', access_token: config.pageToken } });
    url = String(info.permalink || '');
  } catch {
    // The clip is live; the permalink is only a convenience.
  }
  return { id, url: url || `https://www.instagram.com/${config.instagramId}/` };
}

/** Removes the temporary copy — only a blob this project owns. */
async function removeTemporary(fileUrl, config) {
  if (!config.blobReady) return;
  try {
    const host = new URL(fileUrl).hostname;
    if (!host.endsWith(BLOB_HOST_SUFFIX)) return;
    await del(fileUrl);
  } catch {
    // A leftover file costs storage; it must not turn a good post into a failure.
  }
}

export default async function handler(request, response) {
  const method = String(request.method || 'GET').toUpperCase();

  if (method === 'OPTIONS') {
    cors(response);
    response.statusCode = 204;
    response.end();
    return;
  }

  const config = relayConfig();

  if (method === 'GET' && String(request.query?.check || '').toLowerCase() === 'facebook') {
    const missing = missingFor('facebook', config);
    if (missing.length > 0) {
      sendJson(response, 200, {
        ok: false,
        tokenIsPage: false,
        missing,
        message: `Add ${missing.join(', ')} in Vercel, then redeploy.`,
      });
      return;
    }
    try {
      const me = await graph('/me', {
        query: { fields: 'id,name', access_token: config.pageToken },
      });
      const tokenIsPage = String(me.id || '') === config.pageId;
      let pageName = '';
      try {
        const page = await graph(`/${config.pageId}`, {
          query: { fields: 'name', access_token: config.pageToken },
        });
        pageName = String(page.name || '');
      } catch {
        // The name is only a convenience; the token type is the answer.
      }
      const permissions = await readPermissions(config);
      sendJson(response, 200, {
        ok: tokenIsPage,
        tokenIsPage,
        pageName,
        permissions,
        message: tokenIsPage
          ? `The token belongs to the Page “${pageName || config.pageId}”. If a post still fails with code 100, the person who made the token cannot create content on this Page, or publish_video is not granted.`
          : `The token answers as “${String(me.name || me.id || 'another account')}”, not as the Page in FACEBOOK_PAGE_ID. A user token cannot publish a Page video. Make a Page token and put it in FACEBOOK_PAGE_TOKEN.`,
      });
    } catch (error) {
      sendJson(response, 200, {
        ok: false,
        tokenIsPage: false,
        permissions: await readPermissions(config),
        message: facebookHint(error instanceof Error ? error.message : 'The token could not be read.', error?.code),
      });
    }
    return;
  }

  if (method === 'GET') {
    const platforms = {};
    for (const id of ['facebook', 'instagram', 'tiktok', 'x', 'linkedin']) {
      const missing = missingFor(id, config);
      platforms[id] = { ready: WIRED.has(id) && missing.length === 0, missing, wired: WIRED.has(id) };
    }
    sendJson(response, 200, {
      ok: true,
      switchedOn: Boolean(config.token),
      platforms,
      upload: { ready: Boolean(config.token && config.blobReady), maxBytes: MAX_BYTES, types: ALLOWED_TYPES },
    });
    return;
  }

  if (method !== 'POST') {
    sendJson(response, 405, { message: 'Method not allowed. Use GET for status or POST to publish.' });
    return;
  }

  if (!config.token) {
    sendJson(response, 503, {
      message: 'This relay is not switched on. Add SOCIAL_RELAY_TOKEN in Vercel, redeploy, then type the same value in the relay token field.',
    });
    return;
  }
  if (!safeEqual(bearerOf(request), config.token)) {
    sendJson(response, 401, { message: 'The relay token does not match SOCIAL_RELAY_TOKEN.' });
    return;
  }

  const body = bodyOf(request);
  const requested = Array.isArray(body.platforms) ? body.platforms.filter((id) => typeof id === 'string') : [];
  if (requested.length === 0) {
    sendJson(response, 400, { message: 'Send platforms: an array with at least one destination.' });
    return;
  }

  const fileUrl = String(body.fileUrl || '').trim();
  if (!/^https:\/\//i.test(fileUrl)) {
    sendJson(response, 400, {
      message: 'Send fileUrl: a public https link to the clip. This relay posts by URL, not by upload.',
    });
    return;
  }

  const metadata = body.metadata && typeof body.metadata === 'object' ? body.metadata : {};
  const results = [];

  for (const platform of requested) {
    if (!WIRED.has(platform)) {
      const missing = missingFor(platform, config);
      results.push({
        platform,
        ok: false,
        message:
          missing.length > 0
            ? `${platform} needs ${missing.join(', ')}. This relay posts to Facebook and Instagram only.`
            : `${platform} is not wired in this relay yet. It posts to Facebook and Instagram only.`,
      });
      continue;
    }

    const missing = missingFor(platform, config);
    if (missing.length > 0) {
      results.push({
        platform,
        ok: false,
        message: `Not set up: add ${missing.join(', ')} in Vercel, then redeploy.`,
      });
      continue;
    }

    try {
      const posted =
        platform === 'facebook'
          ? await postFacebook(config, { fileUrl, metadata })
          : await postInstagram(config, { fileUrl, metadata });
      results.push({
        platform,
        ok: true,
        id: posted.id,
        url: posted.url || undefined,
        message: platform === 'facebook' ? 'Posted to the Facebook Page.' : 'Posted to Instagram Reels.',
      });
    } catch (error) {
      const detail = error instanceof Error ? error.message : 'The post failed.';
      results.push({
        platform,
        ok: false,
        message: platform === 'facebook' ? facebookHint(detail, error?.code) : detail,
      });
    }
  }

  if (results.every((row) => row.ok)) await removeTemporary(fileUrl, config);
  sendJson(response, 200, { results });
}
