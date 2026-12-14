/**
 * The clip owner's own brand: the address that bounces on the clip and the
 * logo in its corner.
 *
 * Both belong to the person cutting the clip, not to this site, so both are
 * settings. The address is one short line kept in localStorage; the logo is a
 * picture, which is far too big for a key/value store, so it lives in the same
 * IndexedDB database as the local video files. Nothing is uploaded.
 */
import { deleteVideoFile, getVideoFile, putVideoFile } from '@/lib/sources/db';

/** Where the link line is saved. */
export const BRAND_LINK_KEY = 'tgos.autoclip.brand-link.v1';
/** The one IndexedDB record that holds the owner's logo. */
export const BRAND_LOGO_ID = 'brand-logo';
/** The site's own address, until the owner writes theirs. */
export const DEFAULT_BRAND_LINK = 'pixelclip.tech';
/** A banner longer than this cannot be read while it glides. */
export const MAX_BRAND_LINK = 32;
/** A logo bigger than this is shrunk before it is stored. */
export const MAX_LOGO_BYTES = 4 * 1024 * 1024;

/**
 * One clean line for the banner: no line breaks, no braces or backslashes
 * (they mean something to the caption engine), and no more than 32 characters.
 */
export function cleanBrandLink(raw: string): string {
  return raw
    .replace(/\s+/g, ' ')
    .replace(/[\\{}]/g, '')
    .trim()
    .slice(0, MAX_BRAND_LINK)
    .trim();
}

/** The saved address, or the site's own when nothing was saved. */
export function readBrandLink(): string {
  try {
    const raw = window.localStorage.getItem(BRAND_LINK_KEY);
    if (!raw) return DEFAULT_BRAND_LINK;
    const parsed = JSON.parse(raw) as unknown;
    if (typeof parsed !== 'string') return DEFAULT_BRAND_LINK;
    return cleanBrandLink(parsed) || DEFAULT_BRAND_LINK;
  } catch {
    return DEFAULT_BRAND_LINK;
  }
}

/** Saves the address and returns what will actually be drawn. */
export function saveBrandLink(value: string): string {
  const clean = cleanBrandLink(value) || DEFAULT_BRAND_LINK;
  try {
    window.localStorage.setItem(BRAND_LINK_KEY, JSON.stringify(clean));
  } catch {
    // Private mode: the address lasts for this page only.
  }
  return clean;
}

/** True for the picture types the banner can draw. */
export function logoTypeOk(file: Blob): boolean {
  return file.type === 'image/png' || file.type === 'image/jpeg' || file.type === 'image/webp';
}

/** Stores the owner's logo; false when the browser refused the file. */
export async function saveBrandLogo(file: Blob): Promise<boolean> {
  if (!logoTypeOk(file)) return false;
  if (file.size > MAX_LOGO_BYTES) return false;
  try {
    await putVideoFile(BRAND_LOGO_ID, file);
    logoRead = Promise.resolve(file);
    return true;
  } catch {
    return false;
  }
}

/**
 * One read per page: a logo does not change while a clip is cutting.
 *
 * The promise itself is kept, not a "already read" flag: React mounts an effect
 * twice in development, and a flag makes the second call answer "no logo"
 * before the first read has finished.
 */
let logoRead: Promise<Blob | null> | null = null;

export async function readBrandLogo(): Promise<Blob | null> {
  if (!logoRead) {
    logoRead = getVideoFile(BRAND_LOGO_ID).catch(() => null);
  }
  return logoRead;
}

export async function clearBrandLogo(): Promise<void> {
  logoRead = Promise.resolve(null);
  await deleteVideoFile(BRAND_LOGO_ID).catch(() => undefined);
}

/** Everything a render needs for the banner. */
export interface BrandPrefs {
  text: string;
  logo: Blob | null;
}

export async function readBrandPrefs(): Promise<BrandPrefs> {
  return { text: readBrandLink(), logo: await readBrandLogo() };
}
