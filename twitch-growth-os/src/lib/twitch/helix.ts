import type {
  TokenValidation,
  TwitchClip,
  TwitchCredentials,
  TwitchStreamInfo,
  TwitchUser,
  TwitchVideo,
} from '@/types/twitch-growth';

/**
 * Helix client.
 *
 * Twitch does not send CORS headers on api.twitch.tv/helix, so a browser cannot
 * call it directly. Requests go to this site's own `/api/twitch` route, which
 * forwards to Helix with the operator's own Client-Id and token. The proxy holds
 * no credentials: every request carries them from this browser and discards them
 * after forwarding.
 */
const PROXY = '/api/twitch';

export class HelixError extends Error {
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message);
    this.name = 'HelixError';
  }
}

interface RequestOptions {
  method?: 'GET' | 'POST';
  query?: Record<string, string | number | undefined>;
  /** `/validate` only needs the bearer token. */
  withClientId?: boolean;
}

async function helix<T>(path: string, credentials: TwitchCredentials, options: RequestOptions = {}): Promise<T> {
  const params = new URLSearchParams({ path });
  for (const [key, value] of Object.entries(options.query ?? {})) {
    if (value !== undefined && value !== '') params.set(key, String(value));
  }

  const headers: Record<string, string> = {
    Authorization: `Bearer ${credentials.accessToken}`,
    Accept: 'application/json',
  };
  if (options.withClientId !== false) headers['Client-Id'] = credentials.clientId;

  let response: Response;
  try {
    response = await fetch(`${PROXY}?${params.toString()}`, {
      method: options.method ?? 'GET',
      headers,
    });
  } catch {
    throw new HelixError('Could not reach the Twitch proxy. Is the site served with its /api route?', 0);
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
      payload && typeof payload === 'object' && 'message' in payload
        ? String((payload as { message: unknown }).message)
        : text.slice(0, 200) || response.statusText;
    throw new HelixError(mapError(response.status, detail), response.status);
  }

  return payload as T;
}

function mapError(status: number, detail: string): string {
  if (status === 401) return `Twitch rejected the token (401). Generate a new one. ${detail}`;
  if (status === 403) return `This token is missing a required scope (403). ${detail}`;
  if (status === 429) return 'Twitch rate limit reached (429). Wait a minute and retry.';
  return `${detail} (${status})`;
}

interface Envelope<T> {
  data: T[];
}

interface RawUser {
  id: string;
  login: string;
  display_name: string;
  profile_image_url: string;
  description: string;
  created_at: string;
}

interface RawStream {
  id: string;
  user_id: string;
  user_login: string;
  user_name: string;
  game_name: string;
  title: string;
  viewer_count: number;
  started_at: string;
  thumbnail_url: string;
  language: string;
}

interface RawVideo {
  id: string;
  title: string;
  url: string;
  created_at: string;
  published_at: string;
  duration: string;
  view_count: number;
  thumbnail_url: string;
  type: string;
}

interface RawClip {
  id: string;
  url: string;
  edit_url: string;
  title: string;
  created_at: string;
  creator_name: string;
  view_count: number;
}

interface RawValidate {
  client_id: string;
  login: string;
  user_id: string;
  scopes: string[];
  expires_in: number;
}

export async function validateToken(credentials: TwitchCredentials): Promise<TokenValidation> {
  const raw = await helix<RawValidate>('/validate', credentials, { withClientId: false });
  return {
    clientId: raw.client_id,
    login: raw.login,
    userId: raw.user_id,
    scopes: raw.scopes ?? [],
    expiresInSeconds: raw.expires_in,
  };
}

export async function getUser(login: string, credentials: TwitchCredentials): Promise<TwitchUser | null> {
  const result = await helix<Envelope<RawUser>>('/users', credentials, { query: { login } });
  const raw = result.data?.[0];
  if (!raw) return null;
  return {
    id: raw.id,
    login: raw.login,
    displayName: raw.display_name,
    profileImageUrl: raw.profile_image_url,
    description: raw.description,
    createdAt: raw.created_at,
  };
}

export async function getStream(login: string, credentials: TwitchCredentials): Promise<TwitchStreamInfo | null> {
  const result = await helix<Envelope<RawStream>>('/streams', credentials, { query: { user_login: login } });
  const raw = result.data?.[0];
  if (!raw) return null;
  return {
    id: raw.id,
    userId: raw.user_id,
    userLogin: raw.user_login,
    userName: raw.user_name,
    gameName: raw.game_name,
    title: raw.title,
    viewerCount: raw.viewer_count,
    startedAt: raw.started_at,
    thumbnailUrl: raw.thumbnail_url,
    language: raw.language,
  };
}

export async function getRecentVideos(
  userId: string,
  credentials: TwitchCredentials,
  first = 10,
): Promise<TwitchVideo[]> {
  const result = await helix<Envelope<RawVideo>>('/videos', credentials, {
    query: { user_id: userId, first, type: 'archive' },
  });
  return (result.data ?? []).map((raw) => ({
    id: raw.id,
    title: raw.title,
    url: raw.url,
    createdAt: raw.created_at,
    publishedAt: raw.published_at,
    duration: raw.duration,
    viewCount: raw.view_count,
    thumbnailUrl: raw.thumbnail_url,
    type: raw.type,
  }));
}

/** Look up one broadcast by id, for a pasted VOD link. */
export async function getVideoById(
  id: string,
  credentials: TwitchCredentials,
): Promise<TwitchVideo | null> {
  const result = await helix<Envelope<RawVideo>>('/videos', credentials, { query: { id } });
  const raw = result.data?.[0];
  if (!raw) return null;
  return {
    id: raw.id,
    title: raw.title,
    url: raw.url,
    createdAt: raw.created_at,
    publishedAt: raw.published_at,
    duration: raw.duration,
    viewCount: raw.view_count,
    thumbnailUrl: raw.thumbnail_url,
    type: raw.type,
  };
}

export async function getTopClips(
  broadcasterId: string,
  credentials: TwitchCredentials,
  first = 10,
): Promise<TwitchClip[]> {
  const result = await helix<Envelope<RawClip>>('/clips', credentials, {
    query: { broadcaster_id: broadcasterId, first },
  });
  return (result.data ?? []).map((raw) => ({
    id: raw.id,
    url: raw.url,
    editUrl: raw.edit_url,
    title: raw.title,
    createdAt: raw.created_at,
    creatorName: raw.creator_name,
    viewCount: raw.view_count,
  }));
}

/**
 * Create a clip of the live broadcast *right now*.
 *
 * Twitch's API can only clip the moment it is called — it cannot reach back to a
 * moment detected an hour ago. `requiresLive` is surfaced in the UI so the action
 * is never offered when it cannot work.
 */
export async function createClip(
  broadcasterId: string,
  credentials: TwitchCredentials,
): Promise<TwitchClip> {
  const result = await helix<Envelope<RawClip>>('/clips', credentials, {
    method: 'POST',
    query: { broadcaster_id: broadcasterId, has_delay: 'false' },
  });
  const raw = result.data?.[0];
  if (!raw) throw new HelixError('Twitch accepted the request but returned no clip.', 200);
  return {
    id: raw.id,
    url: raw.url,
    editUrl: raw.edit_url,
    title: raw.title || '',
    createdAt: raw.created_at || new Date().toISOString(),
    creatorName: raw.creator_name || '',
    viewCount: raw.view_count ?? 0,
  };
}

export function hasScope(credentials: TwitchCredentials | null, scope: string): boolean {
  return Boolean(credentials?.scopes?.includes(scope));
}

/** "3h12m45s" -> seconds. */
export function parseTwitchDuration(duration: string): number {
  const match = /^(?:(\d+)h)?(?:(\d+)m)?(?:(\d+)s)?$/.exec(duration.trim());
  if (!match) return 0;
  return Number(match[1] ?? 0) * 3600 + Number(match[2] ?? 0) * 60 + Number(match[3] ?? 0);
}
