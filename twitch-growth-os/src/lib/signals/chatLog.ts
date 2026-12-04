import type { ChatMessage } from '@/types/twitch-growth';
import { extractEmotes } from './sentiment';

export interface ParsedChatLog {
  messages: ChatMessage[];
  /** True when the log had no timestamps and timing was inferred from line order. */
  estimatedTiming: boolean;
  skipped: number;
  users: number;
}

const TIMESTAMPED =
  /^\s*\[?(\d{1,2}):(\d{2})(?::(\d{2}))?\]?\s+([A-Za-z0-9_]{1,30})\s*:\s*([\s\S]*)$/;
const PLAIN = /^\s*([A-Za-z0-9_]{1,30})\s*:\s*([\s\S]*)$/;

/** Assumed spacing when a log has no timestamps at all. */
const ASSUMED_SPACING_MS = 1_500;

function makeMessage(
  user: string,
  text: string,
  offsetMs: number,
  index: number,
): ChatMessage {
  return {
    id: `import-${index}-${Math.round(offsetMs)}`,
    at: Date.now() - offsetMs,
    offsetMs,
    user,
    text,
    emotes: extractEmotes(text),
    isMod: false,
    isSub: false,
    color: null,
  };
}

/**
 * Parse a pasted or uploaded chat log.
 *
 * Supported shapes:
 *  - `[12:03:44] username: message`  (most IRC/export formats)
 *  - `12:03:44 username: message`
 *  - `username: message`             (timing then inferred from line order)
 *  - a JSON array of `{ user, text, at | time | offsetMs }`
 *
 * Nothing is invented: if a log carries no timestamps the result is flagged as
 * `estimatedTiming` so the UI can say so instead of pretending to know.
 */
export function parseChatLog(raw: string, fallbackStart = 0): ParsedChatLog {
  const trimmed = raw.trim();
  if (!trimmed) {
    return { messages: [], estimatedTiming: false, skipped: 0, users: 0 };
  }

  // A log line can also start with '[' (`[10:00:05] user: text`), so only
  // treat the payload as JSON when it actually looks like an object array.
  if (trimmed.startsWith('{') || /^\[\s*[{?"]/.test(trimmed)) {
    const json = parseJson(trimmed);
    if (json) return json;
  }

  const lines = trimmed.split(/\r?\n/);
  const parsed: { user: string; text: string; seconds?: number }[] = [];
  let skipped = 0;

  for (const line of lines) {
    if (!line.trim()) continue;

    const stamped = TIMESTAMPED.exec(line);
    if (stamped) {
      const hours = Number(stamped[1]);
      const minutes = Number(stamped[2]);
      const seconds = stamped[3] ? Number(stamped[3]) : 0;
      parsed.push({
        user: stamped[4],
        text: stamped[5].trim(),
        seconds: hours * 3600 + minutes * 60 + seconds,
      });
      continue;
    }

    const plain = PLAIN.exec(line);
    if (plain) {
      parsed.push({ user: plain[1], text: plain[2].trim() });
      continue;
    }

    skipped += 1;
  }

  const anyTimestamp = parsed.some((line) => line.seconds !== undefined);
  const messages: ChatMessage[] = [];
  let previous = fallbackStart;
  let dayOffset = 0;

  parsed.forEach((line, index) => {
    let offsetMs: number;
    if (line.seconds !== undefined) {
      let ms = line.seconds * 1000;
      if (ms < previous % 86_400_000) dayOffset += 86_400_000;
      ms += dayOffset;
      offsetMs = ms;
      previous = ms;
    } else {
      offsetMs = previous + (index === 0 ? 0 : ASSUMED_SPACING_MS);
      previous = offsetMs;
    }
    messages.push(makeMessage(line.user, line.text, offsetMs, index));
  });

  // Re-base so the first message sits at zero.
  const first = messages.length > 0 ? messages[0].offsetMs : 0;
  for (const message of messages) message.offsetMs -= first;

  return {
    messages,
    estimatedTiming: !anyTimestamp,
    skipped,
    users: new Set(messages.map((message) => message.user)).size,
  };
}

function parseJson(raw: string): ParsedChatLog | null {
  let data: unknown;
  try {
    data = JSON.parse(raw);
  } catch {
    return null;
  }

  const rows = Array.isArray(data) ? data : [data];
  const messages: ChatMessage[] = [];
  let skipped = 0;

  rows.forEach((row, index) => {
    if (!row || typeof row !== 'object') {
      skipped += 1;
      return;
    }
    const record = row as Record<string, unknown>;
    const user = String(record.user ?? record.username ?? record.displayName ?? '');
    const text = String(record.text ?? record.message ?? record.body ?? '');
    if (!user || !text) {
      skipped += 1;
      return;
    }

    let offsetMs = Number(record.offsetMs ?? 0);
    if (!Number.isFinite(offsetMs) || offsetMs === 0) {
      const at = record.at ?? record.time ?? record.timestamp;
      if (typeof at === 'number') {
        offsetMs = at;
      } else if (typeof at === 'string') {
        const firstRow = rows[0];
        const firstAt =
          firstRow && typeof firstRow === 'object'
            ? (firstRow as Record<string, unknown>).at
            : undefined;
        const baseMs = typeof firstAt === 'string' ? Date.parse(firstAt) : NaN;
        offsetMs = Date.parse(at) - (Number.isFinite(baseMs) ? baseMs : Date.parse(at));
      }
    }
    if (!Number.isFinite(offsetMs) || offsetMs < 0) offsetMs = index * ASSUMED_SPACING_MS;

    messages.push(makeMessage(user, text, offsetMs, index));
  });

  const first = messages.length > 0 ? messages[0].offsetMs : 0;
  for (const message of messages) message.offsetMs -= first;

  return {
    messages,
    estimatedTiming: !rows.some((row) => {
      if (!row || typeof row !== 'object') return false;
      const record = row as Record<string, unknown>;
      return record.offsetMs !== undefined || record.at !== undefined || record.time !== undefined;
    }),
    skipped,
    users: new Set(messages.map((message) => message.user)).size,
  };
}
