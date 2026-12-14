import { afterEach, describe, expect, it } from 'vitest';
import {
  DEFAULT_BRAND_LINK,
  MAX_BRAND_LINK,
  cleanBrandLink,
  logoTypeOk,
  readBrandLink,
  saveBrandLink,
} from './brand-settings';

afterEach(() => {
  window.localStorage.clear();
});

describe('cleanBrandLink', () => {
  it('keeps the owner’s own address as one line', () => {
    expect(cleanBrandLink('  mybrand.tv  ')).toBe('mybrand.tv');
    expect(cleanBrandLink('my\nbrand.tv')).toBe('my brand.tv');
  });

  it('drops the characters the caption engine reads as commands', () => {
    expect(cleanBrandLink('a{b}c\\d')).toBe('abcd');
    expect(cleanBrandLink('{\\move(1,2)}x')).toBe('move(1,2)x');
  });

  it('stops at the length the banner can show', () => {
    expect(cleanBrandLink('a'.repeat(60))).toHaveLength(MAX_BRAND_LINK);
  });

  it('returns nothing for an empty box', () => {
    expect(cleanBrandLink('   ')).toBe('');
    expect(cleanBrandLink('{}\\')).toBe('');
  });
});

describe('readBrandLink and saveBrandLink', () => {
  it('uses the site address until the owner saves one', () => {
    expect(readBrandLink()).toBe(DEFAULT_BRAND_LINK);
  });

  it('saves a clean address and reads it back', () => {
    expect(saveBrandLink('  my{brand}.tv ')).toBe('mybrand.tv');
    expect(readBrandLink()).toBe('mybrand.tv');
  });

  it('falls back to the site address when the saved line is empty', () => {
    window.localStorage.setItem('tgos.autoclip.brand-link.v1', JSON.stringify('   '));
    expect(readBrandLink()).toBe(DEFAULT_BRAND_LINK);
  });

  it('survives a damaged value instead of throwing', () => {
    window.localStorage.setItem('tgos.autoclip.brand-link.v1', 'not json');
    expect(readBrandLink()).toBe(DEFAULT_BRAND_LINK);
  });
});

describe('logoTypeOk', () => {
  it('accepts the picture types the banner can draw', () => {
    expect(logoTypeOk(new Blob(['x'], { type: 'image/png' }))).toBe(true);
    expect(logoTypeOk(new Blob(['x'], { type: 'image/jpeg' }))).toBe(true);
    expect(logoTypeOk(new Blob(['x'], { type: 'image/webp' }))).toBe(true);
  });

  it('refuses anything else', () => {
    expect(logoTypeOk(new Blob(['x'], { type: 'image/gif' }))).toBe(false);
    expect(logoTypeOk(new Blob(['x'], { type: 'video/mp4' }))).toBe(false);
  });
});
