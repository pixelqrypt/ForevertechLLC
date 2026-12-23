import { useCallback, useEffect, useRef, useState } from 'react';
import type {
  AnalyzeOptions,
  ChatMessage,
  ChatStatus,
  SignalReport,
  YouTubeCredentials,
} from '@/types/twitch-growth';
import { TwitchChatClient, type RawChatMessage } from '@/lib/twitch/chat';
import { KickChatClient } from '@/lib/kick/chat';
import { parseChatLog } from '@/lib/signals/chatLog';
import { analyzeChat } from '@/lib/signals/analyze';
import { fetchLiveChatPage, YouTubeError } from '@/lib/youtube/api';
import { uid } from '@/lib/storage';

const MAX_MESSAGES = 20_000;
const MAX_YOUTUBE_FAILURES = 3;

export interface YouTubeCaptureOptions {
  liveChatId: string;
  credentials: YouTubeCredentials;
  label?: string;
}

export interface SignalEngine {
  messages: ChatMessage[];
  status: ChatStatus;
  statusDetail: string;
  report: SignalReport | null;
  source: 'live' | 'import' | null;
  platform: 'twitch' | 'youtube' | 'kick' | null;
  estimatedTiming: boolean;
  channel: string;
  startedAt: number | null;
  startLive: (channel: string, accessToken?: string) => void;
  startKick: (channel: string) => void;
  startYouTube: (options: YouTubeCaptureOptions) => void;
  stopLive: () => void;
  loadLog: (raw: string) => { messageCount: number; userCount: number; message: string };
  clear: () => void;
  analyze: (options: AnalyzeOptions) => SignalReport | null;
}

/**
 * Owns the chat capture session.
 *
 * It lives once in <App> so switching tabs never drops the live connection or
 * the captured buffer. Two capture paths feed the same buffer:
 *  - Twitch: IRC over WebSocket (no token needed).
 *  - Kick: polling of kick.com's public recent-chat endpoint (no sign-in needed).
 *  - YouTube: Data API long-polling of liveChatMessages (OAuth token needed).
 */
export function useSignalEngine(): SignalEngine {
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [status, setStatus] = useState<ChatStatus>('idle');
  const [statusDetail, setStatusDetail] = useState('');
  const [report, setReport] = useState<SignalReport | null>(null);
  const [source, setSource] = useState<'live' | 'import' | null>(null);
  const [platform, setPlatform] = useState<'twitch' | 'youtube' | 'kick' | null>(null);
  const [estimatedTiming, setEstimatedTiming] = useState(false);
  const [channel, setChannel] = useState('');
  const [startedAt, setStartedAt] = useState<number | null>(null);

  const clientRef = useRef<TwitchChatClient | null>(null);
  const kickClientRef = useRef<KickChatClient | null>(null);
  const originRef = useRef(0);
  /** Wall-clock start used to turn Kick message timestamps into offsets. */
  const captureStartRef = useRef(0);
  // Mirrors `messages` so analysis can run immediately after an import, before
  // React has re-rendered with the new buffer.
  const messagesRef = useRef<ChatMessage[]>([]);

  const youtubeTimerRef = useRef<number | null>(null);
  const youtubePageTokenRef = useRef<string | undefined>(undefined);
  const youtubeChatIdRef = useRef<string>('');
  const youtubeCredentialsRef = useRef<YouTubeCredentials | null>(null);
  const youtubeFailuresRef = useRef(0);

  const cancelCapture = useCallback(() => {
    clientRef.current?.disconnect();
    clientRef.current = null;
    kickClientRef.current?.disconnect();
    kickClientRef.current = null;
    if (youtubeTimerRef.current !== null) {
      window.clearTimeout(youtubeTimerRef.current);
      youtubeTimerRef.current = null;
    }
    youtubeChatIdRef.current = '';
    youtubeCredentialsRef.current = null;
    youtubePageTokenRef.current = undefined;
  }, []);

  const pushMessage = useCallback((raw: RawChatMessage, offsetOverride?: number) => {
    const offsetMs =
      offsetOverride !== undefined
        ? Math.max(0, offsetOverride)
        : Math.max(0, performance.now() - originRef.current);
    const message: ChatMessage = {
      id: uid(),
      at: raw.at,
      offsetMs,
      user: raw.user,
      text: raw.text,
      emotes: raw.emotes,
      isMod: raw.isMod,
      isSub: raw.isSub,
      color: raw.color,
    };
    const next = [...messagesRef.current, message];
    messagesRef.current = next.length > MAX_MESSAGES ? next.slice(next.length - MAX_MESSAGES) : next;
    setMessages(messagesRef.current);
  }, []);

  const resetBuffer = useCallback(() => {
    originRef.current = performance.now();
    captureStartRef.current = Date.now();
    messagesRef.current = [];
    setMessages([]);
    setReport(null);
    setEstimatedTiming(false);
    setStartedAt(Date.now());
  }, []);

  const stopLive = useCallback(() => {
    cancelCapture();
    setStatus('closed');
  }, [cancelCapture]);

  const startLive = useCallback(
    (nextChannel: string, accessToken?: string) => {
      const clean = nextChannel.trim().replace(/^#/, '').toLowerCase();
      if (!clean) return;

      cancelCapture();
      resetBuffer();
      setChannel(clean);
      setPlatform('twitch');
      setSource('live');
      setStatusDetail('');

      const client = new TwitchChatClient({
        channel: clean,
        accessToken,
        nick: accessToken ? clean : undefined,
        onStatus: (next, detail) => {
          setStatus(next);
          setStatusDetail(detail ?? '');
        },
        onMessage: pushMessage,
      });

      clientRef.current = client;
      client.connect();
    },
    [cancelCapture, pushMessage, resetBuffer],
  );

  const startKick = useCallback(
    (nextChannel: string) => {
      const clean = nextChannel
        .trim()
        .replace(/^#/, '')
        .replace(/^https?:\/\/(www\.)?kick\.com\//i, '')
        .replace(/\/+$/, '')
        .toLowerCase();
      if (!clean) return;

      cancelCapture();
      resetBuffer();
      setChannel(clean);
      setPlatform('kick');
      setSource('live');
      setStatusDetail('');

      const client = new KickChatClient({
        channel: clean,
        onStatus: (next, detail) => {
          setStatus(next);
          setStatusDetail(detail ?? '');
        },
        onMessage: (raw) => pushMessage(raw, raw.at - captureStartRef.current),
      });
      kickClientRef.current = client;
      client.connect();
    },
    [cancelCapture, pushMessage, resetBuffer],
  );

  const startYouTube = useCallback(
    (options: YouTubeCaptureOptions) => {
      if (!options.liveChatId) return;

      cancelCapture();
      resetBuffer();
      youtubeChatIdRef.current = options.liveChatId;
      youtubeCredentialsRef.current = options.credentials;
      youtubePageTokenRef.current = undefined;
      youtubeFailuresRef.current = 0;
      setChannel(options.label?.trim() || 'youtube');
      setPlatform('youtube');
      setSource('live');
      setStatus('connecting');
      setStatusDetail('Polling YouTube live chat…');

      const poll = async (): Promise<void> => {
        const liveChatId = youtubeChatIdRef.current;
        const credentials = youtubeCredentialsRef.current;
        if (!liveChatId || !credentials) return;

        try {
          const page = await fetchLiveChatPage(liveChatId, credentials, youtubePageTokenRef.current);
          youtubeFailuresRef.current = 0;
          youtubePageTokenRef.current = page.nextPageToken ?? undefined;
          for (const message of page.messages) pushMessage(message);
          setStatus('connected');
          setStatusDetail(
            page.offlineAt
              ? 'Broadcast ended — capture stopped.'
              : `Polling every ${Math.round(page.pollingIntervalMillis / 1000)}s`,
          );
          if (page.offlineAt) {
            youtubeTimerRef.current = null;
            return;
          }
          youtubeTimerRef.current = window.setTimeout(() => {
            void poll();
          }, page.pollingIntervalMillis);
        } catch (error) {
          youtubeFailuresRef.current += 1;
          const message =
            error instanceof YouTubeError ? error.message : 'YouTube chat request failed.';
          if (youtubeFailuresRef.current >= MAX_YOUTUBE_FAILURES) {
            setStatus('error');
            setStatusDetail(message);
            youtubeTimerRef.current = null;
            return;
          }
          setStatus('reconnecting');
          setStatusDetail(`${message} Retrying…`);
          youtubeTimerRef.current = window.setTimeout(() => {
            void poll();
          }, 5_000);
        }
      };

      void poll();
    },
    [cancelCapture, pushMessage, resetBuffer],
  );

  const loadLog = useCallback(
    (raw: string) => {
      const parsed = parseChatLog(raw);
      cancelCapture();
      setSource('import');
      setPlatform(null);
      setEstimatedTiming(parsed.estimatedTiming);
      setStartedAt(null);
      setStatus('closed');
      setStatusDetail('');
      messagesRef.current = parsed.messages;
      setMessages(parsed.messages);
      setReport(null);
      return {
        messageCount: parsed.messages.length,
        userCount: parsed.users,
        message:
          parsed.messages.length === 0
            ? 'No chat lines matched "username: message" or "[hh:mm:ss] username: message".'
            : `Loaded ${parsed.messages.length} messages from ${parsed.users} chatters${
                parsed.estimatedTiming
                  ? ' (no timestamps in the log — timing estimated from line order)'
                  : ''
              }.`,
      };
    },
    [cancelCapture],
  );

  const clear = useCallback(() => {
    cancelCapture();
    messagesRef.current = [];
    setMessages([]);
    setReport(null);
    setSource(null);
    setPlatform(null);
    setEstimatedTiming(false);
    setStartedAt(null);
    setStatus('idle');
    setStatusDetail('');
  }, [cancelCapture]);

  const analyze = useCallback((options: AnalyzeOptions) => {
    const current = messagesRef.current;
    if (current.length < 5) return null;
    const next = analyzeChat(current, options);
    setReport(next);
    return next;
  }, []);

  useEffect(() => () => cancelCapture(), [cancelCapture]);

  return {
    messages,
    status,
    statusDetail,
    report,
    source,
    platform,
    estimatedTiming,
    channel,
    startedAt,
    startLive,
    startKick,
    startYouTube,
    stopLive,
    loadLog,
    clear,
    analyze,
  };
}
