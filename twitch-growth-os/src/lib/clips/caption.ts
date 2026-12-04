import type { Moment } from '@/types/twitch-growth';
import { formatOffset } from '@/lib/signals/analyze';

export interface CaptionContext {
  channel?: string;
  sessionTitle?: string;
  ctaUrl?: string;
  extraHashtags?: string[];
}

export interface CaptionResult {
  caption: string;
  /** Fits Twitch's 100-character clip title. */
  title: string;
  hashtags: string[];
}

const TITLE_LIMIT = 100;
const CAPTION_LIMIT = 420;

function trimTo(value: string, limit: number): string {
  const clean = value.trim();
  if (clean.length <= limit) return clean;
  return `${clean.slice(0, limit - 1).trimEnd()}…`;
}

/**
 * Build a caption from what actually happened in chat.
 *
 * No language model is involved: the hook is the loudest emote, the quote is a
 * real message from the moment, and every number comes from the signal report.
 * That means the caption can always be traced back to the data behind it.
 */
export function buildCaption(moment: Moment, context: CaptionContext = {}): CaptionResult {
  const seconds = Math.max(1, Math.round((moment.endMs - moment.startMs) / 1000));
  const topEmote = moment.topEmotes[0];
  const quote = moment.topMessages[0];
  const channel = context.channel?.replace(/^@/, '');

  const hook = topEmote
    ? `${topEmote.name} ×${topEmote.count} in ${seconds}s`
    : `chat went from quiet to ${moment.messages} messages in ${seconds}s`;

  const stats = `${moment.uniqueChatters} chatters · ${moment.trendScore}/100 momentum`;
  const quoteLine = quote ? `"${trimTo(quote.text, 120)}" — ${quote.user}` : '';
  const place = channel ? `twitch.tv/${channel}` : '';

  const parts = [hook, stats, quoteLine, place].filter(Boolean);
  const base = parts.join('\n');
  const withCta = context.ctaUrl ? `${base}\n${context.ctaUrl}` : base;

  const hashtags = buildHashtags(moment, context);
  const caption = trimTo(`${withCta}\n\n${hashtags.join(' ')}`, CAPTION_LIMIT);

  const titleSource = topEmote
    ? `${topEmote.name} moment · ${formatOffset(moment.startMs)}`
    : `Chat peak · ${formatOffset(moment.startMs)}`;
  const title = trimTo(
    context.sessionTitle ? `${context.sessionTitle} — ${titleSource}` : titleSource,
    TITLE_LIMIT,
  );

  return { caption, title, hashtags };
}

export function buildHashtags(moment: Moment, context: CaptionContext = {}): string[] {
  const tags = new Set<string>(['#twitch', '#twitchclips', '#stream']);
  const channel = context.channel?.replace(/^@/, '').replace(/[^a-zA-Z0-9_]/g, '');
  if (channel) tags.add(`#${channel.toLowerCase()}`);
  for (const tag of context.extraHashtags ?? []) {
    const clean = tag.trim().replace(/^#/, '').replace(/[^a-zA-Z0-9_]/g, '');
    if (clean) tags.add(`#${clean}`);
  }
  const emote = moment.topEmotes[0]?.name.replace(/[^a-zA-Z0-9]/g, '');
  if (emote && emote.length <= 18) tags.add(`#${emote.toLowerCase()}`);
  return [...tags].slice(0, 5);
}
