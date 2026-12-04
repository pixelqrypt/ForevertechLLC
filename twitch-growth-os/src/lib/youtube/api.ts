import type { YouTubeCredentials, YouTubeVideo } from '@/types/twitch-growth';
import type { RawChatMessage } from '@/lib/twitch/chat';
import { extractEmotes } from '@/lib/signals/sentiment';

/**
 * YouTube Data API v3 client.
 *
 * Calls go through this site's `/api/youtube` proxy. Metadata only needs a
 * public API key; live chat and "my broadcast" need an OAuth token with
 * `youtube.readonly`, because Google will not hand out live chat otherwise.
 */
const PROXY = '/api/youtube';

export class YouTubeError extends Error {
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message);
    this.name = 'YouTubeError';
  }
}

interface Auth {
  apiKey?: string;
  accessToken?: string;
}

async function yt<T>(
  path: string,
  params: Record<string, string | number | undefined>,
  auth: Auth,
): Promise<T> {
  const query = new URLSearchParams({ path });
  if (auth.apiKey) query.set('key', auth.apiKey);
  for (const [key, value] of Object.entries(params)) {
    if (value !== undefined && value !== '') query.set(key, String(value));
  }

  const headers: Record<string, string> = { Accept: 'application/json' };
  if (auth.accessToken) headers.Authorization = `Bearer ${auth.accessToken}`;

  let response: Response;
  try {
    response = await fetch(`${PROXY}?${query.toString()}`, { headers });
  } catch {
    throw new YouTubeError('Could not reach the YouTube proxy. Is the site served with its /api route?', 0);
  }

  const text = await response.text();
  let payload: unknown = null;
  try {
    payload = text ? JSON.parse(text) : null;
  } catch {
    payload = null;
  }

  if (!response.ok) {
    const detail =
      payload && typeof payload === 'object' && 'error' in payload
        ? describeError(payload as { error: unknown })
        : text.slice(0, 200) || response.statusText;
    throw new YouTubeError(mapError(response.status, detail), response.status);
  }

  return payload as T;
}

function describeError(payload: { error: unknown }): string {
  const error = payload.error;
  if (error && typeof error === 'object' && 'message' in error) {
    return String((error as { message: unknown }).message);
  }
  return 'YouTube rejected the request.';
}

function mapError(status: number, detail: string): string {
  if (status === 401) return `YouTube rejected the token (401). ${detail}`;
  if (status === 403) {
    return `YouTube refused the request (403). The API key may not allow this API, the token may lack youtube.readonly, or the quota is exhausted. ${detail}`;
  }
  if (status === 404) return `Not found on YouTube. ${detail}`;
  return `${detail} (${status})`;
}

/** ISO-8601 duration ("PT1H2M3S") to seconds. */
export function parseIsoDuration(value: string): number | null {
  const match = /^P(?:(\d+)D)?(?:T(?:(\d+)H)?(?:(\d+)M)?(?:(\d+(?:\.\d+)?)S)?)?$/.exec(value.trim());
  if (!match) return null;
  const days = Number(match[1] ?? 0);
  const hours = Number(match[2] ?? 0);
  const minutes = Number(match[3] ?? 0);
  const seconds = Number(match[4] ?? 0);
  const total = days * 86_400 + hours * 3_600 + minutes * 60 + seconds;
  return Number.isFinite(total) ? total : null;
}

interface RawVideoItem {
  id: string;
  snippet?: {
    title?: string;
    channelTitle?: string;
    description?: string;
    publishedAt?: string;
    liveBroadcastContent?: string;
    thumbnails?: Record<string, { url?: string }>;
  };
  contentDetails?: { duration?: string };
  statistics?: { viewCount?: string };
  liveStreamingDetails?: { activeLiveChatId?: string };
}

export async function fetchVideo(
  videoId: string,
  credentials: YouTubeCredentials,
): Promise<YouTubeVideo | null> {
  const result = await yt<{ items?: RawVideoItem[] }>(
    '/videos',
    {
      part: 'snippet,contentDetails,statistics,liveStreamingDetails',
      id: videoId,
    },
    { apiKey: credentials.apiKey, accessToken: credentials.accessToken },
  );

  const item = result.items?.[0];
  if (!item) return null;

  const thumbnails = item.snippet?.thumbnails ?? {};
  const thumb =
    thumbnails.maxres?.url ?? thumbnails.high?.url ?? thumbnails.medium?.url ?? thumbnails.default?.url ?? null;

  return {
    id: item.id,
    title: item.snippet?.title ?? 'Untitled video',
    channelTitle: item.snippet?.channelTitle ?? '',
    description: item.snippet?.description ?? '',
    durationS: item.contentDetails?.duration ? parseIsoDuration(item.contentDetails.duration) : null,
    thumbnailUrl: thumb,
    viewCount: item.statistics?.viewCount ? Number(item.statistics.viewCount) : null,
    publishedAt: item.snippet?.publishedAt ?? '',
    liveChatId: item.liveStreamingDetails?.activeLiveChatId ?? null,
    isLive: item.snippet?.liveBroadcastContent === 'live',
  };
}

export interface LiveBroadcast {
  liveChatId: string;
  videoId: string;
  title: string;
}

interface RawBroadcast {
  id: string;
  snippet?: { title?: string; liveChatId?: string };
  status?: { lifeCycleStatus?: string };
}

/** The channel's own current broadcast (requires an OAuth token). */
export async function findLiveBroadcast(credentials: YouTubeCredentials): Promise<LiveBroadcast | null> {
  if (!credentials.accessToken) {
    throw new YouTubeError('Live chat needs an OAuth token with youtube.readonly.', 401);
  }

  const result = await yt<{ items?: RawBroadcast[] }>(
    '/liveBroadcasts',
    { part: 'snippet,status', mine: 'true', maxResults: 10 },
    { apiKey: credentials.apiKey, accessToken: credentials.accessToken },
  );

  const live = (result.items ?? []).find(
    (item) => item.snippet?.liveChatId && item.status?.lifeCycleStatus === 'live',
  );
  if (!live?.snippet?.liveChatId) return null;

  return {
    liveChatId: live.snippet.liveChatId,
    videoId: live.id,
    title: live.snippet.title ?? 'Live broadcast',
  };
}

interface RawChatItem {
  id: string;
  snippet?: {
    displayMessage?: string;
    publishedAt?: string;
    type?: string;
  };
  authorDetails?: {
    displayName?: string;
    isChatModerator?: boolean;
    isChatSponsor?: boolean;
    isChatOwner?: boolean;
  };
}

export interface LiveChatPage {
  messages: RawChatMessage[];
  nextPageToken: string | null;
  pollingIntervalMillis: number;
  offlineAt: string | null;
}

/** One page of live chat. The next poll should wait `pollingIntervalMillis`. */
export async function fetchLiveChatPage(
  liveChatId: string,
  credentials: YouTubeCredentials,
  pageToken?: string,
): Promise<LiveChatPage> {
  const result = await yt<{
    items?: RawChatItem[];
    nextPageToken?: string;
    pollingIntervalMillis?: number;
    offlineAt?: string;
  }>(
    '/liveChatMessages',
    {
      liveChatId,
      part: 'snippet,authorDetails',
      maxResults: 200,
      pageToken,
    },
    { apiKey: credentials.apiKey, accessToken: credentials.accessToken },
  );

  const messages: RawChatMessage[] = [];
  for (const item of result.items ?? []) {
    const text = item.snippet?.displayMessage?.trim();
    // Superchats and membership events have no displayMessage; skip them rather
    // than inventing text.
    if (!text) continue;
    const publishedAt = item.snippet?.publishedAt ? Date.parse(item.snippet.publishedAt) : Date.now();
    messages.push({
      at: Number.isFinite(publishedAt) ? publishedAt : Date.now(),
      user: item.authorDetails?.displayName ?? 'viewer',
      text,
      emotes: extractEmotes(text),
      isMod: Boolean(item.authorDetails?.isChatModerator),
      isSub: Boolean(item.authorDetails?.isChatSponsor || item.authorDetails?.isChatOwner),
      color: null,
    });
  }

  return {
    messages,
    nextPageToken: result.nextPageToken ?? null,
    pollingIntervalMillis: Math.min(15_000, Math.max(1_000, result.pollingIntervalMillis ?? 3_000)),
    offlineAt: result.offlineAt ?? null,
  };
}

/**
 * Verify a public API key with the cheapest real request there is.
 * `chart=mostPopular` needs no ids, so nothing is hard-coded to a specific video.
 */
export async function verifyApiKey(apiKey: string): Promise<void> {
  await yt<{ items?: unknown[] }>(
    '/videos',
    { part: 'id', chart: 'mostPopular', maxResults: 1 },
    { apiKey },
  );
}

/** The authenticated channel, for labelling the connection. */
export async function fetchMyChannel(
  credentials: YouTubeCredentials,
): Promise<{ id: string; title: string } | null> {
  if (!credentials.accessToken) return null;
  const result = await yt<{ items?: { id: string; snippet?: { title?: string } }[] }>(
    '/channels',
    { part: 'snippet', mine: 'true' },
    { apiKey: credentials.apiKey, accessToken: credentials.accessToken },
  );
  const item = result.items?.[0];
  return item ? { id: item.id, title: item.snippet?.title ?? 'YouTube channel' } : null;
}

/** Studio's trim editor for a video — YouTube has no public clip/trim API. */
export function studioEditorUrl(videoId: string): string {
  return `https://studio.youtube.com/video/${videoId}/edit`;
}
