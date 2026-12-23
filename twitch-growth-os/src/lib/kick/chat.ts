import type { ChatStatus } from '@/types/twitch-growth';
import type { RawChatMessage } from '@/lib/twitch/chat';
import { extractEmotes } from '@/lib/signals/sentiment';

/**
 * Public Kick chat reader.
 *
 * Kick's website exposes recent chat through its own JSON API. It answers
 * cross-origin reads, so the browser tries Kick directly first and falls back
 * to this site's same-origin /api/kick helper when a network blocks that.
 * Only messages that arrive after connect are captured — no old backlog is
 * replayed as if it were live.
 */

const KICK_ORIGIN = 'https://kick.com/api/v2';
const POLL_MS = 3_000;
const RETRY_MS = 5_000;
const MAX_FAILURES = 5;
const TIMEOUT_MS = 12_000;

export interface KickWireMessage {
  id?: unknown;
  content?: unknown;
  created_at?: unknown;
  type?: unknown;
  sender?: {
    username?: unknown;
    identity?: { color?: unknown; badges_v2?: Array<{ name?: unknown }> } | null;
  } | null;
}

export interface KickChannelInfo {
  channelId: number;
  slug: string;
  chatroomId: number | null;
  live: boolean;
  streamTitle: string;
}

/** Replace `[emote:1153261:xqcLK]` tokens with `:xqcLK:` and list their names. */
export function parseKickContent(content: string): { text: string; emotes: string[] } {
  const names = new Set<string>();
  const text = content
    .replace(/\[emote:\d+:([^\]]+)\]/g, (_match, name: string) => {
      const clean = name.trim();
      if (clean) names.add(clean);
      return clean ? ` :${clean}: ` : ' ';
    })
    .replace(/\s+/g, ' ')
    .trim();
  for (const emote of extractEmotes(text)) names.add(emote);
  return { text, emotes: [...names] };
}

function isModBadge(name: string): boolean {
  const clean = name.toLowerCase();
  return clean.includes('moderator') || clean.includes('broadcaster') || clean.includes('staff');
}

function isSubBadge(name: string): boolean {
  const clean = name.toLowerCase();
  return clean.includes('subscriber') || clean.includes('founder');
}

/** Convert one Kick wire message into the shared chat shape. */
export function parseKickMessage(raw: KickWireMessage, fallbackAt: number): RawChatMessage | null {
  if (!raw || typeof raw !== 'object') return null;
  const type = typeof raw.type === 'string' ? raw.type : 'message';
  if (type !== 'message' && type !== 'reply') return null;

  const username = raw.sender && typeof raw.sender.username === 'string' ? raw.sender.username.trim() : '';
  const content = typeof raw.content === 'string' ? raw.content : '';
  if (!username || !content.trim()) return null;

  const parsedAt = typeof raw.created_at === 'string' ? Date.parse(raw.created_at) : NaN;
  const identity = raw.sender?.identity;
  const badges = Array.isArray(identity?.badges_v2)
    ? identity.badges_v2
        .map((badge) => (typeof badge?.name === 'string' ? badge.name : ''))
        .filter(Boolean)
    : [];

  const parsed = parseKickContent(content);
  return {
    at: Number.isFinite(parsedAt) ? parsedAt : fallbackAt,
    user: username,
    text: parsed.text,
    emotes: parsed.emotes,
    isMod: badges.some(isModBadge),
    isSub: badges.some(isSubBadge),
    color: typeof identity?.color === 'string' && identity.color ? identity.color : null,
  };
}

/**
 * Accept either Kick's raw response or the slim /api/kick helper response.
 * Returns messages oldest first, de-duplicated by id.
 */
export function parseKickMessages(payload: unknown, fallbackAt: number): RawChatMessage[] {
  const root = payload && typeof payload === 'object' ? (payload as Record<string, unknown>) : {};
  const data = root.data && typeof root.data === 'object' ? (root.data as Record<string, unknown>) : root;
  const list = Array.isArray(data.messages) ? data.messages : [];
  const parsed = list
    .map((entry) => parseKickMessage(entry as KickWireMessage, fallbackAt))
    .filter((message): message is RawChatMessage => Boolean(message))
    .sort((a, b) => a.at - b.at);
  const seen = new Set<string>();
  return parsed.filter((message) => {
    if (seen.has(message.text + '\u0000' + message.at + '\u0000' + message.user)) return false;
    seen.add(message.text + '\u0000' + message.at + '\u0000' + message.user);
    return true;
  });
}

async function getJson(url: string, signal: AbortSignal): Promise<unknown | null> {
  const response = await fetch(url, {
    method: 'GET',
    headers: { Accept: 'application/json' },
    signal,
  });
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  return response.json();
}

async function withTimeout<T>(work: (signal: AbortSignal) => Promise<T>): Promise<T> {
  const controller = new AbortController();
  const timer = globalThis.setTimeout(() => controller.abort(), TIMEOUT_MS);
  try {
    return await work(controller.signal);
  } finally {
    globalThis.clearTimeout(timer);
  }
}

function readChannel(payload: unknown, fallbackSlug: string): KickChannelInfo | null {
  if (!payload || typeof payload !== 'object') return null;
  const root = payload as Record<string, unknown>;
  const nested = root.channel && typeof root.channel === 'object' ? (root.channel as Record<string, unknown>) : root;
  const rawId = nested.channelId ?? nested.id;
  const channelId = typeof rawId === 'number' ? rawId : Number(rawId);
  if (!Number.isFinite(channelId) || channelId <= 0) return null;
  const rawChatroom = nested.chatroomId ?? (nested.chatroom as Record<string, unknown> | undefined)?.id;
  const chatroomId = Number(rawChatroom);
  const livestream = nested.livestream as Record<string, unknown> | null | undefined;
  return {
    channelId,
    slug: typeof nested.slug === 'string' && nested.slug ? nested.slug : fallbackSlug,
    chatroomId: Number.isFinite(chatroomId) && chatroomId > 0 ? chatroomId : null,
    live: Boolean(livestream) || nested.live === true,
    streamTitle:
      typeof nested.streamTitle === 'string'
        ? nested.streamTitle
        : typeof livestream?.session_title === 'string'
          ? livestream.session_title
          : '',
  };
}

/** Look up a Kick channel by slug, trying Kick directly then the site helper. */
export async function resolveKickChannel(slug: string): Promise<KickChannelInfo | null> {
  const clean = slug.trim().replace(/^#/, '').replace(/^https?:\/\/(www\.)?kick\.com\//i, '').toLowerCase();
  if (!clean) return null;

  try {
    const direct = await withTimeout((signal) =>
      getJson(`${KICK_ORIGIN}/channels/${encodeURIComponent(clean)}`, signal),
    );
    const info = readChannel(direct, clean);
    if (info) return info;
  } catch {
    // Blocked or offline: try this site's helper below.
  }

  try {
    const proxied = await withTimeout((signal) =>
      getJson(`/api/kick?channel=${encodeURIComponent(clean)}`, signal),
    );
    return readChannel(proxied, clean);
  } catch {
    return null;
  }
}

async function fetchRecentKickMessages(channelId: number): Promise<unknown> {
  try {
    return await withTimeout((signal) =>
      getJson(`${KICK_ORIGIN}/channels/${channelId}/messages`, signal),
    );
  } catch {
    return withTimeout((signal) => getJson(`/api/kick?messages=${channelId}`, signal));
  }
}

export interface KickChatClientOptions {
  channel: string;
  onMessage: (message: RawChatMessage) => void;
  onStatus: (status: ChatStatus, detail?: string) => void;
}

export class KickChatClient {
  private timer: ReturnType<typeof setTimeout> | null = null;
  private closedByUser = false;
  private failures = 0;
  private info: KickChannelInfo | null = null;
  private primed = false;
  private seen = new Set<string>();
  private readonly channel: string;

  constructor(private readonly options: KickChatClientOptions) {
    this.channel = options.channel.trim().replace(/^#/, '').toLowerCase();
  }

  connect(): void {
    this.closedByUser = false;
    this.failures = 0;
    this.primed = false;
    this.seen = new Set();
    this.info = null;
    void this.bootstrap();
  }

  disconnect(): void {
    this.closedByUser = true;
    if (this.timer !== null) {
      clearTimeout(this.timer);
      this.timer = null;
    }
    this.options.onStatus('closed');
  }

  private async bootstrap(): Promise<void> {
    if (!this.channel) {
      this.options.onStatus('error', 'Enter a Kick channel name first.');
      return;
    }
    this.options.onStatus('connecting', `Looking up kick.com/${this.channel}…`);
    try {
      const info = await resolveKickChannel(this.channel);
      if (this.closedByUser) return;
      if (!info) {
        this.options.onStatus(
          'error',
          `Could not read kick.com/${this.channel}. Check the channel name and try again.`,
        );
        return;
      }
      this.info = info;
      await this.poll();
    } catch (error) {
      if (this.closedByUser) return;
      this.options.onStatus(
        'error',
        error instanceof Error && error.message ? error.message : 'Kick chat lookup failed.',
      );
    }
  }

  private async poll(): Promise<void> {
    if (this.closedByUser || !this.info) return;
    try {
      const payload = await fetchRecentKickMessages(this.info.channelId);
      if (this.closedByUser) return;
      this.failures = 0;

      const root = payload && typeof payload === 'object' ? (payload as Record<string, unknown>) : {};
      const data = root.data && typeof root.data === 'object' ? (root.data as Record<string, unknown>) : root;
      const list = Array.isArray(data.messages) ? data.messages : [];
      const fresh: RawChatMessage[] = [];

      if (!this.primed) {
        // First poll marks what was already there as seen, so old chat is not
        // replayed as live. New messages only arrive from the next poll onward.
        for (const item of list) {
          const entry = item as KickWireMessage;
          if (entry && typeof entry.id === 'string') this.seen.add(entry.id);
        }
        this.primed = true;
      } else {
        // Kick lists newest first; walk backwards so new lines are handled in order.
        for (let index = list.length - 1; index >= 0; index -= 1) {
          const entry = list[index] as KickWireMessage;
          const id = entry && typeof entry.id === 'string' ? entry.id : '';
          if (!id || this.seen.has(id)) continue;
          this.seen.add(id);
          if (this.seen.size > 2_000) {
            const trimmed = [...this.seen].slice(-1_500);
            this.seen = new Set(trimmed);
          }
          const message = parseKickMessage(entry, Date.now());
          if (message) fresh.push(message);
        }
      }

      for (const message of fresh) this.options.onMessage(message);
      this.options.onStatus(
        'connected',
        this.info.live
          ? `Kick chat · waiting for new messages, polling every ${POLL_MS / 1000}s`
          : 'Kick channel is offline · waiting for chat, polling every 3s',
      );
      this.schedule(POLL_MS);
    } catch (error) {
      if (this.closedByUser) return;
      this.failures += 1;
      const detail =
        error instanceof Error && error.message ? error.message : 'Kick chat request failed.';
      if (this.failures >= MAX_FAILURES) {
        this.options.onStatus('error', detail);
        return;
      }
      this.options.onStatus('reconnecting', `${detail} Retrying…`);
      this.schedule(RETRY_MS);
    }
  }

  private schedule(delay: number): void {
    if (this.timer !== null) clearTimeout(this.timer);
    this.timer = setTimeout(() => {
      this.timer = null;
      void this.poll();
    }, delay);
  }
}
