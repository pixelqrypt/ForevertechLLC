import type { Cta, CtaLaunch } from '@/types/twitch-growth';

export interface TrackContext {
  sessionId: string | null;
  prompt?: string;
  channel?: string;
}

function slug(value: string): string {
  return value
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 40);
}

/**
 * Build a campaign-tagged destination link.
 *
 * UTM parameters are the attribution channel: `utm_content` carries the session
 * id, so a visit can be tied back to the stream that sent it in any analytics
 * tool. Click tracking inside this app records the launch, not the visit — a
 * real click count needs the redirect endpoint described in the README.
 */
export function buildTrackedUrl(cta: Pick<Cta, 'destination' | 'name' | 'kind'>, context: TrackContext): string {
  const base = cta.destination || 'https://pixelqrypt.com/';
  let url: URL;
  try {
    url = new URL(base);
  } catch {
    url = new URL('https://pixelqrypt.com/');
  }

  url.searchParams.set('utm_source', context.channel ? 'twitch' : 'stream');
  url.searchParams.set('utm_medium', 'live');
  url.searchParams.set('utm_campaign', slug(cta.name) || cta.kind);
  url.searchParams.set('utm_content', context.sessionId ? `session-${context.sessionId}` : 'no-session');
  if (context.prompt) url.searchParams.set('utm_term', slug(context.prompt) || 'prompt');

  return url.toString();
}

export interface CtaStats {
  ctaId: string;
  launches: number;
  uniqueSessions: number;
  lastLaunchedAt: number | null;
  byPrompt: { prompt: string; count: number }[];
}

export function summarizeLaunches(launches: CtaLaunch[]): CtaStats[] {
  const byCta = new Map<string, CtaLaunch[]>();
  for (const launch of launches) {
    const list = byCta.get(launch.ctaId) ?? [];
    list.push(launch);
    byCta.set(launch.ctaId, list);
  }

  return [...byCta.entries()].map(([ctaId, list]) => {
    const prompts = new Map<string, number>();
    for (const launch of list) {
      const key = launch.sourcePrompt.trim() || 'No prompt';
      prompts.set(key, (prompts.get(key) ?? 0) + 1);
    }
    return {
      ctaId,
      launches: list.length,
      uniqueSessions: new Set(list.map((launch) => launch.sessionId ?? 'none')).size,
      lastLaunchedAt: Math.max(...list.map((launch) => launch.at)),
      byPrompt: [...prompts.entries()]
        .map(([prompt, count]) => ({ prompt, count }))
        .sort((a, b) => b.count - a.count)
        .slice(0, 3),
    };
  });
}
