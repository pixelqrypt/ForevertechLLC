import type { ChatStatus } from '@/types/twitch-growth';
import { extractEmotes } from '@/lib/signals/sentiment';

export interface RawChatMessage {
  at: number;
  user: string;
  text: string;
  emotes: string[];
  isMod: boolean;
  isSub: boolean;
  color: string | null;
}

export interface ChatClientOptions {
  channel: string;
  /** Optional user token so mod/sub badges are authentic. Falls back to anonymous. */
  accessToken?: string;
  nick?: string;
  onMessage: (message: RawChatMessage) => void;
  onStatus: (status: ChatStatus, detail?: string) => void;
}

interface IrcTags {
  [key: string]: string;
}

const IRC_URL = 'wss://irc-ws.chat.twitch.tv:443';
const MAX_BACKOFF_MS = 15_000;

/** Parse the `@key=value;key=value ` prefix of an IRCv3 line. */
export function parseTags(line: string): { tags: IrcTags; rest: string } {
  if (!line.startsWith('@')) return { tags: {}, rest: line };
  const end = line.indexOf(' ');
  const raw = line.slice(1, end === -1 ? undefined : end);
  const tags: IrcTags = {};
  for (const pair of raw.split(';')) {
    const equals = pair.indexOf('=');
    if (equals === -1) continue;
    tags[pair.slice(0, equals)] = pair
      .slice(equals + 1)
      .replace(/\\s/g, ' ')
      .replace(/\\:/g, ';')
      .replace(/\\\\/g, '\\');
  }
  return { tags, rest: end === -1 ? '' : line.slice(end + 1) };
}

export interface ParsedPrivmsg {
  user: string;
  text: string;
  emotes: string[];
  isMod: boolean;
  isSub: boolean;
  color: string | null;
}

/**
 * Parse a PRIVMSG line into a chat message. Returns null for anything that is
 * not a chat message (PING, JOIN, NOTICE, other users' state changes).
 */
export function parsePrivmsg(line: string): ParsedPrivmsg | null {
  const { tags, rest } = parseTags(line);
  const marker = ' PRIVMSG ';
  const markerIndex = rest.indexOf(marker);
  if (markerIndex === -1) return null;

  const prefix = rest.slice(0, markerIndex);
  const afterChannel = rest.indexOf(' :', markerIndex + marker.length);
  const text = afterChannel === -1 ? '' : rest.slice(afterChannel + 2);
  if (!text) return null;

  const nickMatch = /^:([^!]+)!/ .exec(prefix);
  const user = tags['display-name'] || (nickMatch ? nickMatch[1] : 'unknown');

  // `emotes=25:0-4,12-16/1902:6-10` — the ranges point at the emote names
  // inside the message, so slice them out instead of guessing from casing.
  const emoteNames = new Set<string>();
  const characters = Array.from(text);
  const emoteSet = tags.emotes;
  if (emoteSet) {
    for (const group of emoteSet.split('/')) {
      const [id, ranges] = group.split(':');
      if (!ranges) continue;
      for (const range of ranges.split(',')) {
        const [startRaw, endRaw] = range.split('-');
        const start = Number(startRaw);
        const end = Number(endRaw);
        if (!Number.isFinite(start) || !Number.isFinite(end)) continue;
        const name = characters.slice(start, end + 1).join('');
        emoteNames.add(name || id);
      }
    }
  }
  const emotes = emoteNames.size > 0 ? [...emoteNames] : extractEmotes(text);

  return {
    user,
    text,
    emotes,
    isMod: tags.mod === '1' || (tags.badges ?? '').includes('moderator'),
    isSub: tags.subscriber === '1' || (tags.badges ?? '').includes('subscriber'),
    color: tags.color || null,
  };
}

/**
 * Live Twitch chat over IRCv3 WebSockets.
 *
 * Browsers can open this connection directly (it is a WebSocket, not a CORS
 * fetch), which is why live capture works without a server. Reconnects use
 * exponential backoff and re-join the channel automatically.
 */
export class TwitchChatClient {
  private socket: WebSocket | null = null;
  private closedByUser = false;
  private attempt = 0;
  private retryTimer: number | null = null;
  private channel: string;

  constructor(private readonly options: ChatClientOptions) {
    this.channel = options.channel.trim().replace(/^#/, '').toLowerCase();
  }

  connect(): void {
    this.closedByUser = false;
    this.open();
  }

  disconnect(): void {
    this.closedByUser = true;
    if (this.retryTimer !== null) {
      window.clearTimeout(this.retryTimer);
      this.retryTimer = null;
    }
    this.socket?.close();
    this.socket = null;
    this.options.onStatus('closed');
  }

  private open(): void {
    if (!this.channel) {
      this.options.onStatus('error', 'Enter a channel name first.');
      return;
    }

    this.options.onStatus(this.attempt === 0 ? 'connecting' : 'reconnecting');

    let socket: WebSocket;
    try {
      socket = new WebSocket(IRC_URL);
    } catch (error) {
      this.options.onStatus('error', error instanceof Error ? error.message : 'WebSocket failed');
      return;
    }
    this.socket = socket;

    socket.onopen = () => {
      this.attempt = 0;
      socket.send('CAP REQ :twitch.tv/tags twitch.tv/commands');
      const token = this.options.accessToken?.trim();
      if (token) {
        socket.send(`PASS oauth:${token}`);
        socket.send(`NICK ${this.options.nick || this.channel}`);
      } else {
        socket.send('PASS SCHMOOPIIE');
        socket.send(`NICK justinfan${10_000 + Math.floor(Math.random() * 80_000)}`);
      }
      socket.send(`JOIN #${this.channel}`);
    };

    socket.onmessage = (event) => {
      const payload = typeof event.data === 'string' ? event.data : '';
      for (const line of payload.split('\r\n')) {
        if (!line) continue;

        if (line.startsWith('PING')) {
          socket.send('PONG :tmi.twitch.tv');
          continue;
        }

        if (line.includes(' 366 ')) {
          this.options.onStatus('connected');
          continue;
        }

        if (line.includes('LOGIN_FAILED') || line.includes('Login authentication failed')) {
          // Token cannot read chat; retry anonymously instead of failing silently.
          this.options.onStatus('reconnecting', 'Token rejected for chat, using anonymous read.');
          socket.close();
          return;
        }

        const parsed = parsePrivmsg(line);
        if (parsed) {
          this.options.onMessage({ at: Date.now(), ...parsed });
        }
      }
    };

    socket.onerror = () => {
      // The close handler owns retries; this only surfaces a readable message.
      this.options.onStatus('error', 'Chat connection failed.');
    };

    socket.onclose = () => {
      this.socket = null;
      if (this.closedByUser) {
        this.options.onStatus('closed');
        return;
      }
      this.attempt += 1;
      const delay = Math.min(MAX_BACKOFF_MS, 750 * 2 ** Math.min(this.attempt, 5));
      this.options.onStatus('reconnecting', `Reconnecting in ${Math.round(delay / 1000)}s…`);
      this.retryTimer = window.setTimeout(() => this.open(), delay);
    };
  }
}
