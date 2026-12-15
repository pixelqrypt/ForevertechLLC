import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  accountsFor,
  clearMetaAccount,
  readMetaAccount,
  saveMetaAccount,
} from '@/lib/connections/meta-oauth';
import { postToRelay, postToSiteRelay } from './relay';
import { normaliseTitle } from './youtube';
import type { ClipMetadata, PublishPlatform, PublishRequest } from './types';

const uploadClipToBlob = vi.fn();

vi.mock('./blob', () => ({
  uploadClipToBlob: (...args: unknown[]) => uploadClipToBlob(...args),
}));

const metadata: ClipMetadata = {
  title: 'Chat lost it',
  description: 'The moment chat broke',
  tags: ['twitch', 'clip'],
  privacy: 'public',
  categoryId: '20',
};

function request(): PublishRequest {
  return {
    fileName: 'clip.mp4',
    file: new File([new Uint8Array([1, 2, 3])], 'clip.mp4', { type: 'video/mp4' }),
    metadata,
    platforms: ['tiktok', 'instagram', 'x'],
  };
}

function response(body: unknown, status = 200): Response {
  return {
    ok: status >= 200 && status < 300,
    status,
    statusText: status === 200 ? 'OK' : 'Error',
    text: async () => (typeof body === 'string' ? body : JSON.stringify(body)),
  } as unknown as Response;
}

afterEach(() => {
  vi.unstubAllGlobals();
  clearMetaAccount();
  window.localStorage.clear();
  uploadClipToBlob.mockReset();
});

describe('postToRelay', () => {
  it('posts multipart fields with the file last and parses results', async () => {
    const captured: { url?: string; init?: RequestInit } = {};
    vi.stubGlobal('fetch', async (url: string, init: RequestInit) => {
      captured.url = url;
      captured.init = init;
      return response({
        results: [
          { platform: 'tiktok', ok: true, id: 'tt-1', url: 'https://tiktok.com/@me/video/1', message: 'Posted.' },
          { platform: 'instagram', ok: false, message: 'Needs a Business account.' },
        ],
      });
    });

    const results = await postToRelay(
      { endpoint: 'https://relay.example.com/publish', token: 'secret' },
      request(),
    );

    expect(captured.url).toBe('https://relay.example.com/publish');
    expect(captured.init?.method).toBe('POST');

    const headers = captured.init?.headers as Record<string, string>;
    expect(headers.Authorization).toBe('Bearer secret');

    const form = captured.init?.body as FormData;
    expect(Array.from(form.keys())).toEqual(['platforms', 'metadata', 'fileName', 'file']);
    expect(JSON.parse(String(form.get('platforms')))).toEqual(['tiktok', 'instagram', 'x']);
    expect(JSON.parse(String(form.get('metadata'))).title).toBe('Chat lost it');
    expect(form.get('fileName')).toBe('clip.mp4');
    expect((form.get('file') as File).size).toBe(3);

    expect(results).toHaveLength(3);
    expect(results[0]).toMatchObject({ platform: 'tiktok', ok: true, id: 'tt-1' });
    expect(results[1]).toMatchObject({ platform: 'instagram', ok: false, message: 'Needs a Business account.' });
    // The relay returned nothing for this platform.
    expect(results[2]).toMatchObject({
      platform: 'x',
      ok: false,
      message: 'No result returned for this platform.',
    });
  });

  it('omits Authorization when no token is configured', async () => {
    let headers: Record<string, string> = {};
    vi.stubGlobal('fetch', async (_url: string, init: RequestInit) => {
      headers = init.headers as Record<string, string>;
      return response({ results: [] });
    });

    await postToRelay({ endpoint: 'https://relay.example.com/publish' }, request());
    expect(headers.Authorization).toBeUndefined();
  });

  it('throws with the relay status and body on failure', async () => {
    vi.stubGlobal('fetch', async () =>
      response({ error: 'quota exceeded' }, 429),
    );

    await expect(
      postToRelay({ endpoint: 'https://relay.example.com/publish' }, request()),
    ).rejects.toThrow(/relay rejected the post \(429\)[\s\S]*quota exceeded/);
  });

  it('explains CORS when the relay cannot be reached', async () => {
    vi.stubGlobal('fetch', async () => {
      throw new TypeError('Failed to fetch');
    });

    await expect(
      postToRelay({ endpoint: 'https://relay.example.com/publish' }, request()),
    ).rejects.toThrow(/CORS/);
  });

  it('requires an endpoint and a platform', async () => {
    await expect(postToRelay({ endpoint: '  ' }, request())).rejects.toThrow(/relay endpoint/);
    await expect(
      postToRelay({ endpoint: 'https://relay.example.com' }, { ...request(), platforms: [] }),
    ).rejects.toThrow(/at least one platform/);
  });

  it('rejects a non-JSON response', async () => {
    vi.stubGlobal('fetch', async () => response('<html>ok</html>'));
    await expect(
      postToRelay({ endpoint: 'https://relay.example.com' }, request()),
    ).rejects.toThrow(/did not return JSON/);
  });
});

describe('postToSiteRelay', () => {
  function saveLogin(token: string): void {
    saveMetaAccount(
      accountsFor(token, 3600, { id: '9', name: 'Ann' }, [
        { id: '111', name: 'Forevertech', instagramId: 'ig-1' },
      ]),
    );
  }

  function posted(): Response {
    return response({
      results: [
        { platform: 'facebook', ok: true, message: 'Posted to the Facebook Page.' },
        { platform: 'instagram', ok: true, message: 'Posted to Instagram Reels.' },
      ],
    });
  }

  function siteRequest(platforms: PublishPlatform[] = ['facebook', 'instagram']): PublishRequest {
    return {
      fileName: 'clip.mp4',
      file: new File([new Uint8Array([1, 2, 3])], 'clip.mp4', { type: 'video/mp4' }),
      metadata,
      platforms,
    };
  }

  it('uses the fresh Facebook login before a saved site token', async () => {
    saveLogin('fresh-meta-token');
    uploadClipToBlob.mockResolvedValue('https://store.public.blob.vercel-storage.com/clip.mp4');
    const fetchMock = vi.fn(async (_url: string, _init?: RequestInit) => posted());
    vi.stubGlobal('fetch', fetchMock);

    const results = await postToSiteRelay(
      { endpoint: '/api/social', token: 'stale-site-token' },
      siteRequest(),
    );

    expect(uploadClipToBlob).toHaveBeenCalledTimes(1);
    expect((uploadClipToBlob.mock.calls[0][2] as { token: string }).token).toBe('fresh-meta-token');
    const init = fetchMock.mock.calls[0][1] as RequestInit;
    expect((init.headers as Record<string, string>).Authorization).toBe('Bearer fresh-meta-token');
    const body = JSON.parse(String(init.body)) as { accounts?: { metaToken?: string } };
    expect(body.accounts?.metaToken).toBe('fresh-meta-token');
    expect(results.every((row) => row.ok)).toBe(true);
  });

  it('forgets a refused Facebook login instead of blaming storage', async () => {
    saveLogin('dead-meta-token');
    uploadClipToBlob.mockRejectedValue(
      new Error('That Facebook sign-in is not valid any more. Press Connect Facebook & Instagram again.'),
    );
    const fetchMock = vi.fn(async (_url: string, _init?: RequestInit) => posted());
    vi.stubGlobal('fetch', fetchMock);

    await expect(postToSiteRelay({ endpoint: '/api/social' }, siteRequest())).rejects.toThrow(
      /saved Facebook sign-in no longer works/,
    );
    expect(readMetaAccount()).toBeNull();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('tries a saved site token after a refused Facebook login', async () => {
    saveLogin('dead-meta-token');
    uploadClipToBlob.mockImplementation(
      async (_file: Blob, _name: string, options: { token?: string }) => {
        if (options.token === 'dead-meta-token') {
          throw new Error('That Facebook sign-in is not valid any more.');
        }
        return 'https://store.public.blob.vercel-storage.com/clip.mp4';
      },
    );
    const fetchMock = vi.fn(async (_url: string, _init?: RequestInit) => posted());
    vi.stubGlobal('fetch', fetchMock);

    const results = await postToSiteRelay(
      { endpoint: '/api/social', token: 'good-site-token' },
      siteRequest(),
    );

    expect(
      uploadClipToBlob.mock.calls.map((call) => (call[2] as { token: string }).token),
    ).toEqual(['dead-meta-token', 'good-site-token']);
    expect(readMetaAccount()).toBeNull();
    const init = fetchMock.mock.calls[0][1] as RequestInit;
    expect((init.headers as Record<string, string>).Authorization).toBe('Bearer good-site-token');
    expect(results.every((row) => row.ok)).toBe(true);
  });
});

describe('normaliseTitle', () => {
  it('keeps short titles and collapses whitespace', () => {
    expect(normaliseTitle('  Chat   lost it ')).toBe('Chat lost it');
  });

  it('falls back for an empty title', () => {
    expect(normaliseTitle('   ')).toBe('Untitled clip');
  });

  it('truncates to 100 characters on a word boundary', () => {
    const title = 'word '.repeat(40).trim();
    const result = normaliseTitle(title);
    expect(result.length).toBeLessThanOrEqual(100);
    expect(result.endsWith('…')).toBe(true);
    expect(result).not.toContain('  ');
  });
});
