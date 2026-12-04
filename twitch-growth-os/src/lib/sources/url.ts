import type { VideoSource, VideoSourceKind } from '@/types/twitch-growth';
import { twitchTimeParam } from '@/lib/signals/analyze';

export interface ParsedLink {
  kind: VideoSourceKind;
  externalId: string | null;
  /** Normalised absolute URL. */
  url: string;
}

const YOUTUBE_PATTERNS = [
  /youtu\.be\/([\w-]{6,})/i,
  /youtube\.com\/(?:watch\?(?:.*&)?v=|embed\/|shorts\/|live\/|v\/)([\w-]{6,})/i,
  /youtube\.com\/clip\/([\w-]{6,})/i,
];

const DIRECT_EXTENSION = /\.(mp4|webm|ogg|ogv|mov|m4v|mkv|avi|m3u8)(?:[?#]|$)/i;

/** Add a scheme when the user pasted `youtube.com/...` without one. */
export function normaliseUrl(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed) return '';
  if (/^[a-z][a-z0-9+.-]*:/i.test(trimmed)) return trimmed;
  return `https://${trimmed}`;
}

export function parseVideoLink(raw: string): ParsedLink | null {
  const normalised = normaliseUrl(raw);
  if (!normalised) return null;

  let url: URL;
  try {
    url = new URL(normalised);
  } catch {
    return null;
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') return null;

  for (const pattern of YOUTUBE_PATTERNS) {
    const match = pattern.exec(url.href);
    if (match) return { kind: 'youtube', externalId: match[1], url: url.href };
  }

  const vod = /\/videos\/(\d+)/.exec(url.pathname);
  if (url.hostname.endsWith('twitch.tv') && vod) {
    return { kind: 'twitch-vod', externalId: vod[1], url: url.href };
  }

  if (url.hostname === 'clips.twitch.tv' || /\/clip\//.test(url.pathname)) {
    const slug = url.hostname === 'clips.twitch.tv' ? url.pathname.slice(1) : url.pathname.split('/').pop();
    return { kind: 'twitch-clip', externalId: slug || null, url: url.href };
  }

  const vimeo = /vimeo\.com\/(\d+)/.exec(url.href);
  if (vimeo) return { kind: 'vimeo', externalId: vimeo[1], url: url.href };

  if (DIRECT_EXTENSION.test(url.pathname) || DIRECT_EXTENSION.test(url.href)) {
    return { kind: 'direct', externalId: null, url: url.href };
  }

  if (url.hostname.endsWith('twitch.tv')) {
    return { kind: 'other', externalId: null, url: url.href };
  }

  return { kind: 'other', externalId: null, url: url.href };
}

export function sourceKindLabel(kind: VideoSourceKind): string {
  switch (kind) {
    case 'youtube':
      return 'YouTube';
    case 'twitch-vod':
      return 'Twitch VOD';
    case 'twitch-clip':
      return 'Twitch clip';
    case 'vimeo':
      return 'Vimeo';
    case 'direct':
      return 'Video file URL';
    case 'file':
      return 'Local file';
    default:
      return 'Link';
  }
}

export function youtubeThumbnail(id: string, quality: 'hq' | 'max' = 'hq'): string {
  return `https://img.youtube.com/vi/${id}/${quality}default.jpg`;
}

/**
 * Deep link to the exact second in the source, or null when the source cannot
 * carry a timestamp (local files are seeked in the in-app player instead).
 */
export function timestampUrl(source: VideoSource, offsetMs: number): string | null {
  const seconds = Math.max(0, Math.round(offsetMs / 1000));

  if (source.kind === 'youtube' && source.externalId) {
    return `https://www.youtube.com/watch?v=${source.externalId}&t=${seconds}s`;
  }
  if (source.kind === 'twitch-vod' && source.externalId) {
    return `https://www.twitch.tv/videos/${source.externalId}?t=${twitchTimeParam(offsetMs)}`;
  }
  if (source.kind === 'vimeo' && source.externalId) {
    return `https://vimeo.com/${source.externalId}#t=${seconds}s`;
  }
  if (source.kind === 'direct' && source.url) {
    return `${source.url}#t=${seconds}`;
  }
  if (source.kind === 'other' && source.url) {
    return source.url;
  }
  return null;
}

/** Embeddable player URL, or null when the site refuses to be framed. */
export function embedUrl(source: VideoSource, startMs = 0): string | null {
  const seconds = Math.max(0, Math.round(startMs / 1000));

  if (source.kind === 'youtube' && source.externalId) {
    return `https://www.youtube.com/embed/${source.externalId}?start=${seconds}&rel=0`;
  }
  if (source.kind === 'vimeo' && source.externalId) {
    return `https://player.vimeo.com/video/${source.externalId}#t=${seconds}s`;
  }
  if (source.kind === 'twitch-vod' && source.externalId) {
    const parent = typeof window === 'undefined' ? 'localhost' : window.location.hostname;
    return `https://player.twitch.tv/?video=${source.externalId}&parent=${parent}&autoplay=false&time=${twitchTimeParam(startMs)}`;
  }
  if (source.kind === 'direct' && source.url) {
    return source.url;
  }
  return null;
}

/** "2019-04-30T14:20:00Z" -> "30 Apr 2019" (local agnostic, stable). */
export function formatAdded(ms: number): string {
  return new Date(ms).toLocaleDateString(undefined, {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
  });
}

export function formatDuration(seconds: number | null): string {
  if (!seconds || seconds <= 0) return '—';
  const total = Math.round(seconds);
  const hours = Math.floor(total / 3600);
  const minutes = Math.floor((total % 3600) / 60);
  const secs = total % 60;
  return hours > 0
    ? `${hours}:${String(minutes).padStart(2, '0')}:${String(secs).padStart(2, '0')}`
    : `${minutes}:${String(secs).padStart(2, '0')}`;
}

export function formatBytes(bytes: number | null): string {
  if (!bytes || bytes <= 0) return '—';
  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  let value = bytes;
  let unit = 0;
  while (value >= 1024 && unit < units.length - 1) {
    value /= 1024;
    unit += 1;
  }
  return `${value.toFixed(value >= 10 || unit === 0 ? 0 : 1)} ${units[unit]}`;
}
