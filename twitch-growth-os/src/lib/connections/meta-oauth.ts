/**
 * "Connect Facebook & Instagram" for every visitor, with no server secret.
 *
 * Facebook's own dialog signs the visitor in and hands back that visitor's
 * token. The token posts only for Pages the visitor can already act on, so the
 * site cannot post on anyone else's behalf. The site needs one public value —
 * the Meta app id — and no secret.
 *
 * The sign-in is a full-page redirect, never a pop-up. Browsers such as Opera
 * and Firefox block a window that a script opens, and then the visitor sees
 * nothing at all. A redirect cannot be blocked: Facebook replaces this page,
 * and the browser returns to it when the person allows the app.
 */

const BUILD_APP_ID = (import.meta.env.VITE_FACEBOOK_APP_ID ?? '').trim();

/** Where the owner's app id is kept when the build has none. */
const APP_KEY = 'tgos.facebook-app-id.v1';
/** The visitor's own sign-in, kept in this browser only. */
const ACCOUNT_KEY = 'tgos.meta-account.v1';
/** Guards the redirect: the answer must match the request this page sent. */
export const META_STATE_KEY = 'tgos.meta-state.v1';

function readLocal(key: string): string {
  if (typeof window === 'undefined') return '';
  try {
    return (window.localStorage.getItem(key) ?? '').trim();
  } catch {
    return '';
  }
}

/**
 * A number typed in this browser wins over the build's, so a wrong build id can
 * be replaced without a new deploy.
 */
const SAVED_APP_ID = readLocal(APP_KEY);
const APP_ID = SAVED_APP_ID || BUILD_APP_ID;

/** The site's public Meta app id, or '' when it has not been set. */
export const metaAppId = APP_ID;

/** True when the sign-in button can work. */
export const metaSignInReady = APP_ID.length > 0;

/** A Meta app id is a long number. Anything else is a typing mistake. */
export function isMetaAppId(value: string): boolean {
  return /^\d{6,25}$/.test(value.trim());
}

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

/** Fired when the stored Facebook sign-in is saved or forgotten. */
export const META_CHANGED_EVENT = 'tgos:meta-account-changed';

/** Tells an open card that the stored sign-in changed. */
function announceMetaChange(): void {
  if (typeof window === 'undefined' || typeof window.dispatchEvent !== 'function') return;
  try {
    window.dispatchEvent(new CustomEvent(META_CHANGED_EVENT));
  } catch {
    // An old browser: the card reads the account again on its next render.
  }
}

export function saveMetaAccount(account: MetaAccount): void {
  try {
    window.localStorage.setItem(ACCOUNT_KEY, JSON.stringify(account));
  } catch {
    // Private mode or a full quota: the sign-in just will not survive a reload.
  }
  announceMetaChange();
}

/**
 * The Instagram account a clip is posted to, typed by the owner.
 *
 * Facebook usually reports the Instagram account linked to the Page, but not
 * every Page lists one in `/me/accounts` — a Page with no `instagram_basic`
 * answer looks like that. The owner can type the number once, and it is used
 * even when the login says nothing.
 */
export const INSTAGRAM_ID_KEY = 'tgos.meta.instagram-id.v1';

/** The saved account id, or '' when none was typed. Digits only. */
export function savedInstagramId(): string {
  try {
    return String(window.localStorage.getItem(INSTAGRAM_ID_KEY) ?? '')
      .replace(/\D/g, '')
      .trim();
  } catch {
    return '';
  }
}

/** Saves the typed id; an empty box forgets it. Returns what was kept. */
export function saveInstagramId(value: string): string {
  const clean = value.replace(/\D/g, '');
  try {
    if (clean) window.localStorage.setItem(INSTAGRAM_ID_KEY, clean);
    else window.localStorage.removeItem(INSTAGRAM_ID_KEY);
  } catch {
    // Private mode: the id lasts for this page only.
  }
  return clean;
}

/** The Instagram account a post goes to: the typed one wins over the login's. */
export function instagramIdForPost(): string {
  return savedInstagramId() || readMetaAccount()?.instagramId || '';
}

export function clearMetaAccount(): void {
  try {
    window.localStorage.removeItem(ACCOUNT_KEY);
  } catch {
    // Storage blocked; nothing to remove.
  }
  announceMetaChange();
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

/** The app id saved in this browser, or '' when there is none. */
export function savedMetaAppId(): string {
  return readLocal(APP_KEY);
}

/**
 * Where the app id comes from. One this browser saved can be replaced here; one
 * that comes from the site's build must be changed in Vercel.
 */
export function metaAppIdSource(): 'build' | 'browser' | 'none' {
  if (readLocal(APP_KEY)) return 'browser';
  return BUILD_APP_ID ? 'build' : 'none';
}

/**
 * Signs out of Facebook and forgets the app id saved in this browser, so a
 * wrong id can be typed again. The page reloads because the sign-in reads the
 * id once, at start; without the reload the old id would stay in use.
 */
export function resetMetaConnection(reload = true): void {
  clearMetaAccount();
  forgetMetaAppId();
  try {
    window.sessionStorage.removeItem(META_STATE_KEY);
  } catch {
    // Storage blocked; the next sign-in still starts clean.
  }
  if (reload && typeof window !== 'undefined') window.location.reload();
}

/** The page Facebook sends the visitor back to: this exact page, no hash. */
function redirectUri(): string {
  const { origin, pathname } = window.location;
  return `${origin}${pathname}`;
}

function newState(): string {
  try {
    const made = window.crypto?.randomUUID?.();
    if (made) return made.replace(/-/g, '');
  } catch {
    // Older browser: the time is enough for a one-page check.
  }
  return `${Date.now().toString(36)}${Math.random().toString(36).slice(2)}`;
}

/**
 * The page that asks Facebook for the sign-in. The whole page goes there, so
 * no browser can call it a blocked pop-up.
 */
export function metaSignInUrl(appId = APP_ID, redirect = redirectUri()): string {
  const state = newState();
  try {
    window.sessionStorage.setItem(META_STATE_KEY, state);
  } catch {
    // Storage blocked: the answer is still checked against Facebook itself.
  }
  const url = new URL(`https://www.facebook.com/${META_API_VERSION}/dialog/oauth`);
  url.searchParams.set('client_id', appId.trim());
  url.searchParams.set('redirect_uri', redirect);
  url.searchParams.set('response_type', 'token');
  url.searchParams.set('display', 'page');
  url.searchParams.set('scope', META_SCOPES.join(','));
  url.searchParams.set('auth_type', 'rerequest');
  url.searchParams.set('return_scopes', 'true');
  url.searchParams.set('state', state);
  return url.toString();
}

export type MetaRedirect =
  | { kind: 'none' }
  | { kind: 'token'; token: string; expiresIn: number }
  | { kind: 'error'; message: string };

/**
 * Reads what Facebook put in this page's address after the visitor came back.
 * Facebook sends the token in the part after `#`, which a server never sees.
 */
export function readMetaRedirect(hash = typeof window === 'undefined' ? '' : window.location.hash): MetaRedirect {
  const raw = String(hash).replace(/^#/, '');
  if (!raw) return { kind: 'none' };
  const params = new URLSearchParams(raw);
  // Twitch's sign-in window comes back with token_type=bearer. That is not a
  // Facebook login, so leave it for the Twitch code.
  if (params.has('token_type')) return { kind: 'none' };
  const error = params.get('error_description') || params.get('error_reason') || params.get('error');
  const token = (params.get('access_token') ?? '').trim();

  if (!token && !error) return { kind: 'none' };

  let saved = '';
  try {
    saved = (window.sessionStorage.getItem(META_STATE_KEY) ?? '').trim();
  } catch {
    saved = '';
  }
  try {
    window.sessionStorage.removeItem(META_STATE_KEY);
  } catch {
    // Nothing saved; nothing to remove.
  }
  const state = (params.get('state') ?? '').trim();
  if (saved && state !== saved) {
    return {
      kind: 'error',
      message:
        'The Facebook answer did not match this page, so it was not used. Press Connect Facebook & Instagram again.',
    };
  }

  if (!token) {
    const cancelled = String(error).toLowerCase().includes('denied') || params.get('error') === 'access_denied';
    return {
      kind: 'error',
      message: cancelled
        ? 'You closed the Facebook page or said No. Press Connect Facebook & Instagram again, and press Continue on the Facebook page to allow the Pages and Instagram it lists.'
        : `Facebook did not finish the sign-in: ${error ?? 'no reason given'}. Press Connect Facebook & Instagram again.`,
    };
  }

  const expiresIn = Number(params.get('expires_in') ?? 0);
  return { kind: 'token', token, expiresIn: Number.isFinite(expiresIn) ? expiresIn : 0 };
}

/** Removes the token from the address bar, so it is not kept in history. */
export function clearMetaHash(): void {
  if (typeof window === 'undefined') return;
  try {
    window.history.replaceState(null, '', `${window.location.pathname}${window.location.search}`);
  } catch {
    // An old browser keeps the address; the sign-in itself still works.
  }
}

/** This site's own route: it reads the Pages a Facebook login can post to. */
const ACCOUNTS_ENDPOINT = '/api/social?accounts=1';

/** Limits that stop the card spinning when a request never answers. */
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

/**
 * Takes the token Facebook handed back and stores the visitor's own account:
 * their name, their Pages, and the Instagram account on the chosen Page.
 * Throws a sentence the card can show as it is.
 */
export async function completeMetaSignIn(token: string, expiresIn = 0): Promise<MetaAccount> {
  const clean = token.trim();
  if (!clean) throw new Error('Facebook did not send a sign-in, so nothing was connected.');

  const response = await withTimeout(
    fetch(ACCOUNTS_ENDPOINT, {
      headers: { Authorization: `Bearer ${clean}`, Accept: 'application/json' },
    }),
    API_TIMEOUT_MS,
    'Facebook did not answer. Check your connection, then press Connect Facebook & Instagram again.',
  );

  const text = await response.text().catch(() => '');
  let payload: Record<string, unknown> = {};
  try {
    payload = text ? (JSON.parse(text) as Record<string, unknown>) : {};
  } catch {
    payload = {};
  }

  if (!response.ok || payload.ok !== true) {
    const answer = String(payload.message ?? '').trim();
    throw new Error(
      answer ||
        `The sign-in could not be read (${response.status}). Press Connect Facebook & Instagram again.`,
    );
  }

  const pages = parsePages({ data: payload.pages });
  if (pages.length === 0) {
    throw new Error(
      'That Facebook login reaches no Page. Sign in with the account that runs the Page you post to, and press Continue on the Facebook page to allow the Page.',
    );
  }

  const account = accountsFor(clean, expiresIn, asRecord(payload.user), pages);
  saveMetaAccount(account);
  return account;
}
