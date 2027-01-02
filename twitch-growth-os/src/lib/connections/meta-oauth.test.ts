import { afterEach, describe, expect, it } from 'vitest';
import {
  accountsFor,
  clearMetaAccount,
  instagramIdForPost,
  isMetaAppId,
  META_API_VERSION,
  META_SCOPES,
  META_STATE_KEY,
  metaAppIdSource,
  metaSignInUrl,
  parsePages,
  pickPage,
  readMetaAccount,
  readMetaRedirect,
  resetMetaConnection,
  savedInstagramId,
  savedMetaAppId,
  saveInstagramId,
  saveMetaAccount,
} from './meta-oauth';

afterEach(() => {
  clearMetaAccount();
  window.localStorage.clear();
  window.sessionStorage.clear();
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

describe('meta app id', () => {
  it('accepts a long number and rejects a typing mistake', () => {
    expect(isMetaAppId('1234567890123456')).toBe(true);
    expect(isMetaAppId(' 123456789 ')).toBe(true);
    expect(isMetaAppId('my-app-id')).toBe(false);
    expect(isMetaAppId('abc123456789')).toBe(false);
    expect(isMetaAppId('')).toBe(false);
  });
});

describe('the app id saved in this browser', () => {
  it('reads it back and says where it comes from', () => {
    expect(savedMetaAppId()).toBe('');
    expect(metaAppIdSource()).toBe('none');
    window.localStorage.setItem('tgos.facebook-app-id.v1', '1234567890123456');
    expect(savedMetaAppId()).toBe('1234567890123456');
    expect(metaAppIdSource()).toBe('browser');
  });

  it('signs out by clearing the login and the saved id', () => {
    saveMetaAccount(
      accountsFor('token-1', 3600, { id: '555', name: 'Ann' }, [{ id: '111', name: 'Page' }]),
    );
    window.localStorage.setItem('tgos.facebook-app-id.v1', '1234567890123456');

    resetMetaConnection(false);

    expect(readMetaAccount()).toBeNull();
    expect(savedMetaAppId()).toBe('');
    expect(metaAppIdSource()).toBe('none');
  });
});

describe('the page that asks Facebook', () => {
  it('is a full-page redirect that asks for the Page and Reels permissions', () => {
    const url = new URL(metaSignInUrl('1234567890123456', 'https://www.pixelclip.tech/'));

    expect(`${url.origin}${url.pathname}`).toBe('https://www.facebook.com/v21.0/dialog/oauth');
    expect(url.searchParams.get('client_id')).toBe('1234567890123456');
    expect(url.searchParams.get('redirect_uri')).toBe('https://www.pixelclip.tech/');
    // The token comes back in the address, so the browser needs no pop-up.
    expect(url.searchParams.get('response_type')).toBe('token');
    expect(url.searchParams.get('scope')).toBe(META_SCOPES.join(','));
    expect(url.searchParams.get('state')).toBeTruthy();
    expect(window.sessionStorage.getItem(META_STATE_KEY)).toBe(url.searchParams.get('state'));
  });
});

describe('the answer from Facebook', () => {
  it('is none when the address holds no sign-in', () => {
    expect(readMetaRedirect('')).toEqual({ kind: 'none' });
    expect(readMetaRedirect('#tab=clips')).toEqual({ kind: 'none' });
  });

  it('ignores a Twitch sign-in answer in the address', () => {
    window.sessionStorage.setItem(META_STATE_KEY, 'state-1');
    expect(readMetaRedirect('#access_token=tok-1&state=state-1&token_type=bearer')).toEqual({
      kind: 'none',
    });
    expect(window.sessionStorage.getItem(META_STATE_KEY)).toBe('state-1');
  });

  it('reads the token and how long it lasts', () => {
    window.sessionStorage.setItem(META_STATE_KEY, 'state-1');
    expect(readMetaRedirect('#access_token=tok-1&expires_in=5183999&state=state-1')).toEqual({
      kind: 'token',
      token: 'tok-1',
      expiresIn: 5183999,
    });
  });

  it('accepts a token when this browser kept no state', () => {
    expect(readMetaRedirect('#access_token=tok-1')).toEqual({
      kind: 'token',
      token: 'tok-1',
      expiresIn: 0,
    });
  });

  it('refuses an answer that belongs to another request', () => {
    window.sessionStorage.setItem(META_STATE_KEY, 'state-1');
    const result = readMetaRedirect('#access_token=tok-1&state=state-2');
    expect(result.kind).toBe('error');
    if (result.kind === 'error') expect(result.message).toContain('did not match');
  });

  it('says plainly that the person said no', () => {
    const result = readMetaRedirect('#error=access_denied&error_reason=user_denied&error_code=200');
    expect(result.kind).toBe('error');
    if (result.kind === 'error') {
      expect(result.message).toContain('said No');
      expect(result.message).toContain('Connect Facebook & Instagram');
    }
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

describe('the typed Instagram account id', () => {
  const pageWithoutInstagram = () =>
    accountsFor('tok', 3600, { id: '9', name: 'Me' }, parsePages({
      data: [{ id: '111', name: 'Forevertech' }],
    }));

  it('is empty until the owner types one', () => {
    expect(savedInstagramId()).toBe('');
  });

  it('keeps only the digits of what was typed', () => {
    expect(saveInstagramId(' 17841447439636064 ')).toBe('17841447439636064');
    expect(savedInstagramId()).toBe('17841447439636064');
    expect(saveInstagramId('1784-1447 9636')).toBe('178414479636');
  });

  it('is forgotten when the box is emptied', () => {
    saveInstagramId('17841447439636064');
    saveInstagramId('   ');
    expect(savedInstagramId()).toBe('');
  });

  it('is used when Facebook reports no account for the Page', () => {
    saveMetaAccount(pageWithoutInstagram());
    expect(instagramIdForPost()).toBe('');
    saveInstagramId('17841447439636064');
    expect(instagramIdForPost()).toBe('17841447439636064');
  });

  it('stands in front of the id Facebook reported', () => {
    saveMetaAccount(
      accountsFor('tok', 3600, { id: '9', name: 'Me' }, parsePages({
        data: [{ id: '111', name: 'Forevertech', instagram_business_account: { id: 'ig-1' } }],
      })),
    );
    expect(instagramIdForPost()).toBe('ig-1');
    saveInstagramId('17841447439636064');
    expect(instagramIdForPost()).toBe('17841447439636064');
  });

  it('has nothing to give without a login and without a typed id', () => {
    expect(instagramIdForPost()).toBe('');
  });
});
