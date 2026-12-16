import { afterEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_AUTO_PUBLISH, sendLiveClip } from './auto';
import { uploadToYouTube } from './youtube';
import { postClipToRelay } from './relay';
import type { StoredLiveClip } from '@/lib/live/clip-store';

vi.mock('./youtube', () => ({ uploadToYouTube: vi.fn() }));
vi.mock('./relay', () => ({
  SITE_RELAY_ENDPOINT: '/api/social',
  postClipToRelay: vi.fn(),
}));

const clip: StoredLiveClip = {
  id: 'clip-59',
  title: 'Clip for every platform',
  createdAt: 1_700_000_000_000,
  seconds: 59,
  ext: 'mp4',
  note: '59 s cut for every platform.',
  size: 12,
};

const blob = new File([new Uint8Array(12)], 'clip.mp4', { type: 'video/mp4' });

afterEach(() => {
  vi.clearAllMocks();
  window.localStorage.clear();
});

describe('sendLiveClip', () => {
  it('sends YouTube and the relay at the same time with the same file', async () => {
    const events: string[] = [];
    vi.mocked(uploadToYouTube).mockImplementation(async () => {
      events.push('youtube-start');
      await new Promise((resolve) => setTimeout(resolve, 30));
      events.push('youtube-end');
      return { videoId: 'yt-1', url: 'https://youtube.com/shorts/yt-1' };
    });
    vi.mocked(postClipToRelay).mockImplementation(async (_config, request) => {
      events.push('relay-start');
      return request.platforms.map((platform) => ({
        platform,
        ok: true,
        message: `Posted to ${platform}.`,
      }));
    });

    const results = await sendLiveClip(
      clip,
      blob,
      {
        ...DEFAULT_AUTO_PUBLISH,
        enabled: true,
        platforms: ['youtube', 'instagram', 'facebook'],
      },
      { accessToken: 'youtube-token' },
    );

    expect(events.indexOf('relay-start')).toBeLessThan(events.indexOf('youtube-end'));
    expect(vi.mocked(postClipToRelay).mock.calls[0][1].file).toBe(blob);
    expect(results.map((row) => row.platform).sort()).toEqual([
      'facebook',
      'instagram',
      'youtube',
    ]);
    expect(results.every((row) => row.ok)).toBe(true);
  });
});
