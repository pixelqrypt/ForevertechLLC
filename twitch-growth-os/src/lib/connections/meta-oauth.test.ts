import { afterEach, describe, expect, it } from 'vitest';
import {
  accountsFor,
  clearMetaAccount,
  META_API_VERSION,
  META_SCOPES,
  parsePages,
  pickPage,
  readMetaAccount,
  saveMetaAccount,
} from './meta-oauth';

afterEach(() => {
  clearMetaAccount();
  window.localStorage.clear();
});

describe('meta scopes', () => {
  it('asks for the Page and Reels permissions, and nothing more', () => {
    expect(META_SCOPES).toEqual([
      'pages_show_list',
      'pages_manage_posts',
      'instagram_basic',
      'instagram_content_publish',
    ]);
    expect(META_API_VERSION).toMatch(/^v\d+\.\d+$/);
  });
});

describe('parsePages', () => {
  it('reads Pages and the Instagram account linked to each', () => {
    const pages = parsePages({
      data: [
        {
          id: '111',
          name: 'Forevertech',
          instagram_business_account: { id: 'ig-1', username: 'forevertech' },
        },
        { id: '222', name: 'Second Page' },
      ],
    });

    expect(pages).toEqual([
      { id: '111', name: 'Forevertech', instagramId: 'ig-1', instagramName: 'forevertech' },
      { id: '222', name: 'Second Page' },
    ]);
  });

  it('skips a row with no id and copes with an odd answer', () => {
    expect(parsePages({ data: [{ name: 'No id' }, { id: '333' }] })).toEqual([
      { id: '333', name: '333' },
    ]);
    expect(parsePages(null)).toEqual([]);
    expect(parsePages({ data: 'nope' })).toEqual([]);
  });
});

describe('pickPage', () => {
  it('prefers a Page that has an Instagram account', () => {
    const chosen = pickPage([
      { id: '222', name: 'Second Page' },
      { id: '111', name: 'Forevertech', instagramId: 'ig-1' },
    ]);
    expect(chosen?.id).toBe('111');
  });

  it('falls back to the first Page, then to nothing', () => {
    expect(pickPage([{ id: '222', name: 'Second Page' }])?.id).toBe('222');
    expect(pickPage([])).toBeNull();
  });
});

describe('accountsFor', () => {
  it('keeps the login, the Page and the Instagram account', () => {
    const account = accountsFor('token-1', 3600, { id: '555', name: 'Ann' }, [
      { id: '111', name: 'Forevertech', instagramId: 'ig-1' },
    ]);

    expect(account.accessToken).toBe('token-1');
    expect(account.userName).toBe('Ann');
    expect(account.pageId).toBe('111');
    expect(account.instagramId).toBe('ig-1');
    expect(account.expiresAt).toBeGreaterThan(Date.now());
  });

  it('leaves the Instagram id empty when no Page has one', () => {
    const account = accountsFor('token-1', 0, {}, [{ id: '222', name: 'Second Page' }]);
    expect(account.instagramId).toBe('');
    expect(account.pageId).toBe('222');
  });
});

describe('stored account', () => {
  it('reads back what was saved', () => {
    const account = accountsFor('token-1', 3600, { id: '555', name: 'Ann' }, [
      { id: '111', name: 'Forevertech', instagramId: 'ig-1' },
    ]);
    saveMetaAccount(account);
    expect(readMetaAccount()).toMatchObject({
      accessToken: 'token-1',
      pageId: '111',
      instagramId: 'ig-1',
    });
  });

  it('treats an expired sign-in as none', () => {
    saveMetaAccount({
      accessToken: 'token-1',
      expiresAt: Date.now() - 1000,
      userId: '555',
      userName: 'Ann',
      pages: [],
      pageId: '',
      instagramId: '',
    });
    expect(readMetaAccount()).toBeNull();
  });

  it('ignores junk', () => {
    window.localStorage.setItem('tgos.meta-account.v1', 'not json');
    expect(readMetaAccount()).toBeNull();
  });
});
