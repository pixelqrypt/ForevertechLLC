import type { KickCredentials, TwitchCredentials, YouTubeCredentials } from '@/types/twitch-growth';
import { fetchMyChannel } from '@/lib/youtube/api';
import { connectGoogle } from './google-oauth';
import { connectKick, type ConnectKickOptions } from './kick-oauth';
import { connectTwitch } from './twitch-oauth';

/**
 * One Google sign-in, used by the top strip and by the destinations card.
 * It keeps the OAuth token, then fills in the channel name when Google answers.
 */
export async function signInWithGoogle(
  options: { selectAccount?: boolean } = {},
): Promise<YouTubeCredentials> {
  const token = await connectGoogle(options);
  const draft: YouTubeCredentials = {
    apiKey: '',
    accessToken: token.accessToken,
    authKind: 'oauth',
    expiresAt: token.expiresAt,
  };
  const channel = await fetchMyChannel(draft).catch(() => null);
  return {
    ...draft,
    channelTitle: channel?.title,
    channelId: channel?.id,
    validatedAt: Date.now(),
  };
}

export function signInWithTwitch(): Promise<TwitchCredentials> {
  return connectTwitch();
}

/** One Kick sign-in, used by the top strip. Returns the channel and token. */
export function signInWithKick(options: ConnectKickOptions = {}): Promise<KickCredentials> {
  return connectKick(options);
}
