import type { PlatformInfo, PublishPlatform } from './types';

/**
 * What each destination actually requires.
 *
 * Only YouTube accepts a video upload from a browser with a user token. The
 * rest send no CORS headers on their upload endpoints, so they need a relay
 * (the user's own server) holding that platform's app credentials — and TikTok
 * and Instagram also require an approved app / business account. The UI reads
 * this list instead of pretending everything is one click.
 */
export const PLATFORMS: PlatformInfo[] = [
  {
    id: 'youtube',
    label: 'YouTube Shorts',
    transport: 'browser',
    requirement: 'OAuth token with youtube.upload',
    note: 'Uploaded straight from this tab to the YouTube Data API.',
    connectUrl: 'https://www.youtube.com/',
  },
  {
    id: 'tiktok',
    label: 'TikTok',
    transport: 'relay',
    requirement: 'Content Posting API app, audited by TikTok',
    note: 'TikTok blocks browser uploads and only posts for approved apps, so it goes through your relay.',
    connectUrl: 'https://www.tiktok.com/',
  },
  {
    id: 'instagram',
    label: 'Instagram Reels',
    transport: 'relay',
    requirement: 'Business/Creator account + Graph API token',
    note: 'Reels publish through the Instagram Graph API on a server, never from a static page.',
    connectUrl: 'https://www.instagram.com/',
  },
  {
    id: 'x',
    label: 'X',
    transport: 'relay',
    requirement: 'API v2 access with media upload',
    note: 'X POSTs are not CORS-enabled and need paid API access, so they go through your relay.',
    connectUrl: 'https://x.com/',
  },
  {
    id: 'facebook',
    label: 'Facebook',
    transport: 'relay',
    requirement: 'Page + Graph API token with publish rights',
    note: 'Page video publishing is Graph API only, from a server.',
    connectUrl: 'https://www.facebook.com/',
  },
  {
    id: 'linkedin',
    label: 'LinkedIn',
    transport: 'relay',
    requirement: 'App with w_member_social and an access token',
    note: 'LinkedIn video upload is a multi-step server flow.',
    connectUrl: 'https://www.linkedin.com/',
  },
  {
    id: 'custom',
    label: 'Custom endpoint',
    transport: 'relay',
    requirement: 'Any endpoint implementing the relay contract',
    note: 'Point it at your own worker, an automation platform, or a posting service.',
    connectUrl: '',
  },
];

export function platformsByTransport(transport: 'browser' | 'relay'): PlatformInfo[] {
  return PLATFORMS.filter((platform) => platform.transport === transport);
}

export function platformLabel(id: PublishPlatform): string {
  return PLATFORMS.find((platform) => platform.id === id)?.label ?? id;
}
