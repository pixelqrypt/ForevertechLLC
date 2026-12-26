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
 *   POST { platforms, metadata, fileName, fileUrl, instagramContainer? }
 *     → { results: [{ platform, ok, id?, url?, message, pending?, containerId? }] }
 *        `pending` means Instagram is still processing the upload; the same
 *        call again with that `containerId` keeps waiting instead of uploading.
 *        Every destination here takes a clip of ALL_PLATFORM_MAX_SECONDS or less.
 *   GET  → { ok, platforms: { facebook: { ready, missing }, … }, upload: { ready } }
 *   GET ?instagram=<containerId> → { ok, id?, url?, pending?, containerId?, message }
 *        Waits for an upload that was still processing, then publishes it. The
 *        browser calls it again on a timer, so a slow upload finishes without
 *        a second send. It never publishes an upload Instagram has not finished:
 *        that answer is code 9007, “Media ID is not available”. Code 2207085 is
 *        a fault on Instagram's side, so the same upload is kept and asked
 *        again rather than reported as a bad clip.
 *   GET ?accounts=1, Authorization: Bearer <visitor's Facebook token>
 *        → { ok, user: { id, name }, pages: [{ id, name, instagram_business_account }] }
 *        The card's sign-in: it names the Pages that person can post to. The
 *        token comes from the visitor's own Facebook login and is never stored.
 *   GET ?check=facebook → { ok, tokenIsPage, swapped, pageName, pages, permissions, message }
 *        Reads /me with the token, so a user token is named before a post.
 *        A user token that holds pages_show_list is read through /me/accounts
 *        for the Page's own token; `swapped` says that step worked.
 *        With FACEBOOK_APP_ID and FACEBOOK_APP_SECRET set, it also reads
 *        /debug_token and names every Page permission the token does not hold.
 * Auth: `Authorization: Bearer <SOCIAL_RELAY_TOKEN>` or `X-Relay-Token`.
 *
 * Environment
 *   SOCIAL_RELAY_TOKEN     required — the same value typed in the site's relay field
 *   FACEBOOK_PAGE_ID       the Page that receives the video
 *   FACEBOOK_PAGE_TOKEN    Page access token, or a user token with pages_show_list;
 *                          a user token is traded for its Page token in pageTokenFor()
 *   FACEBOOK_APP_ID        optional — with the secret, the check reads the token's scopes
 *   FACEBOOK_APP_SECRET    optional — see above; never sent to the browser
 *   INSTAGRAM_BUSINESS_ID  the Instagram professional account linked to that Page
 *   BLOB_READ_WRITE_TOKEN  added by Vercel when a Blob store is connected
 *
 * Nothing is stored here. The Page token is read from the environment on each
 * request and never sent to the browser.
 */
import { del } from '@vercel/blob';
import { applyCors, rateLimit } from './_security.js';

const GRAPH = 'https://graph.facebook.com/v21.0';
const BLOB_HOST_SUFFIX = '.blob.vercel-storage.com';
/**
 * Instagram reads the video asynchronously; this is how long we wait. Twenty
 * polls of 2.5 s fit inside the function's 60 s limit with room to answer.
 */
const IG_POLLS = 20;
const IG_POLL_MS = 2500;
const MAX_BYTES = 200 * 1024 * 1024;
/**
 * The one clip length every destination here takes, so a clip cut for one
 * platform never has to be cut again for another. Instagram also processes a
 * short clip quickly enough to finish inside this function's time limit.
 */
export const ALL_PLATFORM_MAX_SECONDS = 60;

const CORS = {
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

/**
 * A visitor's own Facebook sign-in, checked before it is used: a made-up value
 * gets nowhere. Nothing is stored, and the token is never logged.
 */
export async function verifyMetaToken(token) {
  const clean = String(token || '').trim();
  if (!clean) return null;
  try {
    const me = await graph('/me', { query: { fields: 'id,name', access_token: clean } });
    const id = String(me?.id || '');
    if (!id) return null;
    return { id, name: String(me?.name || '') };
  } catch {
    return null;
  }
}

/**
 * The Page or Instagram account a post uses.
 *
 * With a visitor's own token the account comes from that login, so the site
 * needs no Page id of its own. The relay still trades the user token for the
 * Page's own token, which pages_show_list allows.
 */
function personTarget(platform, config, accounts, personToken) {
  const pageId = String(accounts?.facebookPageId || '').trim();
  const instagramId = String(accounts?.instagramBusinessId || '').trim();
  if (platform === 'facebook') {
    if (!pageId) return { missing: ['a Facebook Page from that login'] };
    return { config: { ...config, pageId, pageToken: personToken }, token: personToken };
  }
  if (platform === 'instagram') {
    if (!instagramId) return { missing: ['an Instagram business account linked to that Page'] };
    return { config: { ...config, instagramId, pageToken: personToken }, token: personToken };
  }
  return { config, token: personToken };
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
  if (lower.includes('no permission to publish the video') || ((code === 200 || code === 100) && lower.includes('permission'))) {
    return `${text} The Page refused video from this token. Three things must be true: the token holds pages_show_list and pages_manage_posts, the person who made it can create content on this Page, and the app mode allows that permission. Open /api/social?check=facebook to see which one is missing.`;
  }
  if (code === 368 || lower.includes('abusive')) {
    return `${text} Facebook has limited this action for now, which happens after a run of posts on a new Page. Wait a day, post one clip by hand in the Facebook app, then try the relay again.`;
  }
  if (code === 389 || lower.includes('fetch video file')) {
    return `${text} Facebook could not download the clip from the temporary link. Send it again.`;
  }
  if (lower.includes('already been used') || lower.includes('been posted')) {
    return `${text} The relay removed the temporary copy, so send the clip again from the studio.`;
  }
  if (code === 100) {
    return `${text} Facebook rejected one value in the request. Check that FACEBOOK_PAGE_ID is the numeric Page id, and that the clip link opens in a browser without a sign-in.`;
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
      // Instagram puts its real reason in the subcode, not in the message.
      failure.subcode = data?.error?.error_subcode;
      failure.traceId = data?.error?.fbtrace_id;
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
 * A token that can post for the Page.
 *
 * Meta accepts a Page video only from a token for that Page. A user token that
 * holds pages_show_list can read the Page's own token from /me/accounts, so the
 * relay does that step here instead of asking for a second token by hand.
 * `pages` lists the Page names the token reaches — names only, never a token.
 */
export async function pageTokenFor(config) {
  const me = await graph('/me', {
    query: { fields: 'id,name', access_token: config.pageToken },
  });
  if (String(me.id || '') === String(config.pageId)) {
    return { token: config.pageToken, pageName: '', pages: [], person: String(me.name || '') };
  }

  let list;
  try {
    list = await graph('/me/accounts', {
      query: { fields: 'id,name,access_token', limit: 100, access_token: config.pageToken },
    });
  } catch (error) {
    const detail = error instanceof Error ? error.message : '';
    // "Tried accessing nonexisting field (accounts)" is how Graph answers a
    // Page token here: only a user has a Page list. The token itself is fine,
    // but it belongs to another Page, and a Page token posts only for its own.
    if (/nonexisting field \(accounts\)/i.test(detail)) {
      let configuredName = '';
      try {
        const page = await graph(`/${config.pageId}`, {
          query: { fields: 'name', access_token: config.pageToken },
        });
        configuredName = String(page.name || '');
      } catch {
        // The id is enough to make the mismatch clear.
      }
      const tokenName = String(me.name || me.id || '');
      const failure = new Error(
        `The token is a Page token for the Page “${tokenName}” (id ${String(me.id)}), but FACEBOOK_PAGE_ID is the Page “${configuredName || config.pageId}” (id ${config.pageId}). A Page token can post only for its own Page. Put ${String(me.id)} in FACEBOOK_PAGE_ID if “${tokenName}” is the Page you want, or make a token while “${configuredName || 'the Page in FACEBOOK_PAGE_ID'}” is the Page chosen in the Graph API Explorer.`,
      );
      failure.wrongPage = {
        tokenId: String(me.id || ''),
        tokenName,
        pageId: String(config.pageId),
        pageName: configuredName,
      };
      throw failure;
    }
    const failure = new Error(
      `The token is a user token and Facebook refused its Page list${detail ? `: ${detail}` : ''}. That list needs pages_show_list. Add pages_show_list to the token, check that this person works on the Page, and check the app mode: in Live mode a permission without Advanced access is dropped.`,
    );
    failure.pages = [];
    failure.accountsError = detail;
    throw failure;
  }
  const rows = Array.isArray(list?.data) ? list.data : [];
  const pages = rows.map((row) => String(row.name || '')).filter(Boolean);
  const match = rows.find((row) => String(row.id || '') === String(config.pageId));
  if (match?.access_token) {
    return {
      token: String(match.access_token),
      pageName: String(match.name || ''),
      pages,
      person: String(me.name || ''),
    };
  }

  const known = pages.length > 0 ? ` Page names this token reaches: ${pages.join(', ')}.` : ' This token reaches no Page.';
  const failure = new Error(
    `The token is a user token, not a Page token, and it cannot act for the Page in FACEBOOK_PAGE_ID.${known} Check that FACEBOOK_PAGE_ID is the Page id, that this person works on that Page, and that the token holds pages_show_list.`,
  );
  // The check link lists the Pages it reached; the post path only needs the words.
  failure.pages = pages;
  throw failure;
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

export async function postFacebook(config, { fileUrl, metadata, token }) {
  const form = new URLSearchParams({
    file_url: fileUrl,
    description: captionOf(metadata),
    access_token: token || config.pageToken,
  });
  const title = String(metadata?.title || '').trim();
  if (title) form.set('title', title.slice(0, 255));

  const data = await graph(`/${config.pageId}/videos`, { method: 'POST', form });
  const id = String(data.id || '');
  if (!id) throw new Error('Facebook accepted the video but returned no id.');
  return { id, url: `https://www.facebook.com/watch/?v=${encodeURIComponent(id)}` };
}

/** Waits until Instagram finishes processing the uploaded video. */
async function waitForInstagram(config, containerId, token) {
  let last = 'IN_PROGRESS';
  for (let attempt = 0; attempt < IG_POLLS; attempt += 1) {
    await sleep(IG_POLL_MS);
    const data = await graph(`/${containerId}`, {
      query: { fields: 'status_code,status', access_token: token || config.pageToken },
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

/**
 * Creates the Reels container, waits, then publishes it. A container id may be
 * passed in: Instagram keeps it for 24 hours, so a second call can keep waiting
 * on the same upload instead of making the browser send the clip again.
 */
export async function postInstagram(config, { fileUrl, metadata, token, containerId }) {
  const accessToken = token || config.pageToken;
  let id = String(containerId || '');
  if (!id) {
    const container = await graph(`/${config.instagramId}/media`, {
      method: 'POST',
      form: new URLSearchParams({
        media_type: 'REELS',
        video_url: fileUrl,
        // Reels reach the feed, which is what a stream clip is for.
        share_to_feed: 'true',
        caption: captionOf(metadata),
        access_token: accessToken,
      }),
    });
    id = String(container.id || '');
    if (!id) throw new Error('Instagram accepted the video but returned no container id.');
  }

  const status = await waitForInstagram(config, id, accessToken);
  if (status !== 'FINISHED') throw instagramPending(id);

  return publishInstagram(config, id, accessToken);
}

/**
 * An upload that is still processing is not a failure: Instagram keeps the
 * container, so the same id is asked about again instead of sending the clip.
 */
function instagramPending(containerId) {
  const seconds = Math.round((IG_POLLS * IG_POLL_MS) / 1000);
  const pending = new Error(
    `Instagram is still working on this clip after ${seconds} seconds. It keeps the upload, so the studio checks it again by itself — the clip is not sent twice.`,
  );
  pending.pendingContainerId = containerId;
  return pending;
}

/**
 * How many times media_publish is asked again. Instagram reports FINISHED a
 * moment before its own publish step accepts the upload, so the first call can
 * answer 9007 even when everything is in order.
 */
const PUBLISH_TRIES = 4;
const PUBLISH_RETRY_MS = 2500;

/** 9007 is Instagram's "this upload is not ready to publish" answer. */
function notReadyYet(error) {
  if (error?.code === 9007) return true;
  return /media id is not available|\(code 9007\)/i.test(String(error?.message || ''));
}

/**
 * 2207085 is a fault inside Instagram, not in the clip or the token. Meta's own
 * answers for it say "try again later", and the forums show it clears by
 * itself. The upload stays good for 24 hours, so the studio keeps the same
 * container and asks again instead of making the browser send the clip again.
 */
const TEMPORARY_PUBLISH_SUBCODE = 2207085;
const TEMPORARY_RETRY_MS = 3000;

function temporaryFault(error) {
  if (Number(error?.subcode) === TEMPORARY_PUBLISH_SUBCODE) return true;
  return /2207085/.test(String(error?.message || ''));
}

/**
 * Publishes a container Instagram says is finished, then reads its link.
 * A 9007 is asked again a few times before it becomes the answer, because
 * Instagram keeps working on the upload for a moment after FINISHED.
 */
async function publishInstagram(config, containerId, accessToken) {
  let published = null;
  let refusal = '';
  let temporary = '';
  let trace = '';
  for (let attempt = 0; attempt < PUBLISH_TRIES; attempt += 1) {
    if (attempt > 0) await sleep(refusal ? PUBLISH_RETRY_MS : TEMPORARY_RETRY_MS);
    try {
      published = await graph(`/${config.instagramId}/media_publish`, {
        method: 'POST',
        form: new URLSearchParams({ creation_id: containerId, access_token: accessToken }),
      });
      break;
    } catch (error) {
      trace = String(error?.traceId || '') || trace;
      if (temporaryFault(error)) {
        temporary = error instanceof Error ? error.message : '';
        refusal = '';
        continue;
      }
      if (!notReadyYet(error)) throw error;
      refusal = error instanceof Error ? error.message : '';
      temporary = '';
    }
  }
  if (!published && temporary) {
    const fault = new Error(
      `Instagram had a temporary fault on its own side (code 2207085) while publishing. Your clip and your login are fine. Instagram keeps the upload, so the studio tries the same upload again for a few minutes, without sending the clip again.${trace ? ` Meta trace: ${trace}.` : ''}`,
    );
    fault.code = -1;
    fault.subcode = TEMPORARY_PUBLISH_SUBCODE;
    fault.pendingContainerId = containerId;
    throw fault;
  }
  if (!published) {
    const failure = new Error(
      `Instagram could not use this upload: ${refusal || 'Media ID is not available'} The upload was not ready when the publish call went out, or it is older than 24 hours. Press Post to Instagram again to send the clip again.`,
    );
    failure.code = 9007;
    throw failure;
  }
  const mediaId = String(published.id || '');
  if (!mediaId) throw new Error('Instagram published the clip but returned no id.');

  let url = '';
  try {
    const info = await graph(`/${mediaId}`, { query: { fields: 'permalink', access_token: accessToken } });
    url = String(info.permalink || '');
  } catch {
    // The clip is live; the permalink is only a convenience.
  }
  return { id: mediaId, url: url || `https://www.instagram.com/${config.instagramId}/` };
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

  applyCors(request, response, {
    methods: 'GET, POST, OPTIONS',
    headers: 'Content-Type, Authorization, X-Relay-Token',
  });

  if (
    method !== 'OPTIONS' &&
    !rateLimit(request, response, {
      name: 'social',
      limit: method === 'POST' ? 30 : 120,
      windowMs: 60_000,
    })
  ) {
    return;
  }

  if (method === 'OPTIONS') {
    cors(response);
    response.statusCode = 204;
    response.end();
    return;
  }

  const config = relayConfig();

  // The card's Facebook sign-in: which Pages can this visitor's login post to?
  // Asked here so the browser never calls Facebook's API itself, and so a
  // refused Page list comes back as one clear sentence.
  if (
    method === 'GET' &&
    ['1', 'true', 'yes'].includes(String(request.query?.accounts || '').toLowerCase())
  ) {
    const token = bearerOf(request);
    if (!token) {
      sendJson(response, 401, {
        ok: false,
        message: 'Sign in with Facebook first, then press Connect Facebook & Instagram again.',
      });
      return;
    }
    const person = await verifyMetaToken(token);
    if (!person) {
      sendJson(response, 401, {
        ok: false,
        message: 'That Facebook sign-in is not valid any more. Press Connect Facebook & Instagram again.',
      });
      return;
    }
    try {
      const list = await graph('/me/accounts', {
        query: {
          fields: 'id,name,instagram_business_account{id,username}',
          limit: 100,
          access_token: token,
        },
      });
      sendJson(response, 200, {
        ok: true,
        user: person,
        pages: Array.isArray(list?.data) ? list.data : [],
      });
    } catch (error) {
      sendJson(response, 200, {
        ok: false,
        user: person,
        pages: [],
        message: `Facebook did not list this login's Pages: ${error instanceof Error ? error.message : 'no reason given'}. On the Facebook page, press Continue and allow access to the Page. In the Meta app, pages_show_list also needs to be allowed.`,
      });
    }
    return;
  }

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
      const person = String(me.name || me.id || 'another account');
      let pageName = '';
      let pages = [];
      let pagesError = '';
      let swapped = false;
      let wrongPage = null;
      try {
        const page = await graph(`/${config.pageId}`, {
          query: { fields: 'name', access_token: config.pageToken },
        });
        pageName = String(page.name || '');
      } catch {
        // The name is only a convenience; the token type is the answer.
      }
      if (!tokenIsPage) {
        try {
          const resolved = await pageTokenFor(config);
          swapped = Boolean(resolved.token);
          pages = resolved.pages;
          pageName = resolved.pageName || pageName;
        } catch (error) {
          // The message below names what a user token still needs.
          pages = Array.isArray(error?.pages) ? error.pages : [];
          pagesError = String(error?.accountsError || '');
          wrongPage = error?.wrongPage || null;
        }
      }
      const permissions = await readPermissions(config);
      const target = pageName || config.pageId;
      sendJson(response, 200, {
        ok: tokenIsPage || swapped,
        tokenIsPage,
        swapped,
        pageName,
        pages,
        pagesError,
        wrongPage,
        permissions,
        message: tokenIsPage
          ? `The token belongs to the Page “${target}”. If a post still fails with code 100 or 200, the person who made the token cannot create content on this Page, or the app mode does not allow pages_manage_posts.`
          : wrongPage
            ? `The token is a Page token for “${wrongPage.tokenName || wrongPage.tokenId}” (id ${wrongPage.tokenId}), but FACEBOOK_PAGE_ID is “${target}” (id ${wrongPage.pageId}). A Page token posts only for its own Page, so this pair can never work. Put ${wrongPage.tokenId} in FACEBOOK_PAGE_ID if “${wrongPage.tokenName}” is the Page you want, or make a Page token while “${target}” is the Page chosen in the Graph API Explorer.`
            : swapped
            ? `The token is a user token (“${person}”). The relay reads the Page token for “${target}” from it on every post, so Facebook receives a Page token. The person must still have a Page role that can create content.`
            : `The token is a user token (“${person}”) and it cannot act for the Page in FACEBOOK_PAGE_ID.${pages.length > 0 ? ` Pages it reaches: ${pages.join(', ')}.` : ''}${pagesError ? ` Facebook said: ${pagesError}.` : ''} Check the Page id, the person's Page role, and pages_show_list on the token.`,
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

  // A container left processing by the POST above. The browser asks again on a
  // timer, so a slow upload publishes itself instead of waiting for a resend.
  const container = String(request.query?.instagram || '').trim();
  if (method === 'GET' && container) {
    const siteTokenOk = Boolean(config.token) && safeEqual(bearerOf(request), config.token);
    const personToken = siteTokenOk ? '' : bearerOf(request);
    const person = siteTokenOk ? null : await verifyMetaToken(personToken);
    if (!siteTokenOk && !person) {
      sendJson(response, config.token || personToken ? 401 : 400, {
        message:
          config.token || personToken
            ? 'That Facebook sign-in is not valid any more. Press Connect Facebook & Instagram again.'
            : 'This relay is not switched on. Add SOCIAL_RELAY_TOKEN in Vercel, then redeploy.',
      });
      return;
    }
    let active = config;
    if (person) {
      const accountId = String(request.query?.account || '').trim();
      if (!accountId) {
        sendJson(response, 400, {
          ok: false,
          platform: 'instagram',
          message: 'Send account: the Instagram account id from your login, then try again.',
        });
        return;
      }
      active = { ...config, instagramId: accountId, pageToken: personToken };
    } else {
      const missing = missingFor('instagram', config);
      if (missing.length > 0) {
        sendJson(response, 200, {
          ok: false,
          platform: 'instagram',
          message: `Not set up: add ${missing.join(', ')} in Vercel, then redeploy.`,
        });
        return;
      }
    }
    try {
      const resolved = await pageTokenFor(active);
      // The status is read again first: publishing an upload Instagram has not
      // finished is what answers code 9007.
      const posted = await postInstagram(active, {
        token: resolved.token,
        containerId: container,
      });
      sendJson(response, 200, {
        ok: true,
        platform: 'instagram',
        id: posted.id,
        url: posted.url,
        message: 'Posted to Instagram Reels.',
      });
    } catch (error) {
      const pending = String(error?.pendingContainerId || '');
      sendJson(response, 200, {
        ok: false,
        platform: 'instagram',
        ...(pending ? { pending: true, containerId: pending } : {}),
        message: error instanceof Error ? error.message : 'The post failed.',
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

  const body = bodyOf(request);
  const accounts = body.accounts && typeof body.accounts === 'object' ? body.accounts : {};
  const siteTokenOk = Boolean(config.token) && safeEqual(bearerOf(request), config.token);
  const personToken = String(accounts.metaToken || '').trim();
  const person = siteTokenOk ? null : await verifyMetaToken(personToken);
  if (!siteTokenOk && !person) {
    sendJson(response, !config.token && !personToken ? 503 : 401, {
      message:
        !config.token && !personToken
          ? 'This relay is not switched on. Add SOCIAL_RELAY_TOKEN in Vercel, then redeploy.'
          : personToken
            ? 'That Facebook sign-in is not valid any more. Press Connect Facebook & Instagram again, then post.'
            : 'The relay token does not match SOCIAL_RELAY_TOKEN.',
    });
    return;
  }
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

  // Every platform starts at the same time. Facebook does not wait for
  // Instagram, and Instagram does not wait for Facebook.
  const results = await Promise.all(
    requested.map(async (platform) => {
      if (!WIRED.has(platform)) {
        const missing = missingFor(platform, config);
        return {
          platform,
          ok: false,
          message:
            missing.length > 0
              ? `${platform} needs ${missing.join(', ')}. This relay posts to Facebook and Instagram only.`
              : `${platform} is not wired in this relay yet. It posts to Facebook and Instagram only.`,
        };
      }

      const target = person
        ? personTarget(platform, config, accounts, personToken)
        : { config, token: '', missing: [] };
      if (person && target.missing?.length) {
        return {
          platform,
          ok: false,
          message: `That login needs ${target.missing.join(', ')}. Connect Facebook & Instagram again and pick the Page, then post.`,
        };
      }
      if (!person) {
        const missing = missingFor(platform, config);
        if (missing.length > 0) {
          return {
            platform,
            ok: false,
            message: `Not set up: add ${missing.join(', ')} in Vercel, then redeploy.`,
          };
        }
      }
      const active = target.config;

      try {
        const resolved = await pageTokenFor(active);
        const posted =
          platform === 'facebook'
            ? await postFacebook(active, { fileUrl, metadata, token: resolved.token })
            : await postInstagram(active, {
                fileUrl,
                metadata,
                token: resolved.token,
                // Only Instagram uses this: it resumes a container the relay
                // already made, so a slow upload is not sent twice.
                containerId: platform === 'instagram' ? body.instagramContainer : '',
              });
        return {
          platform,
          ok: true,
          id: posted.id,
          url: posted.url || undefined,
          message: platform === 'facebook' ? 'Posted to the Facebook Page.' : 'Posted to Instagram Reels.',
        };
      } catch (error) {
        const detail = error instanceof Error ? error.message : 'The post failed.';
        const pending = String(error?.pendingContainerId || '');
        return {
          platform,
          ok: false,
          ...(pending ? { pending: true, containerId: pending } : {}),
          message: platform === 'facebook' ? facebookHint(detail, error?.code) : detail,
        };
      }
    }),
  );

  if (results.every((row) => row.ok)) await removeTemporary(fileUrl, config);
  sendJson(response, 200, { results });
}
