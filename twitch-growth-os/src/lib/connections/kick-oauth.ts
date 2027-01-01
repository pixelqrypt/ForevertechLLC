/**
 * "Connect with Kick" for every visitor, the same way Twitch and Google work.
 *
 * Kick uses OAuth 2.1 with PKCE. The authorize step runs in the browser with
 * the site's one public value — its Kick app Client ID — and the short code
 * comes back to this page. The token exchange needs the app's Client Secret,
 * which never enters the browser: this site's own /api/kick route does that
 * step, then reads the signed-in Kick user and channel name.
 */

import type { KickCredentials } from '@/types/twitch-growth';

const BUILD_CLIENT_ID = (import.meta.env.VITE_KICK_CLIENT_ID ?? '').trim();

/** Where the owner's one-time value is kept when the build has none. */
export const KICK_CLIENT_ID_KEY = 'tgos.kick-client-id.v1';

/** Where the Kick sign-in is kept in this browser. */
export const KICK_CREDENTIALS_KEY = 'tgos.kick.v1';

function readStoredClientId(): string {
  if (typeof window === 'undefined') return '';
  try {
    return (window.localStorage.getItem(KICK_CLIENT_ID_KEY) ?? '').trim();
  } catch {
    return '';
  }
}

const CLIENT_ID = BUILD_CLIENT_ID || readStoredClientId();

/** The site's public Kick Client ID, or '' when it has not been set. */
export const kickClientId = CLIENT_ID;

/** True when sign-in can be offered. */
export const kickSignInReady = CLIENT_ID.length > 0;

/** True when the ID came from this browser rather than the build. */
export const kickClientIdIsStored = !BUILD_CLIENT_ID && CLIENT_ID.length > 0;

/**
 * Switches Kick sign-in on in this browser when the deployed build has no ID
 * yet. The Client ID is public by design; the Client Secret stays in Vercel.
 * Reloads so every screen sees the new value.
 */
export function saveKickClientId(id: string): void {
  const clean = id.trim();
  if (!clean) return;
  try {
    window.localStorage.setItem(KICK_CLIENT_ID_KEY, clean);
    // A new app means any old Kick login belongs to the old app.
    window.localStorage.removeItem(KICK_CREDENTIALS_KEY);
  } catch {
    return;
  }
  window.location.reload();
}

/** Forget only the app saved in this browser. */
export function forgetKickClientId(): void {
  try {
    window.localStorage.removeItem(KICK_CLIENT_ID_KEY);
  } catch {
    // Storage blocked; nothing to forget.
  }
}

/**
 * What the app reads to name the Kick user and channel. No write permission
 * is asked. Only `user:read` is requested: Kick answers "invalid scope" (400)
 * when the app asks for a scope its Kick app does not have turned on, and one
 * scope needs no space in the URL. The profile read still works without
 * `channel:read`; the channel name then comes from the Kick user name.
 */
const SCOPES = ['user:read'];

const POPUP_NAME = 'tgos-kick-signin';
const TIMEOUT_MS = 3 * 60 * 1000;
const API = '/api/kick';

/**
 * Must exactly match the Redirect URL registered on the Kick app.
 * The site root keeps the SPA fallback working.
 */
export function kickRedirectUri(): string {
  return `${window.location.origin}/`;
}

function base64Url(bytes: Uint8Array): string {
  let binary = '';
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function randomBytes(length: number): Uint8Array {
  const bytes = new Uint8Array(length);
  window.crypto.getRandomValues(bytes);
  return bytes;
}

function randomState(): string {
  return Array.from(randomBytes(16), (byte) => byte.toString(16).padStart(2, '0')).join('');
}

/** The secret half of PKCE, kept only in memory until the code returns. */
export function kickCodeVerifier(): string {
  return base64Url(randomBytes(48));
}

/** S256 challenge for a PKCE verifier. */
export async function kickCodeChallenge(verifier: string): Promise<string> {
  const digest = await window.crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier));
  return base64Url(new Uint8Array(digest));
}

export function kickAuthorizeUrl(
  state: string,
  codeChallenge: string,
  clientId = CLIENT_ID,
  redirect = kickRedirectUri(),
): string {
  const params = new URLSearchParams({
    client_id: clientId,
    response_type: 'code',
    redirect_uri: redirect,
    state,
    code_challenge: codeChallenge,
    code_challenge_method: 'S256',
  });
  // Encode the space between scopes as %20, never as '+'.
  const scope = encodeURIComponent(SCOPES.join(' '));
  return `https://id.kick.com/oauth/authorize?${params.toString()}&scope=${scope}`;
}

export interface KickRedirect {
  code: string | null;
  state: string | null;
  error: string | null;
}

/** Reads Kick's answer from a URL: `?code=…&state=…` or `?error=…`. */
export function readKickRedirect(href: string): KickRedirect | null {
  let url: URL;
  try {
    url = new URL(href);
  } catch {
    return null;
  }
  const code = url.searchParams.get('code');
  const error = url.searchParams.get('error');
  if (!code && !error) return null;
  const description = url.searchParams.get('error_description');
  return {
    code: code ?? null,
    state: url.searchParams.get('state'),
    error: error ? (description ? `${error}: ${description}` : error) : null,
  };
}

function waitForRedirect(popup: Window, state: string): Promise<KickRedirect> {
  return new Promise((resolve, reject) => {
    const startedAt = Date.now();

    const timer = window.setInterval(() => {
      if (Date.now() - startedAt > TIMEOUT_MS) {
        finish(
          new Error(
            'Kick sign-in timed out. Close the Kick window and try again. If Kick showed an error about the scope, turn on the user:read scope for the Kick app at kick.com/settings/developer.',
          ),
        );
        return;
      }
      if (popup.closed) {
        finish(
          new Error(
            'The Kick window closed before sign-in finished. If Kick showed an error about the scope, turn on the user:read scope for the Kick app at kick.com/settings/developer.',
          ),
        );
        return;
      }

      let href: string;
      try {
        href = popup.location.href;
      } catch {
        // Still on id.kick.com or kick.com — not ours to read yet.
        return;
      }

      const redirect = readKickRedirect(href);
      if (!redirect) return;
      if (redirect.state !== state) {
        finish(new Error('Kick answered a different sign-in request. Start again.'));
        return;
      }
      finish(null, redirect);
    }, 400);

    function finish(error: Error | null, redirect?: KickRedirect) {
      window.clearInterval(timer);
      try {
        if (!popup.closed) popup.close();
      } catch {
        // A cross-origin popup may refuse to close; the browser handles it.
      }
      if (error) reject(error);
      else resolve(redirect as KickRedirect);
    }
  });
}

async function readAnswer(response: Response, fallback: string): Promise<Record<string, unknown>> {
  const text = await response.text().catch(() => '');
  let payload: Record<string, unknown> = {};
  try {
    payload = text ? (JSON.parse(text) as Record<string, unknown>) : {};
  } catch {
    payload = {};
  }
  if (!response.ok) {
    const message = typeof payload.message === 'string' ? payload.message.trim() : '';
    throw new Error(message || `${fallback} (${response.status})`);
  }
  return payload;
}

interface KickToken {
  accessToken: string;
  refreshToken: string;
  expiresIn: number;
  scope: string;
}

/** Trades the one-time code through this site's route, where the secret lives. */
async function exchangeKickCode(code: string, codeVerifier: string): Promise<KickToken> {
  let response: Response;
  try {
    response = await fetch(API, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify({
        action: 'exchange',
        code,
        codeVerifier,
        redirectUri: kickRedirectUri(),
        clientId: CLIENT_ID,
      }),
    });
  } catch {
    throw new Error('Could not reach the Kick sign-in service. Check your connection, then try again.');
  }
  const payload = await readAnswer(response, 'Kick sign-in failed');
  const accessToken = typeof payload.accessToken === 'string' ? payload.accessToken.trim() : '';
  if (!accessToken) throw new Error('Kick did not return an access token.');
  return {
    accessToken,
    refreshToken: typeof payload.refreshToken === 'string' ? payload.refreshToken : '',
    expiresIn: Number(payload.expiresIn) || 3600,
    scope: typeof payload.scope === 'string' ? payload.scope : '',
  };
}

function asRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' ? (value as Record<string, unknown>) : {};
}

interface KickProfile {
  userId: string;
  name: string;
  profilePicture: string;
  channelSlug: string;
}

/** Reads the signed-in Kick user and channel through this site's route. */
async function fetchKickProfile(accessToken: string): Promise<KickProfile> {
  let response: Response;
  try {
    response = await fetch(`${API}?me=1`, {
      headers: { Authorization: `Bearer ${accessToken}`, Accept: 'application/json' },
    });
  } catch {
    throw new Error('Could not reach Kick to read your channel. Check your connection, then try again.');
  }
  const payload = await readAnswer(response, 'Kick could not read your channel');
  const user = asRecord(payload.user);
  const channel = asRecord(payload.channel);
  const userId = String(user.user_id ?? channel.broadcaster_user_id ?? '').trim();
  const name = String(user.name ?? '').trim();
  const channelSlug = String(channel.slug ?? '').trim().toLowerCase();
  return {
    userId,
    name,
    profilePicture: String(user.profile_picture ?? '').trim(),
    channelSlug,
  };
}

export interface ConnectKickOptions {
  /**
   * The sign-in window opens Kick's own page again, where the person can
   * approve the app for another Kick account or channel.
   */
  switchAccount?: boolean;
}

/** Where a sign-in that continues in this tab keeps its secret and state. */
export const KICK_PENDING_KEY = 'tgos.kick-pending.v1';

interface KickPending {
  verifier: string;
  state: string;
}

function kickErrorMessage(error: string): string {
  if (/invalid[_ ]?scope/i.test(error)) {
    return `Kick rejected the sign-in (${error}). Turn on the user:read scope for the Kick app at kick.com/settings/developer, then try again.`;
  }
  return `Kick rejected the sign-in (${error}).`;
}

function readPending(): KickPending | null {
  try {
    const raw = window.sessionStorage.getItem(KICK_PENDING_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as { verifier?: unknown; state?: unknown };
    if (typeof parsed?.verifier !== 'string' || typeof parsed?.state !== 'string') return null;
    return { verifier: parsed.verifier, state: parsed.state };
  } catch {
    return null;
  }
}

function forgetPending(): void {
  try {
    window.sessionStorage.removeItem(KICK_PENDING_KEY);
  } catch {
    // Storage blocked; nothing to forget.
  }
}

/** True when this page load is the return from a sign-in that ran in this tab. */
export function hasPendingKickSignIn(): boolean {
  if (typeof window === 'undefined') return false;
  if (!readPending()) return false;
  const redirect = readKickRedirect(window.location.href);
  return Boolean(redirect && (redirect.code || redirect.error));
}

/** Removes Kick's answer from the address bar so a reload does not replay it. */
function clearKickAnswerFromUrl(): void {
  try {
    const url = new URL(window.location.href);
    for (const key of ['code', 'state', 'error', 'error_description']) {
      url.searchParams.delete(key);
    }
    window.history.replaceState(null, '', `${url.pathname}${url.search}${url.hash}`);
  } catch {
    // History is read-only here; the pending value is already gone.
  }
}

async function finishKickSignIn(redirect: KickRedirect, verifier: string): Promise<KickCredentials> {
  if (redirect.error) throw new Error(kickErrorMessage(redirect.error));
  if (!redirect.code) throw new Error('Kick did not return a sign-in code.');

  const token = await exchangeKickCode(redirect.code, verifier);
  const profile = await fetchKickProfile(token.accessToken);
  const login = (profile.channelSlug || profile.name).toLowerCase();

  return {
    clientId: CLIENT_ID,
    accessToken: token.accessToken,
    refreshToken: token.refreshToken,
    login,
    ...(profile.userId ? { userId: profile.userId } : {}),
    ...(profile.name ? { displayName: profile.name } : {}),
    channelSlug: profile.channelSlug,
    ...(profile.profilePicture ? { profilePicture: profile.profilePicture } : {}),
    scopes: token.scope.split(' ').filter(Boolean),
    validatedAt: Date.now(),
    expiresAt: Date.now() + token.expiresIn * 1000,
    authKind: 'oauth',
  };
}

let resumingKick: Promise<KickCredentials | null> | null = null;

/**
 * Finishes a sign-in that came back to this tab (the popup was blocked, so
 * the whole page went to Kick). Returns null when this page load is not one.
 */
export function resumeKickSignIn(): Promise<KickCredentials | null> {
  if (resumingKick) return resumingKick;
  resumingKick = (async () => {
    if (typeof window === 'undefined') return null;
    const redirect = readKickRedirect(window.location.href);
    const pending = readPending();
    if (!redirect || !pending) return null;
    clearKickAnswerFromUrl();
    forgetPending();
    if (redirect.state !== pending.state) {
      throw new Error('Kick answered a different sign-in request. Press Sign in with Kick again.');
    }
    return finishKickSignIn(redirect, pending.verifier);
  })().finally(() => {
    resumingKick = null;
  });
  return resumingKick;
}

function closePopup(popup: Window | null): void {
  try {
    if (popup && !popup.closed) popup.close();
  } catch {
    // A cross-origin popup may refuse to close; the browser handles it.
  }
}

/**
 * Opens Kick's sign-in window and returns the visitor's own credentials and
 * channel. If the browser blocks the window, the same sign-in runs in this
 * tab and finishes when Kick sends the visitor back. Throws with a sentence
 * the UI can show as-is when anything fails.
 */
export async function connectKick(options: ConnectKickOptions = {}): Promise<KickCredentials> {
  if (!kickSignInReady) {
    throw new Error(
      'This site has no Kick Client ID yet. The site owner sets VITE_KICK_CLIENT_ID and redeploys.',
    );
  }

  // Open the window now, inside the click. A window opened after an await
  // looks like a popup ad to the browser and gets blocked.
  const popupName = options.switchAccount ? `${POPUP_NAME}-switch` : POPUP_NAME;
  const popup = window.open(
    'about:blank',
    popupName,
    'width=520,height=760,menubar=no,toolbar=no',
  );

  let verifier: string;
  let challenge: string;
  let state: string;
  try {
    verifier = kickCodeVerifier();
    challenge = await kickCodeChallenge(verifier);
    state = randomState();
  } catch {
    closePopup(popup);
    throw new Error(
      'Could not start the Kick sign-in in this browser. Reload the page, then try again.',
    );
  }

  const url = kickAuthorizeUrl(state, challenge);

  if (!popup || popup.closed) {
    // The browser blocked the window. Run the same sign-in in this tab: the
    // secret and state wait in sessionStorage until Kick sends the tab back.
    try {
      window.sessionStorage.setItem(KICK_PENDING_KEY, JSON.stringify({ verifier, state }));
    } catch {
      throw new Error('The sign-in window was blocked. Allow popups for this site, then try again.');
    }
    window.location.assign(url);
    // The page is leaving for Kick. resumeKickSignIn finishes the sign-in.
    return new Promise<KickCredentials>(() => {});
  }

  try {
    popup.location.replace(url);
  } catch {
    popup.location.href = url;
  }

  const redirect = await waitForRedirect(popup, state);
  return finishKickSignIn(redirect, verifier);
}

/**
 * Asks Kick to drop this token, so a signed-out channel is no longer active.
 * Best effort: a blocked or offline request still clears it in this browser.
 */
export async function revokeKickToken(token: string): Promise<void> {
  const value = token.trim();
  if (!value) return;
  try {
    await fetch(
      `https://id.kick.com/oauth/revoke?token=${encodeURIComponent(value)}&token_hint_type=access_token`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      },
    );
  } catch {
    // The token is still removed from this browser.
  }
}

/** The Kick token saved in this browser, or '' when there is none. */
function storedToken(): string {
  if (typeof window === 'undefined') return '';
  try {
    const raw = window.localStorage.getItem(KICK_CREDENTIALS_KEY);
    if (!raw) return '';
    const parsed = JSON.parse(raw) as { accessToken?: unknown };
    return typeof parsed?.accessToken === 'string' ? parsed.accessToken.trim() : '';
  } catch {
    return '';
  }
}

/**
 * Absolute Kick sign-off in this browser: revokes the token with Kick, forgets
 * the Kick channel and the saved Kick Client ID, then reloads clean. The next
 * sign-in can use another app or channel.
 */
export async function resetKickConnection(
  credentials?: { accessToken?: string | null } | null,
  reload = true,
): Promise<void> {
  const token = credentials?.accessToken?.trim() || storedToken();
  try {
    window.localStorage.removeItem(KICK_CREDENTIALS_KEY);
    window.localStorage.removeItem(KICK_CLIENT_ID_KEY);
  } catch {
    // Storage blocked; the token is still revoked below.
  }
  if (token && typeof window !== 'undefined') {
    await Promise.race([
      revokeKickToken(token),
      new Promise<void>((resolve) => window.setTimeout(resolve, 1200)),
    ]);
  }
  if (reload && typeof window !== 'undefined') window.location.reload();
}
