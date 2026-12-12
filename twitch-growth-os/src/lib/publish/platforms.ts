import type { PlatformInfo, PublishPlatform } from './types';

/**
 * What each destination actually requires.
 *
 * Only YouTube accepts a video upload from a browser with a user token. The
 * rest send no CORS headers on their upload endpoints, so they go through this
 * site's posting service, which holds that platform's app credentials — and
 * TikTok and Instagram also require an approved app / business account. The UI
 * reads this list instead of pretending everything is one click.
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
    note: 'TikTok blocks browser uploads and only posts for approved apps, so this site posts it from its server.',
    connectUrl: 'https://www.tiktok.com/',
  },
  {
    id: 'instagram',
    label: 'Instagram Reels',
    transport: 'relay',
    requirement: 'Business/Creator account + Graph API token',
    note: 'Posted with your own Facebook login, to the Instagram account linked to a Page you manage.',
    connectUrl: 'https://www.instagram.com/',
  },
  {
    id: 'x',
    label: 'X',
    transport: 'relay',
    requirement: 'API v2 access with media upload',
    note: 'X POSTs are not CORS-enabled and need paid API access, so this site posts them from its server.',
    connectUrl: 'https://x.com/',
  },
  {
    id: 'facebook',
    label: 'Facebook',
    transport: 'relay',
    requirement: 'Page + Graph API token with publish rights',
    note: 'Posted with your own Facebook login, to a Page you manage.',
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
