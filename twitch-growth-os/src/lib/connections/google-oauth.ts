import { AUTO_PUBLISH_KEY } from '../publish/auto';

/**
 * "Connect with Google" for every visitor, with no server.
 *
 * Google Identity Services' token model does the whole flow in the browser:
 * the site needs one public value — its Google OAuth Client ID — and no secret.
 * The token is short-lived (about an hour) and belongs to whoever signed in.
 */

const BUILD_CLIENT_ID = (import.meta.env.VITE_GOOGLE_CLIENT_ID ?? '').trim();

/** Where the owner's one-time value is kept when the build has none. */
export const GOOGLE_CLIENT_ID_KEY = 'tgos.google-client-id.v1';

/** Where the YouTube sign-in is kept in this browser. */
export const YOUTUBE_CREDENTIALS_KEY = 'tgos.youtube.v1';

/** Set by Reset Google, so the Client ID field opens after the reload. */
const GOOGLE_SETUP_OPEN_KEY = 'tgos.google-setup-open.v1';

function readStoredClientId(): string {
  if (typeof window === 'undefined') return '';
  try {
    return (window.localStorage.getItem(GOOGLE_CLIENT_ID_KEY) ?? '').trim();
  } catch {
    return '';
  }
}

// A Client ID saved in this browser wins over the build, so the owner can
// switch to a new Google client without a redeploy. Reset Google clears it.
const CLIENT_ID = readStoredClientId() || BUILD_CLIENT_ID;

/** The site's public Google Client ID, or '' when it has not been set. */
export const googleClientId = CLIENT_ID;

/** True when sign-in can be offered. */
export const googleSignInReady = CLIENT_ID.length > 0;

/** True when this browser uses a different ID from the build. */
export const googleClientIdIsStored =
  CLIENT_ID.length > 0 && CLIENT_ID !== BUILD_CLIENT_ID;

/**
 * Switches sign-in on in this browser when the deployed build has no ID yet,
 * so the owner does not have to wait for a redeploy. The value is public by
 * design — a Google OAuth Client ID is not a secret. Reloads so every screen
 * sees it.
 */
export function saveGoogleClientId(id: string): void {
  const clean = id.trim();
  if (!clean) return;
  try {
    window.localStorage.setItem(GOOGLE_CLIENT_ID_KEY, clean);
    // A new client means any old Google login belongs to the old client.
    window.localStorage.removeItem(YOUTUBE_CREDENTIALS_KEY);
  } catch {
    return;
  }
  window.location.reload();
}

/** Forgets the value saved in this browser. */
export function forgetGoogleClientId(): void {
  try {
    window.localStorage.removeItem(GOOGLE_CLIENT_ID_KEY);
  } catch {
    // Storage blocked; nothing to forget.
  }
}

/** True once after Reset Google, then cleared. */
export function consumeGoogleSetupOpen(): boolean {
  if (typeof window === 'undefined') return false;
  try {
    const open = window.localStorage.getItem(GOOGLE_SETUP_OPEN_KEY) === '1';
    if (open) window.localStorage.removeItem(GOOGLE_SETUP_OPEN_KEY);
    return open;
  } catch {
    return false;
  }
}

/**
 * `youtube.readonly` covers live chat and "my broadcast";
 * `youtube.upload` covers posting a clip the visitor chose.
 */
const SCOPES = [
  'https://www.googleapis.com/auth/youtube.readonly',
  'https://www.googleapis.com/auth/youtube.upload',
];

const SCRIPT_ID = 'tgos-google-identity';
const SCRIPT_SRC = 'https://accounts.google.com/gsi/client';

interface GoogleTokenResponse {
  access_token?: string;
  expires_in?: number;
  scope?: string;
  error?: string;
  error_description?: string;
}

interface GoogleTokenClient {
  requestAccessToken: (overrides?: { prompt?: string }) => void;
}

interface GoogleOAuth2 {
  initTokenClient: (config: {
    client_id: string;
    scope: string;
    callback: (response: GoogleTokenResponse) => void;
    error_callback?: (error: { type?: string; message?: string }) => void;
  }) => GoogleTokenClient;
}

declare global {
  interface Window {
    google?: { accounts?: { oauth2?: GoogleOAuth2 } };
  }
}

function loadGoogleIdentity(): Promise<GoogleOAuth2> {
  const ready = window.google?.accounts?.oauth2;
  if (ready) return Promise.resolve(ready);

  return new Promise((resolve, reject) => {
    const existing = document.getElementById(SCRIPT_ID) as HTMLScriptElement | null;
    const script = existing ?? document.createElement('script');

    script.addEventListener(
      'load',
      () => {
        const oauth2 = window.google?.accounts?.oauth2;
        if (oauth2) resolve(oauth2);
        else reject(new Error('Google sign-in loaded but was not available. A script blocker may be on.'));
      },
      { once: true },
    );
    script.addEventListener(
      'error',
      () => reject(new Error('Google sign-in could not load. Check the connection or any script blocker.')),
      { once: true },
    );

    if (!existing) {
      script.id = SCRIPT_ID;
      script.src = SCRIPT_SRC;
      script.async = true;
      script.defer = true;
      document.head.appendChild(script);
    }
  });
}

export interface GoogleToken {
  accessToken: string;
  expiresAt: number;
  scopes: string[];
}

function messageOf(error?: { type?: string; message?: string }): string {
  if (error?.message) return error.message;
  if (error?.type === 'popup_closed') return 'The Google window closed before sign-in finished.';
  if (error?.type === 'popup_failed_to_open') return 'The sign-in window was blocked. Allow popups for this site.';
  return 'Google sign-in was blocked.';
}

export interface ConnectGoogleOptions {
  /**
   * Show Google's account picker, so the user can choose another account.
   * Without it Google silently reuses the account that signed in last.
   */
  selectAccount?: boolean;
}

/** Opens Google's consent window and resolves with the visitor's token. */
export async function connectGoogle(options: ConnectGoogleOptions = {}): Promise<GoogleToken> {
  if (!googleSignInReady) {
    throw new Error(
      'This site has no Google Client ID yet. The site owner sets VITE_GOOGLE_CLIENT_ID and redeploys.',
    );
  }

  const oauth2 = await loadGoogleIdentity();

  return new Promise((resolve, reject) => {
    const client = oauth2.initTokenClient({
      client_id: CLIENT_ID,
      scope: SCOPES.join(' '),
      callback: (response) => {
        if (!response.access_token) {
          reject(
            new Error(
              response.error === 'access_denied'
                ? 'Google sign-in was cancelled.'
                : response.error_description || response.error || 'Google did not return a token.',
            ),
          );
          return;
        }
        resolve({
          accessToken: response.access_token,
          expiresAt: Date.now() + (response.expires_in ?? 3600) * 1000,
          scopes: (response.scope ?? '').split(' ').filter(Boolean),
        });
      },
      error_callback: (error) => reject(new Error(messageOf(error))),
    });

    // `select_account` lists the Google accounts in this browser and offers
    // "Use another account", so the user can switch. Empty prompt is silent.
    client.requestAccessToken({ prompt: options.selectAccount ? 'select_account' : '' });
  });
}

/** The token saved in this browser, or '' when there is none. */
function storedToken(): string {
  if (typeof window === 'undefined') return '';
  try {
    const raw = window.localStorage.getItem(YOUTUBE_CREDENTIALS_KEY);
    if (!raw) return '';
    const parsed = JSON.parse(raw) as { accessToken?: unknown };
    return typeof parsed?.accessToken === 'string' ? parsed.accessToken.trim() : '';
  } catch {
    return '';
  }
}

/**
 * Asks Google to drop this token, so a signed-out account cannot post again.
 * Best effort: a blocked or offline request still clears the token here.
 */
export async function revokeGoogleToken(token: string): Promise<void> {
  const value = token.trim();
  if (!value) return;
  try {
    await fetch(`https://oauth2.googleapis.com/revoke?token=${encodeURIComponent(value)}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    });
  } catch {
    // The token is still removed from this browser.
  }
}

/** Unticks YouTube from the auto-send destinations, so a reset leaves no stale target. */
function forgetYouTubeDestination(): void {
  try {
    const raw = window.localStorage.getItem(AUTO_PUBLISH_KEY);
    if (!raw) return;
    const parsed = JSON.parse(raw) as { platforms?: unknown };
    if (!parsed || typeof parsed !== 'object' || !Array.isArray(parsed.platforms)) return;
    parsed.platforms = parsed.platforms.filter((id) => id !== 'youtube');
    window.localStorage.setItem(AUTO_PUBLISH_KEY, JSON.stringify(parsed));
  } catch {
    // Nothing to clean.
  }
}

/**
 * Absolute sign-off in this browser, like the Facebook & Instagram reset:
 * revokes the token with Google, forgets the saved YouTube login, the saved
 * Google Client ID (the old client) and the YouTube destination, then reloads
 * with an empty state. The next sign-in opens Google's account picker and the
 * owner can enter a new Client ID.
 *
 * Google's own sign-in cookie lives on accounts.google.com and cannot be
 * deleted by this site. The link to Google's sign-out page drops that session.
 */
export async function resetGoogleConnection(
  credentials?: { accessToken?: string | null } | null,
  reload = true,
): Promise<void> {
  const token = credentials?.accessToken?.trim() || storedToken();
  try {
    window.localStorage.removeItem(YOUTUBE_CREDENTIALS_KEY);
    window.localStorage.removeItem(GOOGLE_CLIENT_ID_KEY);
    // Open the Client ID field after the reload, so a new client can be added.
    window.localStorage.setItem(GOOGLE_SETUP_OPEN_KEY, '1');
  } catch {
    // Storage blocked; the token is still revoked below.
  }
  forgetYouTubeDestination();
  if (token && typeof window !== 'undefined') {
    // Give Google a moment to take the revoke before the page reloads.
    await Promise.race([
      revokeGoogleToken(token),
      new Promise<void>((resolve) => window.setTimeout(resolve, 1200)),
    ]);
  }
  if (reload && typeof window !== 'undefined') window.location.reload();
}
