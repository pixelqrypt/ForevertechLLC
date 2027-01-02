import { getUser, validateToken } from '@/lib/twitch/helix';
import type { TwitchCredentials } from '@/types/twitch-growth';

/**
 * "Connect with Twitch" for every visitor, with no server.
 *
 * This is Twitch's implicit grant: their sign-in window comes back with the
 * visitor's own token in the URL fragment, which only this page can read. The
 * site needs one public value — its Twitch application's Client ID — and no
 * secret at all, so nobody has to prepare a token on a customer's behalf.
 */

const CLIENT_ID = (import.meta.env.VITE_TWITCH_CLIENT_ID ?? '').trim();

/** The site's public Twitch Client ID, or '' when it has not been set. */
export const twitchClientId = CLIENT_ID;

/** True when sign-in can be offered. */
export const twitchSignInReady = CLIENT_ID.length > 0;

/** Permissions the app actually uses, and why. */
const SCOPES = ['clips:edit', 'chat:read'];

const POPUP_NAME = 'tgos-twitch-signin';
/** Holds the answer between the sign-in window and the page that opened it. */
export const TWITCH_POPUP_RESULT_KEY = 'tgos.twitch-popup.v1';
const TIMEOUT_MS = 3 * 60 * 1000;

/**
 * Must match a redirect URL registered on the Twitch application.
 * The site root keeps the SPA fallback working; the fragment is stripped by the
 * caller as soon as the token is read.
 */
export function twitchRedirectUri(): string {
  return `${window.location.origin}/`;
}

function randomState(): string {
  const bytes = new Uint8Array(16);
  window.crypto.getRandomValues(bytes);
  return Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('');
}

export function twitchAuthorizeUrl(state: string): string {
  const params = new URLSearchParams({
    client_id: CLIENT_ID,
    redirect_uri: twitchRedirectUri(),
    response_type: 'token',
    scope: SCOPES.join(' '),
    state,
  });
  return `https://id.twitch.tv/oauth2/authorize?${params.toString()}`;
}

export interface TwitchRedirect {
  accessToken: string | null;
  state: string | null;
  error: string | null;
}

/** Reads Twitch's answer from a URL: `#access_token=…` or `?error=…`. */
export function readTwitchRedirect(href: string): TwitchRedirect | null {
  let url: URL;
  try {
    url = new URL(href);
  } catch {
    return null;
  }

  const fragment = new URLSearchParams(url.hash.replace(/^#/, ''));
  const accessToken = fragment.get('access_token');
  const error = url.searchParams.get('error') ?? fragment.get('error');
  if (!accessToken && !error) return null;

  const description =
    url.searchParams.get('error_description') ?? fragment.get('error_description');

  return {
    accessToken,
    state: fragment.get('state') ?? url.searchParams.get('state'),
    error: error ? (description ? `${error}: ${description}` : error) : null,
  };
}

interface TwitchPopupAnswer {
  state: string;
  accessToken: string | null;
  error: string | null;
}

function readPopupAnswer(): TwitchPopupAnswer | null {
  try {
    const raw = window.localStorage.getItem(TWITCH_POPUP_RESULT_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<TwitchPopupAnswer>;
    if (!parsed || typeof parsed.state !== 'string') return null;
    return {
      state: parsed.state,
      accessToken: typeof parsed.accessToken === 'string' ? parsed.accessToken : null,
      error: typeof parsed.error === 'string' ? parsed.error : null,
    };
  } catch {
    return null;
  }
}

function clearPopupAnswer(): void {
  try {
    window.localStorage.removeItem(TWITCH_POPUP_RESULT_KEY);
  } catch {
    // Storage blocked: no answer can pass between windows.
  }
}

/**
 * Runs before the app starts.
 *
 * Twitch sends the sign-in window back to the site root with the answer after
 * `#`. Twitch's own pages cut the window's link to the page that opened it, so
 * that page cannot read the answer from the window. Keep the app off in the
 * sign-in window, leave the answer in browser storage for the page that opened
 * it, and close the window. Returns true when the app must not start here.
 */
export function consumeTwitchPopupLanding(): boolean {
  if (typeof window === 'undefined') return false;
  let fragment: URLSearchParams;
  try {
    fragment = new URLSearchParams(window.location.hash.replace(/^#/, ''));
  } catch {
    fragment = new URLSearchParams();
  }
  // The sign-in window keeps its name through Twitch's pages. Twitch's token
  // answer also carries token_type=bearer, which Facebook never sends.
  const namedSignInWindow = window.name === POPUP_NAME;
  const twitchAnswerInHash = fragment.has('token_type');
  if (!namedSignInWindow && !twitchAnswerInHash) return false;

  const answer = readTwitchRedirect(window.location.href);
  if (answer) {
    const stored: TwitchPopupAnswer = {
      state: answer.state ?? '',
      accessToken: answer.accessToken,
      error: answer.error,
    };
    try {
      window.localStorage.setItem(TWITCH_POPUP_RESULT_KEY, JSON.stringify(stored));
    } catch {
      // Storage blocked: the page that opened this window times out.
    }
  }
  try {
    window.history.replaceState(null, '', `${window.location.pathname}${window.location.search}`);
  } catch {
    // An old browser keeps the hash; the answer is already stored.
  }
  window.setTimeout(() => {
    try {
      window.close();
    } catch {
      // The browser keeps the window open; it shows the short message only.
    }
  }, 150);
  return true;
}

function waitForPopupAnswer(state: string, popup: Window): Promise<TwitchRedirect> {
  return new Promise((resolve, reject) => {
    const startedAt = Date.now();
    let settled = false;
    const timer = window.setInterval(check, 400);
    window.addEventListener('storage', onStorage);

    function check() {
      if (settled) return;
      if (Date.now() - startedAt > TIMEOUT_MS) {
        finish(new Error('Twitch sign-in timed out. Start again.'));
        return;
      }
      const stored = readPopupAnswer();
      if (!stored) return;
      if (stored.state !== state) {
        finish(new Error('Twitch answered a different sign-in request. Start again.'));
        return;
      }
      finish(null, {
        accessToken: stored.accessToken,
        state: stored.state,
        error: stored.error,
      });
    }

    function onStorage(event: StorageEvent) {
      if (event.key === TWITCH_POPUP_RESULT_KEY) check();
    }

    function finish(error: Error | null, redirect?: TwitchRedirect) {
      if (settled) return;
      settled = true;
      window.clearInterval(timer);
      window.removeEventListener('storage', onStorage);
      try {
        if (!popup.closed) popup.close();
      } catch {
        // A cross-origin popup may refuse to close; the browser handles it.
      }
      clearPopupAnswer();
      if (error) reject(error);
      else resolve(redirect as TwitchRedirect);
    }
  });
}

/**
 * Opens Twitch's sign-in window and returns the visitor's own credentials.
 * Throws with a sentence the UI can show as-is when anything goes wrong.
 */
export async function connectTwitch(): Promise<TwitchCredentials> {
  if (!twitchSignInReady) {
    throw new Error(
      'This site has no Twitch Client ID yet. The site owner sets VITE_TWITCH_CLIENT_ID and redeploys.',
    );
  }

  clearPopupAnswer();
  const state = randomState();
  const popup = window.open(
    twitchAuthorizeUrl(state),
    POPUP_NAME,
    'width=520,height=720,menubar=no,toolbar=no',
  );
  if (!popup) {
    throw new Error('The sign-in window was blocked. Allow popups for this site, then try again.');
  }

  const redirect = await waitForPopupAnswer(state, popup);
  if (redirect.error) throw new Error(`Twitch rejected the sign-in (${redirect.error}).`);
  if (!redirect.accessToken) throw new Error('Twitch did not return an access token.');

  const draft: TwitchCredentials = {
    clientId: CLIENT_ID,
    accessToken: redirect.accessToken,
    login: '',
    authKind: 'oauth',
  };

  const validation = await validateToken(draft);
  if (validation.clientId !== CLIENT_ID) {
    throw new Error('That token was issued for a different Twitch Client ID.');
  }

  const user = await getUser(validation.login, draft);
  return {
    ...draft,
    login: user?.login ?? validation.login,
    userId: user?.id ?? validation.userId,
    displayName: user?.displayName ?? validation.login,
    scopes: validation.scopes,
    validatedAt: Date.now(),
    expiresAt: Date.now() + validation.expiresInSeconds * 1000,
  };
}
