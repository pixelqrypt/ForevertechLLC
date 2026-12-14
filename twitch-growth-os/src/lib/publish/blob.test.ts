import { afterEach, describe, expect, it, vi } from 'vitest';
import { uploadClipToBlob } from './blob';

const put = vi.fn();

vi.mock('@vercel/blob/client', () => ({
  put: (...args: unknown[]) => put(...args),
}));

function clip(): Blob {
  return new Blob([new Uint8Array([1, 2, 3])], { type: 'video/mp4' });
}

afterEach(() => {
  vi.unstubAllGlobals();
  put.mockReset();
});

describe('the clip upload', () => {
  it('shows the route\'s own reason when no key is issued', async () => {
    const fetchMock = vi.fn(async () =>
      new Response(
        JSON.stringify({
          message: 'That Facebook sign-in is not valid any more. Press Connect Facebook & Instagram again.',
        }),
        { status: 401, headers: { 'Content-Type': 'application/json' } },
      ),
    );
    vi.stubGlobal('fetch', fetchMock);

    await expect(uploadClipToBlob(clip(), 'clip.mp4', { token: 'abc' })).rejects.toThrow(
      'That Facebook sign-in is not valid any more.',
    );
    expect(put).not.toHaveBeenCalled();
  });

  it('sends the key to the store and returns the public url', async () => {
    const fetchMock = vi.fn(async () =>
      new Response(JSON.stringify({ clientToken: 'vercel_blob_client_key' }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      }),
    );
    vi.stubGlobal('fetch', fetchMock);
    put.mockResolvedValue({ url: 'https://store.public.blob.vercel-storage.com/clip.mp4' });

    await expect(uploadClipToBlob(clip(), 'clip.mp4', { token: 'abc' })).resolves.toBe(
      'https://store.public.blob.vercel-storage.com/clip.mp4',
    );

    const [url, init] = fetchMock.mock.calls[0] as unknown as [
      string,
      { body: string; headers: Record<string, string> },
    ];
    expect(url).toBe('/api/blob-upload');
    expect(JSON.parse(init.body).type).toBe('blob.generate-client-token');
    expect(init.headers.Authorization).toBe('Bearer abc');
    expect(put.mock.calls[0][0]).toBe('clip.mp4');
    expect((put.mock.calls[0][2] as { token: string }).token).toBe('vercel_blob_client_key');
  });
});
