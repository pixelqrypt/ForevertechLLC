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
const SCOPES = ['clips:edit', 'chat:read', 'channel:read:videos'];

const POPUP_NAME = 'tgos-twitch-signin';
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

function waitForRedirect(popup: Window, state: string): Promise<TwitchRedirect> {
  return new Promise((resolve, reject) => {
    const startedAt = Date.now();

    const timer = window.setInterval(() => {
      if (Date.now() - startedAt > TIMEOUT_MS) {
        finish(new Error('Twitch sign-in timed out. Close the Twitch window and try again.'));
        return;
      }
      if (popup.closed) {
        finish(new Error('The Twitch window closed before sign-in finished.'));
        return;
      }

      let href: string;
      try {
        href = popup.location.href;
      } catch {
        // Still on id.twitch.tv — not ours to read yet.
        return;
      }

      const redirect = readTwitchRedirect(href);
      if (!redirect) return;
      if (redirect.state !== state) {
        finish(new Error('Twitch answered a different sign-in request. Start again.'));
        return;
      }
      finish(null, redirect);
    }, 400);

    function finish(error: Error | null, redirect?: TwitchRedirect) {
      window.clearInterval(timer);
      try {
        if (!popup.closed) popup.close();
      } catch {
        // A cross-origin popup may refuse to close; the browser handles it.
      }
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

  const state = randomState();
  const popup = window.open(
    twitchAuthorizeUrl(state),
    POPUP_NAME,
    'width=520,height=720,menubar=no,toolbar=no',
  );
  if (!popup) {
    throw new Error('The sign-in window was blocked. Allow popups for this site, then try again.');
  }

  const redirect = await waitForRedirect(popup, state);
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
