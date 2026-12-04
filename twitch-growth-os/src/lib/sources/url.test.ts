import { describe, expect, it } from 'vitest';
import {
  embedUrl,
  formatBytes,
  formatDuration,
  parseVideoLink,
  timestampUrl,
} from './url';
import { parseIsoDuration } from '@/lib/youtube/api';
import type { VideoSource } from '@/types/twitch-growth';

function source(overrides: Partial<VideoSource>): VideoSource {
  return {
    id: 's1',
    kind: 'youtube',
    title: 'Test',
    url: null,
    externalId: null,
    fileName: null,
    fileSize: null,
    durationS: null,
    width: null,
    height: null,
    thumbnailUrl: null,
    addedAt: 0,
    notes: '',
    hasLocalFile: false,
    liveChatId: null,
    ...overrides,
  };
}

describe('parseVideoLink', () => {
  it('reads a watch link with extra query params', () => {
    const parsed = parseVideoLink('https://www.youtube.com/watch?v=dQw4w9WgXcQ&list=PL123&t=42s');
    expect(parsed).toMatchObject({ kind: 'youtube', externalId: 'dQw4w9WgXcQ' });
  });

  it('reads youtu.be, shorts, embed and live links', () => {
    expect(parseVideoLink('https://youtu.be/dQw4w9WgXcQ')?.externalId).toBe('dQw4w9WgXcQ');
    expect(parseVideoLink('https://www.youtube.com/shorts/abc123XYZ')?.externalId).toBe('abc123XYZ');
    expect(parseVideoLink('https://www.youtube.com/embed/abc123XYZ')?.externalId).toBe('abc123XYZ');
    expect(parseVideoLink('https://www.youtube.com/live/abc123XYZ')?.externalId).toBe('abc123XYZ');
  });

  it('adds a missing scheme', () => {
    expect(parseVideoLink('youtube.com/watch?v=abc123XYZ')?.kind).toBe('youtube');
  });

  it('recognises Twitch VODs and clips', () => {
    expect(parseVideoLink('https://www.twitch.tv/videos/123456789')).toMatchObject({
      kind: 'twitch-vod',
      externalId: '123456789',
    });
    expect(parseVideoLink('https://clips.twitch.tv/FancySlug-abc123')).toMatchObject({
      kind: 'twitch-clip',
      externalId: 'FancySlug-abc123',
    });
  });

  it('recognises Vimeo and direct video files', () => {
    expect(parseVideoLink('https://vimeo.com/76979871')).toMatchObject({
      kind: 'vimeo',
      externalId: '76979871',
    });
    expect(parseVideoLink('https://cdn.example.com/replay.mp4?token=1')?.kind).toBe('direct');
    expect(parseVideoLink('https://cdn.example.com/clip.webm')?.kind).toBe('direct');
  });

  it('keeps unknown sites as generic links', () => {
    const parsed = parseVideoLink('https://example.com/blog/my-video');
    expect(parsed).toMatchObject({ kind: 'other', url: 'https://example.com/blog/my-video' });
  });

  it('rejects empty and non-http input', () => {
    expect(parseVideoLink('')).toBeNull();
    expect(parseVideoLink('   ')).toBeNull();
    expect(parseVideoLink('javascript:alert(1)')).toBeNull();
    expect(parseVideoLink('ftp://example.com/a.mp4')).toBeNull();
  });
});

describe('timestampUrl', () => {
  it('deep links YouTube at the exact second', () => {
    expect(timestampUrl(source({ externalId: 'abc123XYZ' }), 90_400)).toBe(
      'https://www.youtube.com/watch?v=abc123XYZ&t=90s',
    );
  });

  it('uses Twitch time params for VODs', () => {
    expect(timestampUrl(source({ kind: 'twitch-vod', externalId: '123' }), 3_723_000)).toBe(
      'https://www.twitch.tv/videos/123?t=1h2m3s',
    );
  });

  it('returns null for local files and links without ids', () => {
    expect(timestampUrl(source({ kind: 'file' }), 1000)).toBeNull();
    expect(timestampUrl(source({ kind: 'youtube', externalId: null }), 1000)).toBeNull();
  });
});

describe('embedUrl', () => {
  it('embeds YouTube with a start offset', () => {
    expect(embedUrl(source({ externalId: 'abc123XYZ' }), 12_500)).toBe(
      'https://www.youtube.com/embed/abc123XYZ?start=13&rel=0',
    );
  });

  it('does not try to frame unknown sites', () => {
    expect(embedUrl(source({ kind: 'other', url: 'https://example.com/x' }))).toBeNull();
  });
});

describe('parseIsoDuration', () => {
  it('parses hours, minutes and seconds', () => {
    expect(parseIsoDuration('PT1H2M3S')).toBe(3723);
    expect(parseIsoDuration('PT45S')).toBe(45);
    expect(parseIsoDuration('P1DT1S')).toBe(86_401);
  });

  it('returns null for junk', () => {
    expect(parseIsoDuration('nope')).toBeNull();
    expect(parseIsoDuration('')).toBeNull();
  });
});

describe('formatters', () => {
  it('formats durations and bytes', () => {
    expect(formatDuration(59)).toBe('0:59');
    expect(formatDuration(3723)).toBe('1:02:03');
    expect(formatDuration(null)).toBe('—');
    expect(formatBytes(1536)).toBe('1.5 KB');
    expect(formatBytes(0)).toBe('—');
  });
});
