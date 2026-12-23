import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Copy,
  ExternalLink,
  Loader2,
  MessageSquare,
  Pause,
  Play,
  Plus,
  Radio,
  Trash2,
  Twitch,
  X,
  Youtube,
} from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { toast } from 'sonner';
import { TwitchChatClient } from '@/lib/twitch/chat';
import { KickChatClient } from '@/lib/kick/chat';
import { fetchLiveChatPage, findLiveBroadcast, YouTubeError } from '@/lib/youtube/api';
import { uid, useLocalStorage } from '@/lib/storage';
import type { ChatStatus, YouTubeCredentials } from '@/types/twitch-growth';
import { RealityNote } from '../shared/shared';

type FeedPlatform = 'twitch' | 'kick' | 'youtube';

interface SavedChannel {
  id: string;
  platform: 'twitch' | 'kick';
  name: string;
}

interface FeedChannel {
  id: string;
  platform: FeedPlatform;
  name: string;
  label: string;
  url?: string;
}

interface FeedMessage {
  id: string;
  platform: FeedPlatform;
  channelId: string;
  channelName: string;
  user: string;
  text: string;
  at: number;
  color: string | null;
}

interface ChannelStatus {
  status: ChatStatus;
  detail: string;
}

/** How many channels can be watched at once; enough for a multi-stream, small enough to stay smooth. */
const MAX_CHANNELS = 8;
/** Newest lines kept in the browser view; older ones drop off. */
const MAX_FEED_MESSAGES = 300;
/** Messages are batched so busy chats do not redraw on every single line. */
const FLUSH_MS = 250;

function platformLabel(platform: FeedPlatform): string {
  return platform === 'twitch' ? 'Twitch' : platform === 'kick' ? 'Kick' : 'YouTube';
}

function statusDot(status: ChatStatus | undefined): string {
  if (status === 'connected') return 'bg-emerald-500';
  if (status === 'error') return 'bg-red-500';
  if (status === 'connecting' || status === 'reconnecting') return 'bg-amber-500';
  return 'bg-muted-foreground/40';
}

function normaliseChannel(platform: 'twitch' | 'kick', raw: string): string {
  const trimmed = raw.trim();
  if (platform === 'kick') {
    return trimmed
      .replace(/^#/, '')
      .replace(/^https?:\/\/(www\.)?kick\.com\//i, '')
      .split(/[/?#]/)[0]
      .replace(/\/+$/, '')
      .toLowerCase();
  }
  return trimmed
    .replace(/^#/, '')
    .replace(/^https?:\/\/(www\.)?twitch\.tv\//i, '')
    .split(/[/?#]/)[0]
    .replace(/\/+$/, '')
    .toLowerCase();
}

function channelUrl(channel: FeedChannel | undefined): string | null {
  if (!channel) return null;
  if (channel.url) return channel.url;
  if (channel.platform === 'twitch') return `https://www.twitch.tv/${channel.name}`;
  if (channel.platform === 'kick') return `https://kick.com/${channel.name}`;
  return null;
}

/**
 * All channels live feed.
 *
 * One read-only feed for several channels at the same time: Twitch over its
 * public IRC (anonymous, no sign-in), Kick through its public recent-chat API
 * (no sign-in), and the connected account's YouTube live chat. Messages stay
 * in this browser. Sending chat is not included because each platform needs a
 * separate write permission for it.
 */
export function AllChannelsFeed({
  youtubeCredentials,
}: {
  youtubeCredentials: YouTubeCredentials | null;
}) {
  const [saved, setSaved] = useLocalStorage<SavedChannel[]>('tgos.feed.channels.v1', []);
  const initialSavedRef = useRef(saved);
  const [ytChannel, setYtChannel] = useState<FeedChannel | null>(null);
  const [platform, setPlatform] = useState<'twitch' | 'kick'>('twitch');
  const [input, setInput] = useState('');
  const [selected, setSelected] = useState<string>('all');
  const [paused, setPaused] = useState(false);
  const [ytBusy, setYtBusy] = useState(false);
  const [statuses, setStatuses] = useState<Record<string, ChannelStatus>>({});
  const [messages, setMessages] = useState<FeedMessage[]>([]);

  const twitchRefs = useRef(new Map<string, TwitchChatClient>());
  const kickRefs = useRef(new Map<string, KickChatClient>());
  const ytRef = useRef<{
    channelId: string;
    stopped: boolean;
    timer: number | null;
    pageToken?: string;
    failures: number;
  } | null>(null);
  const pendingRef = useRef<FeedMessage[]>([]);
  const mountedRef = useRef(true);
  const pausedRef = useRef(false);
  useEffect(() => {
    pausedRef.current = paused;
  }, [paused]);

  const channels = useMemo<FeedChannel[]>(() => {
    const list: FeedChannel[] = saved.map((channel) => ({
      id: channel.id,
      platform: channel.platform,
      name: channel.name,
      label: channel.name,
    }));
    if (ytChannel) list.push(ytChannel);
    return list;
  }, [saved, ytChannel]);

  const setChannelStatus = useCallback((id: string, status: ChatStatus, detail = '') => {
    if (!mountedRef.current) return;
    setStatuses((previous) => ({ ...previous, [id]: { status, detail } }));
  }, []);

  const queueMessage = useCallback(
    (message: Omit<FeedMessage, 'id'>) => {
      if (pausedRef.current) return;
      const queue = pendingRef.current;
      queue.push({ ...message, id: uid() });
      if (queue.length > 1_000) queue.splice(0, queue.length - 1_000);
    },
    [],
  );

  useEffect(() => {
    const timer = window.setInterval(() => {
      if (pendingRef.current.length === 0) return;
      const batch = pendingRef.current.splice(0);
      setMessages((previous) => {
        const next = [...previous, ...batch];
        return next.length > MAX_FEED_MESSAGES ? next.slice(next.length - MAX_FEED_MESSAGES) : next;
      });
    }, FLUSH_MS);
    return () => window.clearInterval(timer);
  }, []);

  const connectTwitch = useCallback(
    (channel: FeedChannel) => {
      if (twitchRefs.current.has(channel.id)) return;
      setChannelStatus(channel.id, 'connecting', 'Connecting to Twitch IRC…');
      const client = new TwitchChatClient({
        channel: channel.name,
        onStatus: (status, detail) => setChannelStatus(channel.id, status, detail ?? ''),
        onMessage: (raw) =>
          queueMessage({
            platform: 'twitch',
            channelId: channel.id,
            channelName: channel.name,
            user: raw.user,
            text: raw.text,
            at: raw.at,
            color: raw.color ?? null,
          }),
      });
      twitchRefs.current.set(channel.id, client);
      client.connect();
    },
    [queueMessage, setChannelStatus],
  );

  const connectKick = useCallback(
    (channel: FeedChannel) => {
      if (kickRefs.current.has(channel.id)) return;
      setChannelStatus(channel.id, 'connecting', 'Looking up Kick chat…');
      const client = new KickChatClient({
        channel: channel.name,
        onStatus: (status, detail) => setChannelStatus(channel.id, status, detail ?? ''),
        onMessage: (raw) =>
          queueMessage({
            platform: 'kick',
            channelId: channel.id,
            channelName: channel.name,
            user: raw.user,
            text: raw.text,
            at: raw.at,
            color: raw.color ?? null,
          }),
      });
      kickRefs.current.set(channel.id, client);
      client.connect();
    },
    [queueMessage, setChannelStatus],
  );

  const stopYouTube = useCallback(() => {
    const session = ytRef.current;
    if (session) {
      session.stopped = true;
      if (session.timer !== null) window.clearTimeout(session.timer);
      ytRef.current = null;
    }
  }, []);

  const startYouTubePoll = useCallback(
    (channel: FeedChannel, liveChatId: string, credentials: YouTubeCredentials) => {
      const session = {
        channelId: channel.id,
        stopped: false,
        timer: null as number | null,
        pageToken: undefined as string | undefined,
        failures: 0,
      };
      ytRef.current = session;
      setChannelStatus(channel.id, 'connecting', 'Polling YouTube live chat…');

      const poll = async (): Promise<void> => {
        if (session.stopped) return;
        try {
          const page = await fetchLiveChatPage(liveChatId, credentials, session.pageToken);
          if (session.stopped) return;
          session.failures = 0;
          session.pageToken = page.nextPageToken ?? undefined;
          for (const message of page.messages) {
            queueMessage({
              platform: 'youtube',
              channelId: channel.id,
              channelName: channel.label,
              user: message.user,
              text: message.text,
              at: message.at,
              color: null,
            });
          }
          setChannelStatus(
            channel.id,
            'connected',
            page.offlineAt ? 'Broadcast ended — polling stopped.' : 'Live chat connected',
          );
          if (page.offlineAt) {
            session.stopped = true;
            return;
          }
          session.timer = window.setTimeout(() => {
            void poll();
          }, page.pollingIntervalMillis);
        } catch (error) {
          if (session.stopped) return;
          session.failures += 1;
          const message = error instanceof YouTubeError ? error.message : 'YouTube chat request failed.';
          if (session.failures >= 3) {
            setChannelStatus(channel.id, 'error', message);
            session.stopped = true;
            return;
          }
          setChannelStatus(channel.id, 'reconnecting', `${message} Retrying…`);
          session.timer = window.setTimeout(() => {
            void poll();
          }, 5_000);
        }
      };
      void poll();
    },
    [queueMessage, setChannelStatus],
  );

  const disconnectChannel = useCallback(
    (id: string) => {
      const twitch = twitchRefs.current.get(id);
      if (twitch) {
        twitch.disconnect();
        twitchRefs.current.delete(id);
      }
      const kick = kickRefs.current.get(id);
      if (kick) {
        kick.disconnect();
        kickRefs.current.delete(id);
      }
      if (ytRef.current?.channelId === id) stopYouTube();
    },
    [stopYouTube],
  );

  // Restore the saved Twitch and Kick channels when the tab first opens.
  useEffect(() => {
    mountedRef.current = true;
    for (const channel of initialSavedRef.current) {
      const full: FeedChannel = {
        id: channel.id,
        platform: channel.platform,
        name: channel.name,
        label: channel.name,
      };
      if (channel.platform === 'twitch') connectTwitch(full);
      else connectKick(full);
    }
    return () => {
      mountedRef.current = false;
      twitchRefs.current.forEach((client) => client.disconnect());
      twitchRefs.current.clear();
      kickRefs.current.forEach((client) => client.disconnect());
      kickRefs.current.clear();
      stopYouTube();
    };
  }, [connectTwitch, connectKick, stopYouTube]);

  function addChannel() {
    if (!input.trim()) {
      toast.error('Type a channel name first.');
      return;
    }
    const name = normaliseChannel(platform, input);
    const valid = platform === 'twitch' ? /^[a-z0-9_]{1,40}$/ : /^[a-z0-9_-]{1,40}$/;
    if (!name || !valid.test(name)) {
      toast.error(
        platform === 'twitch'
          ? 'That does not look like a Twitch login. Use letters, numbers and underscores.'
          : 'That does not look like a Kick slug. Use letters, numbers, hyphens and underscores.',
      );
      return;
    }
    if (channels.some((channel) => channel.platform === platform && channel.name === name)) {
      toast.info(`${platformLabel(platform)} ${name} is already in the feed.`);
      return;
    }
    if (channels.length >= MAX_CHANNELS) {
      toast.error(`Up to ${MAX_CHANNELS} channels fit in the feed. Remove one first.`);
      return;
    }
    const channel: SavedChannel = { id: `${platform}:${name}`, platform, name };
    setSaved((previous) => [...previous, channel]);
    const full: FeedChannel = { id: channel.id, platform, name, label: name };
    if (platform === 'twitch') connectTwitch(full);
    else connectKick(full);
    setInput('');
    setSelected('all');
    toast.success(`Added ${platformLabel(platform)} ${name}.`);
  }

  async function addYouTube() {
    if (!youtubeCredentials?.accessToken) {
      toast.error('Connect YouTube at the top of the page first.');
      return;
    }
    if (ytChannel) {
      toast.info('Your YouTube live chat is already in the feed.');
      return;
    }
    if (channels.length >= MAX_CHANNELS) {
      toast.error(`Up to ${MAX_CHANNELS} channels fit in the feed. Remove one first.`);
      return;
    }
    setYtBusy(true);
    try {
      const live = await findLiveBroadcast(youtubeCredentials);
      if (!live) {
        toast.error('No live broadcast found on your YouTube channel right now.');
        return;
      }
      const channel: FeedChannel = {
        id: `youtube:${live.liveChatId}`,
        platform: 'youtube',
        name: live.liveChatId,
        label: live.title || 'YouTube live',
        url: `https://www.youtube.com/watch?v=${live.videoId}`,
      };
      setYtChannel(channel);
      startYouTubePoll(channel, live.liveChatId, youtubeCredentials);
      setSelected('all');
      toast.success('Added your YouTube live chat.');
    } catch (error) {
      toast.error(error instanceof YouTubeError ? error.message : 'Could not look up your YouTube broadcast.');
    } finally {
      setYtBusy(false);
    }
  }

  function removeChannel(id: string) {
    disconnectChannel(id);
    if (id.startsWith('youtube:')) {
      setYtChannel(null);
    } else {
      setSaved((previous) => previous.filter((channel) => channel.id !== id));
    }
    setStatuses((previous) => {
      const next = { ...previous };
      delete next[id];
      return next;
    });
    if (selected === id) setSelected('all');
  }

  const visible = useMemo(() => {
    const list = selected === 'all' ? messages : messages.filter((message) => message.channelId === selected);
    return [...list].reverse();
  }, [messages, selected]);

  const connectedCount = channels.filter(
    (channel) => statuses[channel.id]?.status === 'connected',
  ).length;
  const channelById = useMemo(() => new Map(channels.map((channel) => [channel.id, channel])), [channels]);

  async function copyMessage(message: FeedMessage) {
    try {
      await navigator.clipboard.writeText(`${message.user}: ${message.text}`);
      toast.success('Message copied.');
    } catch {
      toast.error('Clipboard is blocked in this browser.');
    }
  }

  return (
    <Card>
      <CardHeader className="pb-3">
        <div className="flex flex-wrap items-start justify-between gap-2">
          <div>
            <CardTitle className="flex items-center gap-2 text-base">
              <MessageSquare className="h-4 w-4" />
              All channels live feed
            </CardTitle>
            <CardDescription>
              Watch Twitch and Kick chat from several channels in one feed. No sign-in is needed for
              Twitch or Kick. Add your YouTube live chat when you are signed in to YouTube.
            </CardDescription>
          </div>
          <Badge variant={connectedCount > 0 ? 'default' : 'outline'} className="gap-1.5">
            <Radio className="h-3 w-3" />
            {connectedCount > 0 ? `${connectedCount} live` : 'Not connected'}
          </Badge>
        </div>
      </CardHeader>
      <CardContent className="space-y-3">
        <div className="flex flex-col gap-2 sm:flex-row">
          <Select
            value={platform}
            onValueChange={(value) => setPlatform(value as 'twitch' | 'kick')}
          >
            <SelectTrigger className="h-10 sm:w-32" aria-label="Feed platform">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="twitch">Twitch</SelectItem>
              <SelectItem value="kick">Kick</SelectItem>
            </SelectContent>
          </Select>
          <Input
            value={input}
            onChange={(event) => setInput(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === 'Enter') addChannel();
            }}
            placeholder={
              platform === 'twitch' ? 'Twitch channel login' : 'Kick channel slug'
            }
            aria-label="Channel to add"
            autoComplete="off"
          />
          <Button onClick={addChannel}>
            <Plus className="h-4 w-4" />
            Add channel
          </Button>
          {youtubeCredentials?.accessToken ? (
            <Button
              variant="outline"
              onClick={() => void addYouTube()}
              disabled={ytBusy || Boolean(ytChannel)}
            >
              {ytBusy ? (
                <Loader2 className="h-4 w-4 animate-spin" />
              ) : (
                <Youtube className="h-4 w-4" />
              )}
              {ytChannel ? 'YouTube added' : 'Add my YouTube live chat'}
            </Button>
          ) : null}
        </div>

        {!youtubeCredentials?.accessToken ? (
          <p className="text-[11px] text-muted-foreground">
            Connect YouTube at the top of the page to add your YouTube live broadcast’s chat.
          </p>
        ) : null}

        {channels.length === 0 ? (
          <RealityNote>
            Add a Twitch login or Kick slug above. The feed starts reading new chat as soon as a
            channel is added. Channels are remembered in this browser.
          </RealityNote>
        ) : (
          <div className="flex flex-wrap items-center gap-1.5">
            <Button
              size="sm"
              variant={selected === 'all' ? 'default' : 'outline'}
              className="h-7 px-2 text-xs"
              onClick={() => setSelected('all')}
            >
              All ({messages.length})
            </Button>
            {channels.map((channel) => {
              const state = statuses[channel.id];
              return (
                <span
                  key={channel.id}
                  className={`inline-flex items-center gap-1 rounded-md border px-1.5 py-1 text-xs ${
                    selected === channel.id ? 'border-primary bg-primary/10' : ''
                  }`}
                  title={state?.detail || state?.status || 'connecting'}
                >
                  <button
                    type="button"
                    className="inline-flex items-center gap-1.5"
                    onClick={() => setSelected(channel.id)}
                  >
                    <span className={`h-1.5 w-1.5 rounded-full ${statusDot(state?.status)}`} />
                    {channel.platform === 'twitch' ? (
                      <Twitch className="h-3 w-3" />
                    ) : channel.platform === 'youtube' ? (
                      <Youtube className="h-3 w-3" />
                    ) : (
                      <MessageSquare className="h-3 w-3" />
                    )}
                    <span>{channel.label}</span>
                  </button>
                  <button
                    type="button"
                    aria-label={`Remove ${channel.label}`}
                    className="rounded p-0.5 text-muted-foreground hover:bg-muted hover:text-foreground"
                    onClick={() => removeChannel(channel.id)}
                  >
                    <X className="h-3 w-3" />
                  </button>
                </span>
              );
            })}
          </div>
        )}

        <div className="flex flex-wrap items-center gap-2">
          <Button
            size="sm"
            variant="outline"
            className="h-7 px-2 text-xs"
            onClick={() => setPaused((current) => !current)}
            disabled={channels.length === 0}
          >
            {paused ? <Play className="h-3 w-3" /> : <Pause className="h-3 w-3" />}
            {paused ? 'Resume feed' : 'Pause feed'}
          </Button>
          <Button
            size="sm"
            variant="ghost"
            className="h-7 px-2 text-xs"
            onClick={() => {
              pendingRef.current = [];
              setMessages([]);
            }}
            disabled={messages.length === 0}
          >
            <Trash2 className="h-3 w-3" />
            Clear
          </Button>
          <span className="text-[11px] text-muted-foreground">
            Newest first · {visible.length} shown of {messages.length} kept.
          </span>
        </div>

        {paused ? (
          <p className="rounded-md border border-amber-500/40 bg-amber-50 px-2.5 py-1.5 text-[11px] text-amber-800">
            Feed paused. New messages are skipped until you press Resume feed.
          </p>
        ) : null}

        <div className="max-h-[360px] overflow-y-auto rounded-md border bg-muted/20">
          {visible.length === 0 ? (
            <p className="px-3 py-6 text-center text-xs text-muted-foreground">
              {channels.length === 0
                ? 'No channels added yet.'
                : selected === 'all'
                  ? 'Waiting for new messages. Twitch arrives at once; Kick checks every few seconds.'
                  : 'No messages from this channel yet.'}
            </p>
          ) : (
            <ul className="divide-y">
              {visible.map((message) => {
                const url = channelUrl(channelById.get(message.channelId));
                return (
                  <li key={message.id} className="group flex items-start gap-2 px-3 py-1.5 text-xs">
                    <span className="mt-0.5 w-14 shrink-0 tabular-nums text-muted-foreground">
                      {new Date(message.at).toLocaleTimeString([], { hour12: false })}
                    </span>
                    <Badge
                      variant="outline"
                      className="shrink-0 px-1 py-0 text-[10px] uppercase"
                    >
                      {message.platform}
                    </Badge>
                    <span className="min-w-0 flex-1 break-words">
                      <span
                        className="font-semibold"
                        style={message.color ? { color: message.color } : undefined}
                      >
                        {message.user}
                      </span>
                      <span className="text-muted-foreground">: </span>
                      {message.text}
                    </span>
                    <span className="flex shrink-0 items-center gap-0.5 opacity-0 transition group-hover:opacity-100 focus-within:opacity-100">
                      <button
                        type="button"
                        aria-label={`Copy message from ${message.user}`}
                        title="Copy message"
                        className="rounded p-1 text-muted-foreground hover:bg-muted hover:text-foreground"
                        onClick={() => void copyMessage(message)}
                      >
                        <Copy className="h-3 w-3" />
                      </button>
                      {url ? (
                        <a
                          href={url}
                          target="_blank"
                          rel="noreferrer noopener"
                          aria-label="Open channel"
                          title="Open channel"
                          className="rounded p-1 text-muted-foreground hover:bg-muted hover:text-foreground"
                        >
                          <ExternalLink className="h-3 w-3" />
                        </a>
                      ) : null}
                    </span>
                  </li>
                );
              })}
            </ul>
          )}
        </div>

        <p className="text-[11px] text-muted-foreground">
          The feed is read-only. Twitch and Kick chat are public reads. YouTube chat uses your
          Google sign-in. Sending messages is not included because each platform needs a separate
          write permission. The feed keeps running when you switch tabs.
        </p>
      </CardContent>
    </Card>
  );
}
