import { afterEach, describe, expect, it } from 'vitest';
import {
  KICK_CLIENT_ID_KEY,
  KICK_CREDENTIALS_KEY,
  kickAuthorizeUrl,
  kickRedirectUri,
  readKickRedirect,
  resetKickConnection,
} from './kick-oauth';

afterEach(() => {
  window.localStorage.clear();
});

describe('Kick authorize URL', () => {
  it('asks for the code flow with PKCE and the exact redirect URL', () => {
    const url = new URL(
      kickAuthorizeUrl('state-1', 'challenge-1', 'kick-client-id', 'https://www.pixelclip.tech/'),
    );

    expect(`${url.origin}${url.pathname}`).toBe('https://id.kick.com/oauth/authorize');
    expect(url.searchParams.get('client_id')).toBe('kick-client-id');
    expect(url.searchParams.get('response_type')).toBe('code');
    expect(url.searchParams.get('redirect_uri')).toBe('https://www.pixelclip.tech/');
    expect(url.searchParams.get('scope')).toBe('user:read channel:read');
    expect(url.searchParams.get('state')).toBe('state-1');
    expect(url.searchParams.get('code_challenge')).toBe('challenge-1');
    expect(url.searchParams.get('code_challenge_method')).toBe('S256');
  });

  it('uses the site root as the redirect URL', () => {
    expect(kickRedirectUri()).toBe(`${window.location.origin}/`);
  });
});

describe('the answer from Kick', () => {
  it('is none when the address holds no sign-in answer', () => {
    expect(readKickRedirect('https://www.pixelclip.tech/')).toBeNull();
    expect(readKickRedirect('https://www.pixelclip.tech/?tab=studio')).toBeNull();
    expect(readKickRedirect('not a url')).toBeNull();
  });

  it('reads the code and state', () => {
    expect(readKickRedirect('https://www.pixelclip.tech/?code=abc&state=s1')).toEqual({
      code: 'abc',
      state: 's1',
      error: null,
    });
  });

  it('reads a refusal with its reason', () => {
    expect(
      readKickRedirect('https://www.pixelclip.tech/?error=access_denied&error_description=Nope'),
    ).toEqual({
      code: null,
      state: null,
      error: 'access_denied: Nope',
    });
  });
});

describe('Kick reset', () => {
  it('forgets the saved login and the saved Client ID in this browser', async () => {
    window.localStorage.setItem(KICK_CREDENTIALS_KEY, JSON.stringify({ accessToken: '' }));
    window.localStorage.setItem(KICK_CLIENT_ID_KEY, 'kick-client-id');

    await resetKickConnection(null, false);

    expect(window.localStorage.getItem(KICK_CREDENTIALS_KEY)).toBeNull();
    expect(window.localStorage.getItem(KICK_CLIENT_ID_KEY)).toBeNull();
  });
});
