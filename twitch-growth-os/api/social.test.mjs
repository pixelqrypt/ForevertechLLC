import { afterEach, describe, expect, it, vi } from 'vitest';
import handler, { captionOf, facebookHint, missingFor, scopeReport } from './social.js';

/** A small stand-in for the Vercel response object. */
function fakeResponse() {
  return {
    statusCode: 0,
    headers: {},
    body: '',
    setHeader(name, value) {
      this.headers[String(name).toLowerCase()] = value;
    },
    end(body) {
      this.body = body || '';
    },
    json() {
      return JSON.parse(this.body || '{}');
    },
  };
}

function request({ method = 'GET', body, headers = {}, query } = {}) {
  return { method, body, headers, query };
}

async function call(req) {
  const response = fakeResponse();
  await handler(req, response);
  return response;
}

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe('relay status', () => {
  it('names what is missing and never prints a value', async () => {
    vi.stubEnv('SOCIAL_RELAY_TOKEN', '');
    const response = await call(request());
    const payload = response.json();

    expect(response.statusCode).toBe(200);
    expect(payload.switchedOn).toBe(false);
    expect(payload.platforms.facebook.missing).toEqual(['FACEBOOK_PAGE_ID', 'FACEBOOK_PAGE_TOKEN']);
    expect(payload.platforms.instagram.ready).toBe(false);
    expect(payload.platforms.tiktok.wired).toBe(false);
    expect(response.body).not.toMatch(/access_token/i);
  });

  it('reports Facebook ready once both names are set', async () => {
    vi.stubEnv('SOCIAL_RELAY_TOKEN', 'tok');
    vi.stubEnv('FACEBOOK_PAGE_ID', '123');
    vi.stubEnv('FACEBOOK_PAGE_TOKEN', 'secret-value');
    const response = await call(request());

    expect(response.json().platforms.facebook).toMatchObject({ ready: true, missing: [] });
    expect(response.body).not.toContain('secret-value');
  });
});

describe('relay posting', () => {
  it('refuses to run without SOCIAL_RELAY_TOKEN', async () => {
    vi.stubEnv('SOCIAL_RELAY_TOKEN', '');
    const response = await call(
      request({ method: 'POST', body: { platforms: ['facebook'], fileUrl: 'https://x/y.mp4' } }),
    );

    expect(response.statusCode).toBe(503);
    expect(response.json().message).toMatch(/SOCIAL_RELAY_TOKEN/);
  });

  it('refuses a wrong token', async () => {
    vi.stubEnv('SOCIAL_RELAY_TOKEN', 'tok');
    const response = await call(
      request({
        method: 'POST',
        headers: { authorization: 'Bearer nope' },
        body: { platforms: ['facebook'], fileUrl: 'https://x/y.mp4' },
      }),
    );

    expect(response.statusCode).toBe(401);
  });

  it('refuses a file URL that is not https', async () => {
    vi.stubEnv('SOCIAL_RELAY_TOKEN', 'tok');
    const response = await call(
      request({
        method: 'POST',
        headers: { authorization: 'Bearer tok' },
        body: { platforms: ['facebook'], fileUrl: 'http://x/y.mp4' },
      }),
    );

    expect(response.statusCode).toBe(400);
    expect(response.json().message).toMatch(/fileUrl/);
  });

  it('posts to the Page and returns its link', async () => {
    vi.stubEnv('SOCIAL_RELAY_TOKEN', 'tok');
    vi.stubEnv('FACEBOOK_PAGE_ID', '123');
    vi.stubEnv('FACEBOOK_PAGE_TOKEN', 'page-token');

    const calls = [];
    vi.stubGlobal('fetch', async (url, init) => {
      calls.push({ url: String(url), init });
      // The token answers as the Page, so no /me/accounts trade is needed.
      if (String(url).includes('/videos')) return new Response(JSON.stringify({ id: '987' }), { status: 200 });
      return new Response(JSON.stringify({ id: '123', name: 'My Page' }), { status: 200 });
    });

    const response = await call(
      request({
        method: 'POST',
        headers: { 'x-relay-token': 'tok' },
        body: {
          platforms: ['facebook'],
          fileUrl: 'https://example.com/clip.mp4',
          metadata: { title: 'Clip', description: 'A cut', tags: ['live clip'] },
        },
      }),
    );

    const payload = response.json();
    expect(response.statusCode).toBe(200);
    expect(payload.results[0]).toMatchObject({ platform: 'facebook', ok: true, id: '987' });
    expect(payload.results[0].url).toContain('987');
    const post = calls.find((entry) => entry.url.includes('/videos'));
    expect(post.url).toContain('/123/videos');
    expect(String(post.init.body)).toContain('file_url=https%3A%2F%2Fexample.com%2Fclip.mp4');
  });

  it('says exactly which value a platform still needs', async () => {
    vi.stubEnv('SOCIAL_RELAY_TOKEN', 'tok');
    const response = await call(
      request({
        method: 'POST',
        headers: { authorization: 'Bearer tok' },
        body: { platforms: ['instagram'], fileUrl: 'https://example.com/clip.mp4' },
      }),
    );

    const row = response.json().results[0];
    expect(row.ok).toBe(false);
    expect(row.message).toContain('INSTAGRAM_BUSINESS_ID');
  });

  it('starts Facebook and Instagram together for one clip', async () => {
    vi.stubEnv('SOCIAL_RELAY_TOKEN', 'tok');
    vi.stubEnv('FACEBOOK_PAGE_ID', '123');
    vi.stubEnv('FACEBOOK_PAGE_TOKEN', 'page-token');
    vi.stubEnv('INSTAGRAM_BUSINESS_ID', 'igbiz');
    const events = [];
    vi.stubGlobal('fetch', async (url) => {
      const href = String(url);
      if (href.includes('/videos')) {
        events.push('facebook-start');
        await new Promise((resolve) => setTimeout(resolve, 80));
        events.push('facebook-end');
        return new Response(JSON.stringify({ id: 'fb-par' }), { status: 200 });
      }
      if (href.includes('/igbiz/media')) {
        events.push('instagram-start');
        return new Response(JSON.stringify({ id: 'c-par' }), { status: 200 });
      }
      if (href.includes('/c-par')) {
        return new Response(JSON.stringify({ status_code: 'FINISHED' }), { status: 200 });
      }
      if (href.includes('/media_publish')) {
        return new Response(JSON.stringify({ id: 'igp' }), { status: 200 });
      }
      if (href.includes('fields=permalink')) {
        return new Response(JSON.stringify({ permalink: 'https://www.instagram.com/p/par/' }), {
          status: 200,
        });
      }
      return new Response(JSON.stringify({ id: '123', name: 'My Page' }), { status: 200 });
    });

    const response = await call(
      request({
        method: 'POST',
        headers: { authorization: 'Bearer tok' },
        body: {
          platforms: ['facebook', 'instagram'],
          fileUrl: 'https://example.com/clip.mp4',
          metadata: { title: 'Clip', description: 'A cut', tags: [] },
        },
      }),
    );

    expect(response.json().results.every((row) => row.ok)).toBe(true);
    expect(events.indexOf('instagram-start')).toBeLessThan(events.indexOf('facebook-end'));
  }, 15_000);

  it('does not claim a platform it has not wired', async () => {
    vi.stubEnv('SOCIAL_RELAY_TOKEN', 'tok');
    vi.stubEnv('TIKTOK_CLIENT_KEY', 'k');
    vi.stubEnv('TIKTOK_CLIENT_SECRET', 's');
    const response = await call(
      request({
        method: 'POST',
        headers: { authorization: 'Bearer tok' },
        body: { platforms: ['tiktok'], fileUrl: 'https://example.com/clip.mp4' },
      }),
    );

    const row = response.json().results[0];
    expect(row.ok).toBe(false);
    expect(row.message).toMatch(/not wired/);
  });
});

describe('instagram resume', () => {
  it('publishes an upload the relay already made, without posting it twice', async () => {
    vi.stubEnv('SOCIAL_RELAY_TOKEN', 'tok');
    vi.stubEnv('FACEBOOK_PAGE_ID', '123');
    vi.stubEnv('FACEBOOK_PAGE_TOKEN', 'page-token');
    vi.stubEnv('INSTAGRAM_BUSINESS_ID', 'igbiz');
    const calls = [];
    vi.stubGlobal('fetch', async (url, init) => {
      const href = String(url);
      calls.push({ href, body: String(init?.body || '') });
      if (href.includes('/media_publish')) {
        return new Response(JSON.stringify({ id: 'ig-1' }), { status: 200 });
      }
      if (href.includes('fields=permalink')) {
        return new Response(JSON.stringify({ permalink: 'https://www.instagram.com/p/abc/' }), {
          status: 200,
        });
      }
      if (href.includes('/igbiz/media')) {
        return new Response(JSON.stringify({ id: 'made-twice' }), { status: 200 });
      }
      if (href.includes('/c-1')) {
        return new Response(JSON.stringify({ status_code: 'FINISHED' }), { status: 200 });
      }
      return new Response(JSON.stringify({ id: '123', name: 'My Page' }), { status: 200 });
    });

    const response = await call(
      request({
        method: 'POST',
        headers: { authorization: 'Bearer tok' },
        body: {
          platforms: ['instagram'],
          fileUrl: 'https://example.com/clip.mp4',
          instagramContainer: 'c-1',
          metadata: { title: 'Clip', description: 'A cut', tags: ['live clip'] },
        },
      }),
    );

    const row = response.json().results[0];
    expect(row).toMatchObject({ platform: 'instagram', ok: true, id: 'ig-1' });
    expect(row.url).toContain('instagram.com/p/abc');
    expect(calls.some((entry) => /\/igbiz\/media$/.test(entry.href))).toBe(false);
    expect(calls.find((entry) => entry.href.includes('/media_publish')).body).toContain(
      'creation_id=c-1',
    );
  }, 15_000);

  it('publishes a finished upload through the GET check the studio repeats', async () => {
    vi.stubEnv('SOCIAL_RELAY_TOKEN', 'tok');
    vi.stubEnv('FACEBOOK_PAGE_ID', '123');
    vi.stubEnv('FACEBOOK_PAGE_TOKEN', 'page-token');
    vi.stubEnv('INSTAGRAM_BUSINESS_ID', 'igbiz');
    const calls = [];
    vi.stubGlobal('fetch', async (url) => {
      const href = String(url);
      calls.push(href);
      if (href.includes('/media_publish')) {
        return new Response(JSON.stringify({ id: 'ig-2' }), { status: 200 });
      }
      if (href.includes('fields=permalink')) {
        return new Response(JSON.stringify({ permalink: 'https://www.instagram.com/p/xyz/' }), {
          status: 200,
        });
      }
      if (href.includes('/c-9')) {
        return new Response(JSON.stringify({ status_code: 'FINISHED' }), { status: 200 });
      }
      return new Response(JSON.stringify({ id: '123', name: 'My Page' }), { status: 200 });
    });

    const response = await call(
      request({
        method: 'GET',
        query: { instagram: 'c-9' },
        headers: { authorization: 'Bearer tok' },
      }),
    );

    const payload = response.json();
    expect(payload).toMatchObject({ ok: true, platform: 'instagram', id: 'ig-2' });
    expect(payload.url).toContain('instagram.com/p/xyz');
    expect(calls.some((href) => /\/igbiz\/media$/.test(href))).toBe(false);
  }, 15_000);

  it('waits for an upload that is still processing instead of publishing it', async () => {
    vi.useFakeTimers();
    vi.stubEnv('SOCIAL_RELAY_TOKEN', 'tok');
    vi.stubEnv('FACEBOOK_PAGE_ID', '123');
    vi.stubEnv('FACEBOOK_PAGE_TOKEN', 'page-token');
    vi.stubEnv('INSTAGRAM_BUSINESS_ID', 'igbiz');
    const calls = [];
    vi.stubGlobal('fetch', async (url) => {
      const href = String(url);
      calls.push(href);
      if (href.includes('/c-5')) {
        return new Response(JSON.stringify({ status_code: 'IN_PROGRESS' }), { status: 200 });
      }
      return new Response(JSON.stringify({ id: '123', name: 'My Page' }), { status: 200 });
    });

    const waiting = call(
      request({ method: 'GET', query: { instagram: 'c-5' }, headers: { authorization: 'Bearer tok' } }),
    );
    await vi.advanceTimersByTimeAsync(120_000);
    const response = await waiting;

    const payload = response.json();
    expect(payload).toMatchObject({ ok: false, pending: true, containerId: 'c-5' });
    expect(payload.message).toMatch(/still working/);
    expect(calls.some((href) => href.includes('/media_publish'))).toBe(false);
    expect(calls.some((href) => /\/igbiz\/media$/.test(href))).toBe(false);
  }, 20_000);

  it('asks media_publish again when Instagram answers 9007', async () => {
    vi.useFakeTimers();
    vi.stubEnv('SOCIAL_RELAY_TOKEN', 'tok');
    vi.stubEnv('FACEBOOK_PAGE_ID', '123');
    vi.stubEnv('FACEBOOK_PAGE_TOKEN', 'page-token');
    vi.stubEnv('INSTAGRAM_BUSINESS_ID', 'igbiz');
    let publishes = 0;
    vi.stubGlobal('fetch', async (url) => {
      const href = String(url);
      if (href.includes('/media_publish')) {
        publishes += 1;
        if (publishes < 3) {
          return new Response(
            JSON.stringify({
              error: { message: 'Media ID is not available', code: 9007, type: 'OAuthException' },
            }),
            { status: 400 },
          );
        }
        return new Response(JSON.stringify({ id: 'ig-3' }), { status: 200 });
      }
      if (href.includes('fields=permalink')) {
        return new Response(JSON.stringify({ permalink: 'https://www.instagram.com/p/ready/' }), {
          status: 200,
        });
      }
      if (href.includes('/c-7')) {
        return new Response(JSON.stringify({ status_code: 'FINISHED' }), { status: 200 });
      }
      return new Response(JSON.stringify({ id: '123', name: 'My Page' }), { status: 200 });
    });

    const running = call(
      request({ method: 'GET', query: { instagram: 'c-7' }, headers: { authorization: 'Bearer tok' } }),
    );
    await vi.advanceTimersByTimeAsync(120_000);
    const response = await running;

    expect(response.json()).toMatchObject({ ok: true, platform: 'instagram', id: 'ig-3' });
    expect(publishes).toBe(3);
  }, 20_000);

  it('names 9007 in plain words when the upload never becomes ready', async () => {
    vi.useFakeTimers();
    vi.stubEnv('SOCIAL_RELAY_TOKEN', 'tok');
    vi.stubEnv('FACEBOOK_PAGE_ID', '123');
    vi.stubEnv('FACEBOOK_PAGE_TOKEN', 'page-token');
    vi.stubEnv('INSTAGRAM_BUSINESS_ID', 'igbiz');
    vi.stubGlobal('fetch', async (url) => {
      const href = String(url);
      if (href.includes('/media_publish')) {
        return new Response(
          JSON.stringify({
            error: { message: 'Media ID is not available', code: 9007, type: 'OAuthException' },
          }),
          { status: 400 },
        );
      }
      if (href.includes('/c-8')) {
        return new Response(JSON.stringify({ status_code: 'FINISHED' }), { status: 200 });
      }
      return new Response(JSON.stringify({ id: '123', name: 'My Page' }), { status: 200 });
    });

    const running = call(
      request({ method: 'GET', query: { instagram: 'c-8' }, headers: { authorization: 'Bearer tok' } }),
    );
    await vi.advanceTimersByTimeAsync(120_000);
    const response = await running;

    const payload = response.json();
    expect(payload.ok).toBe(false);
    expect(payload.pending).toBeUndefined();
    expect(payload.message).toMatch(/9007/);
    expect(payload.message).toMatch(/Press Post to Instagram again/);
  }, 20_000);

  it('asks media_publish again when Instagram answers 2207085', async () => {
    vi.useFakeTimers();
    vi.stubEnv('SOCIAL_RELAY_TOKEN', 'tok');
    vi.stubEnv('FACEBOOK_PAGE_ID', '123');
    vi.stubEnv('FACEBOOK_PAGE_TOKEN', 'page-token');
    vi.stubEnv('INSTAGRAM_BUSINESS_ID', 'igbiz');
    let publishes = 0;
    vi.stubGlobal('fetch', async (url) => {
      const href = String(url);
      if (href.includes('/media_publish')) {
        publishes += 1;
        if (publishes < 3) {
          return new Response(
            JSON.stringify({
              error: {
                message: 'Fatal',
                code: -1,
                error_subcode: 2207085,
                type: 'OAuthException',
                fbtrace_id: 'trace-1',
              },
            }),
            { status: 400 },
          );
        }
        return new Response(JSON.stringify({ id: 'ig-5' }), { status: 200 });
      }
      if (href.includes('fields=permalink')) {
        return new Response(JSON.stringify({ permalink: 'https://www.instagram.com/p/again/' }), {
          status: 200,
        });
      }
      if (href.includes('/c-10')) {
        return new Response(JSON.stringify({ status_code: 'FINISHED' }), { status: 200 });
      }
      return new Response(JSON.stringify({ id: '123', name: 'My Page' }), { status: 200 });
    });

    const running = call(
      request({ method: 'GET', query: { instagram: 'c-10' }, headers: { authorization: 'Bearer tok' } }),
    );
    await vi.advanceTimersByTimeAsync(120_000);
    const response = await running;

    expect(response.json()).toMatchObject({ ok: true, platform: 'instagram', id: 'ig-5' });
    expect(publishes).toBe(3);
  }, 20_000);

  it('keeps the upload and calls 2207085 a fault on Instagram\u2019s side', async () => {
    vi.useFakeTimers();
    vi.stubEnv('SOCIAL_RELAY_TOKEN', 'tok');
    vi.stubEnv('FACEBOOK_PAGE_ID', '123');
    vi.stubEnv('FACEBOOK_PAGE_TOKEN', 'page-token');
    vi.stubEnv('INSTAGRAM_BUSINESS_ID', 'igbiz');
    const calls = [];
    vi.stubGlobal('fetch', async (url) => {
      const href = String(url);
      calls.push(href);
      if (href.includes('/media_publish')) {
        return new Response(
          JSON.stringify({
            error: { message: 'Fatal', code: -1, error_subcode: 2207085, fbtrace_id: 'trace-2' },
          }),
          { status: 400 },
        );
      }
      if (href.includes('/igbiz/media')) {
        return new Response(JSON.stringify({ id: 'c-11' }), { status: 200 });
      }
      if (href.includes('/c-11')) {
        return new Response(JSON.stringify({ status_code: 'FINISHED' }), { status: 200 });
      }
      return new Response(JSON.stringify({ id: '123', name: 'My Page' }), { status: 200 });
    });

    const running = call(
      request({
        method: 'POST',
        headers: { authorization: 'Bearer tok' },
        body: {
          platforms: ['instagram'],
          fileUrl: 'https://example.com/clip.mp4',
          metadata: { title: 'Clip', description: 'A cut', tags: [] },
        },
      }),
    );
    await vi.advanceTimersByTimeAsync(120_000);
    const response = await running;

    const row = response.json().results[0];
    expect(row).toMatchObject({ platform: 'instagram', ok: false, pending: true, containerId: 'c-11' });
    expect(row.message).toMatch(/2207085/);
    expect(row.message).toMatch(/temporary fault/);
    expect(row.message).toMatch(/Your clip and your login are fine/);
    expect(row.message).toContain('trace-2');
    expect(row.message).not.toMatch(/Press Post to Instagram again/);
    expect(calls.filter((href) => /\/igbiz\/media$/.test(href))).toHaveLength(1);
  }, 20_000);
});

describe('facebook refusal', () => {
  it('turns the no-permission refusal into the exact token fix', async () => {
    vi.stubEnv('SOCIAL_RELAY_TOKEN', 'tok');
    vi.stubEnv('FACEBOOK_PAGE_ID', '123');
    vi.stubEnv('FACEBOOK_PAGE_TOKEN', 'user-token');
    vi.stubGlobal('fetch', async () =>
      new Response(
        JSON.stringify({ error: { message: 'No permission to publish the video', code: 100 } }),
        { status: 400 },
      ),
    );

    const response = await call(
      request({
        method: 'POST',
        headers: { authorization: 'Bearer tok' },
        body: { platforms: ['facebook'], fileUrl: 'https://example.com/clip.mp4' },
      }),
    );

    const row = response.json().results[0];
    expect(row.ok).toBe(false);
    expect(row.message).toContain('code 100');
    expect(row.message).toContain('pages_manage_posts');
    expect(row.message).toContain('/api/social?check=facebook');
  });

  it('names an expired token', () => {
    expect(facebookHint('Session has expired', 190)).toContain('expired');
  });

  it('leaves an unknown answer alone', () => {
    expect(facebookHint('Something else', undefined)).toBe('Something else');
  });
});

describe('facebook token check', () => {
  it('reports a Page token as a Page', async () => {
    vi.stubEnv('SOCIAL_RELAY_TOKEN', 'tok');
    vi.stubEnv('FACEBOOK_PAGE_ID', '123');
    vi.stubEnv('FACEBOOK_PAGE_TOKEN', 'page-token');
    vi.stubGlobal('fetch', async (url) =>
      new Response(
        JSON.stringify(
          String(url).includes('/me') ? { id: '123', name: 'My Page' } : { name: 'My Page' },
        ),
        { status: 200 },
      ),
    );

    const response = await call(request({ query: { check: 'facebook' } }));
    expect(response.json()).toMatchObject({ ok: true, tokenIsPage: true, pageName: 'My Page' });
    expect(response.body).not.toContain('page-token');
  });

  it('catches a user token', async () => {
    vi.stubEnv('SOCIAL_RELAY_TOKEN', 'tok');
    vi.stubEnv('FACEBOOK_PAGE_ID', '123');
    vi.stubEnv('FACEBOOK_PAGE_TOKEN', 'user-token');
    vi.stubGlobal('fetch', async (url) =>
      String(url).includes('/me/accounts')
        ? new Response(JSON.stringify({ data: [] }), { status: 200 })
        : new Response(JSON.stringify({ id: '999', name: 'A Person' }), { status: 200 }),
    );

    const response = await call(request({ query: { check: 'facebook' } }));
    const payload = response.json();
    expect(payload.tokenIsPage).toBe(false);
    expect(payload.swapped).toBe(false);
    expect(payload.message).toContain('user token');
    expect(payload.message).toContain('FACEBOOK_PAGE_ID');
  });

  it('reads the Page token behind a user token', async () => {
    vi.stubEnv('SOCIAL_RELAY_TOKEN', 'tok');
    vi.stubEnv('FACEBOOK_PAGE_ID', '123');
    vi.stubEnv('FACEBOOK_PAGE_TOKEN', 'user-token');
    vi.stubGlobal('fetch', async (url) => {
      if (String(url).includes('/me/accounts')) {
        return new Response(
          JSON.stringify({
            data: [
              { id: '123', name: 'Pixel Qrypt', access_token: 'page-secret-token' },
              { id: '456', name: 'Other Page', access_token: 'other-token' },
            ],
          }),
          { status: 200 },
        );
      }
      if (String(url).includes('/videos')) {
        return new Response(JSON.stringify({ id: 'vid-1' }), { status: 200 });
      }
      return new Response(JSON.stringify({ id: '999', name: 'Forevertech' }), { status: 200 });
    });

    const response = await call(request({ query: { check: 'facebook' } }));
    const payload = response.json();

    expect(payload.ok).toBe(true);
    expect(payload.swapped).toBe(true);
    expect(payload.pages).toContain('Pixel Qrypt');
    expect(payload.message).toContain('Page token');
    expect(response.body).not.toContain('page-secret-token');
  });

  it('posts with the Page token from a user token', async () => {
    vi.stubEnv('SOCIAL_RELAY_TOKEN', 'tok');
    vi.stubEnv('FACEBOOK_PAGE_ID', '123');
    vi.stubEnv('FACEBOOK_PAGE_TOKEN', 'user-token');
    const calls = [];
    vi.stubGlobal('fetch', async (url, init) => {
      calls.push({ url: String(url), body: String(init?.body || '') });
      if (String(url).includes('/me/accounts')) {
        return new Response(
          JSON.stringify({ data: [{ id: '123', name: 'Pixel Qrypt', access_token: 'page-abc' }] }),
          { status: 200 },
        );
      }
      if (String(url).includes('/videos')) {
        return new Response(JSON.stringify({ id: 'vid-1' }), { status: 200 });
      }
      return new Response(JSON.stringify({ id: '999', name: 'Forevertech' }), { status: 200 });
    });

    const response = await call(
      request({
        method: 'POST',
        headers: { authorization: 'Bearer tok' },
        body: { platforms: ['facebook'], fileUrl: 'https://example.com/clip.mp4' },
      }),
    );

    const row = response.json().results[0];
    expect(row.ok).toBe(true);
    const post = calls.find((entry) => entry.url.includes('/videos'));
    expect(post.body).toContain('access_token=page-abc');
    expect(post.body).not.toContain('access_token=user-token');
  });

  it('says which Pages the user token reached when the Page is missing', async () => {
    vi.stubEnv('SOCIAL_RELAY_TOKEN', 'tok');
    vi.stubEnv('FACEBOOK_PAGE_ID', '123');
    vi.stubEnv('FACEBOOK_PAGE_TOKEN', 'user-token');
    vi.stubGlobal('fetch', async (url) => {
      if (String(url).includes('/me/accounts')) {
        return new Response(
          JSON.stringify({ data: [{ id: '456', name: 'Other Page', access_token: 'other-token' }] }),
          { status: 200 },
        );
      }
      return new Response(JSON.stringify({ id: '999', name: 'Forevertech' }), { status: 200 });
    });

    const response = await call(request({ query: { check: 'facebook' } }));
    const payload = response.json();

    expect(payload.swapped).toBe(false);
    expect(payload.message).toContain('Other Page');
    expect(response.body).not.toContain('other-token');
  });

  it('names both Pages when the token belongs to another Page', async () => {
    vi.stubEnv('SOCIAL_RELAY_TOKEN', 'tok');
    vi.stubEnv('FACEBOOK_PAGE_ID', '123');
    vi.stubEnv('FACEBOOK_PAGE_TOKEN', 'other-page-token');
    vi.stubGlobal('fetch', async (url) => {
      const href = String(url);
      if (href.includes('/me/accounts')) {
        return new Response(
          JSON.stringify({ error: { message: 'Tried accessing nonexisting field (accounts)', code: 100 } }),
          { status: 400 },
        );
      }
      if (href.includes('/123')) return new Response(JSON.stringify({ name: 'Pixel Qrypt' }), { status: 200 });
      return new Response(JSON.stringify({ id: '555', name: 'Forevertech' }), { status: 200 });
    });

    const response = await call(request({ query: { check: 'facebook' } }));
    const payload = response.json();

    expect(payload.wrongPage).toMatchObject({ tokenId: '555', tokenName: 'Forevertech', pageId: '123' });
    expect(payload.message).toContain('Pixel Qrypt');
    expect(payload.message).toContain('555');
    expect(payload.message).toContain('FACEBOOK_PAGE_ID');
    expect(response.body).not.toContain('other-page-token');
  });

  it('keeps Facebook\u2019s own words when the Page list is refused', async () => {
    vi.stubEnv('SOCIAL_RELAY_TOKEN', 'tok');
    vi.stubEnv('FACEBOOK_PAGE_ID', '123');
    vi.stubEnv('FACEBOOK_PAGE_TOKEN', 'user-token');
    vi.stubGlobal('fetch', async (url) => {
      if (String(url).includes('/me/accounts')) {
        return new Response(
          JSON.stringify({ error: { message: 'Requires pages_show_list permission', code: 200 } }),
          { status: 400 },
        );
      }
      return new Response(JSON.stringify({ id: '999', name: 'Forevertech' }), { status: 200 });
    });

    const response = await call(request({ query: { check: 'facebook' } }));
    const payload = response.json();

    expect(payload.pagesError).toContain('pages_show_list');
    expect(payload.message).toContain('Facebook said');
  });
});

describe('facebook permissions', () => {
  it('names the permission the token lacks', () => {
    const report = scopeReport({
      data: {
        type: 'PAGE',
        scopes: ['pages_show_list', 'pages_read_engagement'],
        expires_at: 0,
        data_access_expires_at: 1804711279,
      },
    });

    expect(report.checked).toBe(true);
    expect(report.missing).toEqual(['pages_manage_posts']);
    expect(report.message).toContain('pages_manage_posts');
    expect(report.message).toContain('Live mode');
    expect(report.expiresAt).toBe(0);
    expect(report.dataAccessExpiresAt).toBe(1804711279);
  });

  it('says the token is complete when every permission is there', () => {
    const report = scopeReport({
      data: {
        scopes: ['pages_show_list', 'pages_read_engagement', 'pages_manage_posts', 'publish_video'],
      },
    });

    expect(report.missing).toEqual([]);
    expect(report.message).toMatch(/every permission/);
  });

  it('asks for the two names before it reads the scopes', async () => {
    vi.stubEnv('SOCIAL_RELAY_TOKEN', 'tok');
    vi.stubEnv('FACEBOOK_PAGE_ID', '123');
    vi.stubEnv('FACEBOOK_PAGE_TOKEN', 'page-token');
    vi.stubEnv('FACEBOOK_APP_ID', '');
    vi.stubEnv('FACEBOOK_APP_SECRET', '');
    vi.stubGlobal('fetch', async () =>
      new Response(JSON.stringify({ id: '123', name: 'My Page' }), { status: 200 }),
    );

    const response = await call(request({ query: { check: 'facebook' } }));
    const payload = response.json();

    expect(payload.tokenIsPage).toBe(true);
    expect(payload.permissions.checked).toBe(false);
    expect(payload.permissions.message).toContain('FACEBOOK_APP_ID');
  });

  it('reads the scopes and keeps the secret out of the answer', async () => {
    vi.stubEnv('SOCIAL_RELAY_TOKEN', 'tok');
    vi.stubEnv('FACEBOOK_PAGE_ID', '123');
    vi.stubEnv('FACEBOOK_PAGE_TOKEN', 'page-token');
    vi.stubEnv('FACEBOOK_APP_ID', '111');
    vi.stubEnv('FACEBOOK_APP_SECRET', 'app-secret-value');
    vi.stubGlobal('fetch', async (url) => {
      if (String(url).includes('/debug_token')) {
        return new Response(
          JSON.stringify({ data: { type: 'PAGE', app_id: '111', scopes: ['pages_show_list'], expires_at: 0 } }),
          { status: 200 },
        );
      }
      return new Response(JSON.stringify({ id: '123', name: 'My Page' }), { status: 200 });
    });

    const response = await call(request({ query: { check: 'facebook' } }));
    const payload = response.json();

    expect(payload.permissions.scopes).toEqual(['pages_show_list']);
    expect(payload.permissions.missing).toContain('pages_manage_posts');
    expect(response.body).not.toContain('app-secret-value');
    expect(response.body).not.toContain('page-token');
  });
});

describe('helpers', () => {
  it('caps a caption without breaking the limit', () => {
    const long = captionOf({ title: 'x'.repeat(3000) });
    expect(long.length).toBeLessThanOrEqual(2200);
    expect(long.endsWith('…')).toBe(true);
  });

  it('joins title, description and hash tags', () => {
    expect(captionOf({ title: 'Clip', description: 'Cut', tags: ['live clip', '#fun'] })).toBe(
      'Clip\n\nCut\n\n#liveclip #fun',
    );
  });

  it('knows what each platform needs', () => {
    vi.stubEnv('SOCIAL_RELAY_TOKEN', 'tok');
    expect(missingFor('linkedin')).toEqual(['LINKEDIN_CLIENT_ID', 'LINKEDIN_CLIENT_SECRET']);
    expect(missingFor('custom')).toEqual([]);
  });
});
