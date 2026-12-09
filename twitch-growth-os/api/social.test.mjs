import { afterEach, describe, expect, it, vi } from 'vitest';
import handler, { captionOf, missingFor } from './social.js';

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

function request({ method = 'GET', body, headers = {} } = {}) {
  return { method, body, headers };
}

async function call(req) {
  const response = fakeResponse();
  await handler(req, response);
  return response;
}

afterEach(() => {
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
      return new Response(JSON.stringify({ id: '987' }), { status: 200 });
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
    expect(calls[0].url).toContain('/123/videos');
    expect(String(calls[0].init.body)).toContain('file_url=https%3A%2F%2Fexample.com%2Fclip.mp4');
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
