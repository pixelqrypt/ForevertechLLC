import { afterEach, describe, expect, it, vi } from 'vitest';
import handler from './social.js';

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

function request({ method = 'POST', body, headers = {}, query } = {}) {
  return { method, body, headers, query };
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

const accounts = {
  metaToken: 'person-token',
  facebookPageId: 'page-1',
  instagramBusinessId: 'ig-1',
};

/** Facebook's answers for one signed-in person who manages one Page. */
function stubPerson(log = []) {
  vi.stubGlobal('fetch', async (url, init) => {
    const target = String(url);
    log.push({ url: target, body: String(init?.body ?? '') });
    if (target.includes('/videos')) return new Response(JSON.stringify({ id: 'vid-9' }), { status: 200 });
    if (target.includes('/me/accounts')) {
      return new Response(
        JSON.stringify({ data: [{ id: 'page-1', name: 'My Page', access_token: 'page-token' }] }),
        { status: 200 },
      );
    }
    return new Response(JSON.stringify({ id: 'person-1', name: 'Ann' }), { status: 200 });
  });
}

describe("a visitor's own Facebook login", () => {
  it('posts to their Page without the site token', async () => {
    vi.stubEnv('SOCIAL_RELAY_TOKEN', '');
    const calls = [];
    stubPerson(calls);

    const response = await call(
      request({
        body: {
          platforms: ['facebook'],
          fileUrl: 'https://example.com/clip.mp4',
          metadata: { title: 'Clip' },
          accounts,
        },
      }),
    );

    const payload = response.json();
    expect(response.statusCode).toBe(200);
    expect(payload.results[0]).toMatchObject({ platform: 'facebook', ok: true, id: 'vid-9' });
    const post = calls.find((entry) => entry.url.includes('/videos'));
    expect(post.url).toContain('/page-1/videos');
    expect(post.body).toContain('access_token=page-token');
  });

  it('refuses a token Facebook does not accept', async () => {
    vi.stubEnv('SOCIAL_RELAY_TOKEN', '');
    vi.stubGlobal('fetch', async () => new Response(JSON.stringify({ error: { message: 'bad' } }), { status: 400 }));

    const response = await call(
      request({
        body: {
          platforms: ['facebook'],
          fileUrl: 'https://example.com/clip.mp4',
          accounts: { metaToken: 'made-up' },
        },
      }),
    );

    expect(response.statusCode).toBe(401);
    expect(response.json().message).toMatch(/sign-in/i);
  });

  it('says which account the login is missing', async () => {
    vi.stubEnv('SOCIAL_RELAY_TOKEN', '');
    stubPerson();

    const response = await call(
      request({
        body: {
          platforms: ['facebook'],
          fileUrl: 'https://example.com/clip.mp4',
          accounts: { metaToken: 'person-token' },
        },
      }),
    );

    const payload = response.json();
    expect(payload.results[0].ok).toBe(false);
    expect(payload.results[0].message).toMatch(/Facebook Page/);
  });
});
