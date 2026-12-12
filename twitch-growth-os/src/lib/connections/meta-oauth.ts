/**
 * "Connect Facebook & Instagram" for every visitor, with no server secret.
 *
 * Facebook's own SDK runs the sign-in in the browser and hands back the
 * visitor's own user token. That token posts only for Pages the visitor can
 * already act on, so this cannot post on someone else's behalf. The site needs
 * one public value — the Meta app id — and no secret, so nobody prepares a
 * token for a customer.
 */

const BUILD_APP_ID = (import.meta.env.VITE_FACEBOOK_APP_ID ?? '').trim();

/** Where the owner's app id is kept when the build has none. */
const APP_KEY = 'tgos.facebook-app-id.v1';
/** The visitor's own sign-in, kept in this browser only. */
const ACCOUNT_KEY = 'tgos.meta-account.v1';

function readLocal(key: string): string {
  if (typeof window === 'undefined') return '';
  try {
    return (window.localStorage.getItem(key) ?? '').trim();
  } catch {
    return '';
  }
}

const APP_ID = BUILD_APP_ID || readLocal(APP_KEY);

/** The site's public Meta app id, or '' when it has not been set. */
export const metaAppId = APP_ID;

/** True when the sign-in button can work. */
export const metaSignInReady = APP_ID.length > 0;

/** The permissions a Page video and a Reel need, and nothing more. */
export const META_SCOPES = [
  'pages_show_list',
  'pages_manage_posts',
  'instagram_basic',
  'instagram_content_publish',
];

export const META_API_VERSION = 'v21.0';

export interface MetaPage {
  id: string;
  name: string;
  instagramId?: string;
  instagramName?: string;
}

export interface MetaAccount {
  accessToken: string;
  expiresAt: number;
  userId: string;
  userName: string;
  /** Every Page this login reaches, so the card can name them. */
  pages: MetaPage[];
  /** The Page that receives a clip. */
  pageId: string;
  /** The Instagram business account linked to that Page, or ''. */
  instagramId: string;
}

function asRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' ? (value as Record<string, unknown>) : {};
}

/** Reads `/me/accounts` into Pages, with the Instagram account each one holds. */
export function parsePages(payload: unknown): MetaPage[] {
  const rows = asRecord(payload).data;
  if (!Array.isArray(rows)) return [];
  const pages: MetaPage[] = [];
  for (const row of rows) {
    const item = asRecord(row);
    const id = String(item.id ?? '').trim();
    if (!id) continue;
    const linked = asRecord(item.instagram_business_account);
    const instagramId = String(linked.id ?? '').trim();
    pages.push({
      id,
      name: String(item.name ?? '').trim() || id,
      ...(instagramId
        ? { instagramId, instagramName: String(linked.username ?? '').trim() || instagramId }
        : {}),
    });
  }
  return pages;
}

/** The Page to post to: one that has an Instagram account, else the first. */
export function pickPage(pages: MetaPage[]): MetaPage | null {
  return pages.find((page) => Boolean(page.instagramId)) ?? pages[0] ?? null;
}

/** Builds the stored account from Facebook's answers. */
export function accountsFor(
  token: string,
  expiresIn: number,
  user: { id?: string; name?: string },
  pages: MetaPage[],
): MetaAccount {
  const chosen = pickPage(pages);
  return {
    accessToken: token,
    expiresAt: Date.now() + (expiresIn > 0 ? expiresIn : 3600) * 1000,
    userId: String(user.id ?? '').trim(),
    userName: String(user.name ?? '').trim(),
    pages,
    pageId: chosen?.id ?? '',
    instagramId: chosen?.instagramId ?? '',
  };
}

/** The visitor's sign-in, or null when there is none or it has expired. */
export function readMetaAccount(): MetaAccount | null {
  const raw = readLocal(ACCOUNT_KEY);
  if (!raw) return null;
  let parsed: Record<string, unknown>;
  try {
    parsed = JSON.parse(raw) as Record<string, unknown>;
  } catch {
    return null;
  }
  const accessToken = String(parsed.accessToken ?? '').trim();
  const expiresAt = typeof parsed.expiresAt === 'number' ? parsed.expiresAt : 0;
  if (!accessToken) return null;
  if (expiresAt > 0 && expiresAt < Date.now() + 60_000) return null;
  const pages = Array.isArray(parsed.pages)
    ? parsed.pages.flatMap((row) => {
        const item = asRecord(row);
        const id = String(item.id ?? '').trim();
        if (!id) return [];
        const instagramId = String(item.instagramId ?? '').trim();
        return [
          {
            id,
            name: String(item.name ?? '').trim() || id,
            ...(instagramId
              ? { instagramId, instagramName: String(item.instagramName ?? '').trim() || instagramId }
              : {}),
          },
        ];
      })
    : [];
  return {
    accessToken,
    expiresAt,
    userId: String(parsed.userId ?? '').trim(),
    userName: String(parsed.userName ?? '').trim(),
    pages,
    pageId: String(parsed.pageId ?? '').trim(),
    instagramId: String(parsed.instagramId ?? '').trim(),
  };
}

export function saveMetaAccount(account: MetaAccount): void {
  try {
    window.localStorage.setItem(ACCOUNT_KEY, JSON.stringify(account));
  } catch {
    // Private mode or a full quota: the sign-in just will not survive a reload.
  }
}

export function clearMetaAccount(): void {
  try {
    window.localStorage.removeItem(ACCOUNT_KEY);
  } catch {
    // Storage blocked; nothing to remove.
  }
}

/** Switches the sign-in on in this browser when the build has no app id. */
export function saveMetaAppId(id: string): void {
  const clean = id.trim();
  if (!clean) return;
  try {
    window.localStorage.setItem(APP_KEY, clean);
  } catch {
    return;
  }
  window.location.reload();
}

export function forgetMetaAppId(): void {
  try {
    window.localStorage.removeItem(APP_KEY);
  } catch {
    // Storage blocked; nothing to forget.
  }
}

interface FacebookAuthResponse {
  accessToken?: string;
  expiresIn?: number;
  userID?: string;
}

interface FacebookLoginStatus {
  status?: string;
  authResponse?: FacebookAuthResponse;
}

interface FacebookError {
  message?: string;
}

interface FacebookSdk {
  init: (options: Record<string, unknown>) => void;
  login: (
    callback: (response: FacebookLoginStatus) => void,
    options: { scope: string; return_scopes?: boolean },
  ) => void;
  logout: (callback?: () => void) => void;
  api: (path: string, callback: (response: unknown) => void) => void;
}

declare global {
  interface Window {
    FB?: FacebookSdk;
    fbAsyncInit?: () => void;
  }
}

const SCRIPT_ID = 'tgos-facebook-sdk';
const SCRIPT_SRC = 'https://connect.facebook.net/en_US/sdk.js';

/** Limits that stop the button spinning when Facebook never answers. */
const SDK_TIMEOUT_MS = 20_000;
const LOGIN_TIMEOUT_MS = 90_000;
const API_TIMEOUT_MS = 30_000;

function withTimeout<T>(work: Promise<T>, ms: number, message: string): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(message)), ms);
    work.then(
      (value) => {
        clearTimeout(timer);
        resolve(value);
      },
      (error: unknown) => {
        clearTimeout(timer);
        reject(error);
      },
    );
  });
}

function startSdk(): FacebookSdk | null {
  const fb = window.FB;
  if (!fb) return null;
  fb.init({
    appId: APP_ID,
    version: META_API_VERSION,
    cookie: false,
    xfbml: false,
  });
  return fb;
}

function loadScript(): Promise<FacebookSdk> {
  const ready = startSdk();
  if (ready) return Promise.resolve(ready);

  return new Promise((resolve, reject) => {
    const existing = document.getElementById(SCRIPT_ID) as HTMLScriptElement | null;
    const script = existing ?? document.createElement('script');

    script.addEventListener(
      'load',
      () => {
        const fb = startSdk();
        if (fb) {
          resolve(fb);
        } else {
          reject(new Error('Facebook sign-in loaded but was not available. A script blocker may be on.'));
        }
      },
      { once: true },
    );
    script.addEventListener(
      'error',
      () => reject(new Error('Facebook sign-in could not load. Check the connection or any script blocker.')),
      { once: true },
    );

    if (!existing) {
      script.id = SCRIPT_ID;
      script.src = SCRIPT_SRC;
      script.async = true;
      script.defer = true;
      document.body.appendChild(script);
    }
  });
}

let sdkPromise: Promise<FacebookSdk> | null = null;

/**
 * Loads and starts the SDK once. The card calls this before the visitor clicks,
 * so the sign-in window below stays tied to the click and the browser allows it.
 */
export function preloadMetaSdk(): void {
  if (!metaSignInReady || typeof window === 'undefined') return;
  void loadFacebookSdk().catch(() => undefined);
}

function loadFacebookSdk(): Promise<FacebookSdk> {
  if (typeof window === 'undefined') {
    return Promise.reject(new Error('Facebook sign-in needs a browser.'));
  }
  if (!sdkPromise) {
    sdkPromise = withTimeout(
      loadScript(),
      SDK_TIMEOUT_MS,
      'Facebook sign-in did not load. A script blocker may be on, or the connection is slow. Try again.',
    );
    void sdkPromise.catch(() => {
      // A failed load clears the cache, so the next click tries again.
      sdkPromise = null;
    });
  }
  return sdkPromise;
}

function fbLogin(sdk: FacebookSdk): Promise<FacebookAuthResponse> {
  return withTimeout(
    new Promise<FacebookAuthResponse>((resolve, reject) => {
      sdk.login(
        (response) => {
          const auth = response.authResponse;
          if (!auth?.accessToken) {
            reject(
              new Error(
                response.status === 'not_authorized'
                  ? 'Facebook sign-in did not grant the permissions the clip needs.'
                  : 'Facebook sign-in closed before it finished. Try again and allow the Facebook window.',
              ),
            );
            return;
          }
          resolve(auth);
        },
        { scope: META_SCOPES.join(',') },
      );
    }),
    LOGIN_TIMEOUT_MS,
    'Facebook did not answer. Allow pop-ups for this site in your browser, then try again.',
  );
}

function fbApi(sdk: FacebookSdk, path: string): Promise<unknown> {
  return withTimeout(
    new Promise<unknown>((resolve, reject) => {
      sdk.api(path, (response) => {
        const error = asRecord(response).error as FacebookError | undefined;
        if (error) {
          reject(new Error(error.message || 'Facebook refused that request.'));
          return;
        }
        resolve(response);
      });
    }),
    API_TIMEOUT_MS,
    'Facebook did not answer that request. Try again.',
  );
}

/**
 * Opens Facebook's sign-in window and returns the visitor's own account.
 * Throws a sentence the card can show as it is.
 */
export async function connectMeta(): Promise<MetaAccount> {
  if (!metaSignInReady) {
    throw new Error(
      'This site has no Meta app id yet. The site owner sets VITE_FACEBOOK_APP_ID and redeploys.',
    );
  }

  const sdk = await loadFacebookSdk();
  const auth = await fbLogin(sdk);
  const me = asRecord(await fbApi(sdk, '/me?fields=id,name'));
  const accounts = await fbApi(
    sdk,
    '/me/accounts?fields=id,name,instagram_business_account{id,username}&limit=100',
  );
  const pages = parsePages(accounts);
  if (pages.length === 0) {
    throw new Error(
      'That Facebook login reaches no Page. Sign in with an account that manages the Page you post to, then try again.',
    );
  }

  const account = accountsFor(
    String(auth.accessToken),
    typeof auth.expiresIn === 'number' ? auth.expiresIn : 0,
    { id: String(me.id ?? ''), name: String(me.name ?? '') },
    pages,
  );
  saveMetaAccount(account);
  return account;
}
