import { afterEach, describe, expect, it } from 'vitest';
import {
  consumeTwitchPopupLanding,
  readTwitchRedirect,
  TWITCH_POPUP_RESULT_KEY,
} from './twitch-oauth';

afterEach(() => {
  window.localStorage.clear();
  window.name = '';
  window.history.replaceState(null, '', '/');
});

describe('the answer from Twitch', () => {
  it('reads the token, state and scopes from the hash', () => {
    expect(
      readTwitchRedirect(
        'https://www.pixelclip.tech/#access_token=tok-1&scope=clips:edit+chat:read&state=state-1&token_type=bearer',
      ),
    ).toEqual({ accessToken: 'tok-1', state: 'state-1', error: null });
  });

  it('reads a refusal', () => {
    expect(
      readTwitchRedirect(
        'https://www.pixelclip.tech/#error=access_denied&error_description=The+user+denied&state=s1',
      ),
    ).toEqual({ accessToken: null, state: 's1', error: 'access_denied: The user denied' });
  });
});

describe('the Twitch sign-in window landing back on the site', () => {
  it('leaves the answer for the page that opened it and keeps the app off', () => {
    window.name = 'tgos-twitch-signin';
    window.history.replaceState(
      null,
      '',
      '/#access_token=tok-1&scope=clips:edit+chat:read&state=state-1&token_type=bearer',
    );

    expect(consumeTwitchPopupLanding()).toBe(true);
    expect(JSON.parse(window.localStorage.getItem(TWITCH_POPUP_RESULT_KEY) || 'null')).toEqual({
      state: 'state-1',
      accessToken: 'tok-1',
      error: null,
    });
    expect(window.location.hash).toBe('');
  });

  it('starts the app normally when this page is not the sign-in window', () => {
    expect(consumeTwitchPopupLanding()).toBe(false);
    expect(window.localStorage.getItem(TWITCH_POPUP_RESULT_KEY)).toBeNull();
  });
});
