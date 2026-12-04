import { useEffect, useMemo, useRef, useState } from 'react';
import {
  Bar,
  CartesianGrid,
  ComposedChart,
  Line,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import {
  Activity,
  ClipboardCopy,
  Copy,
  ExternalLink,
  Flame,
  Loader2,
  Pin,
  PinOff,
  Radio,
  Square,
  Trash2,
  TrendingUp,
  Twitch,
  Upload,
  Youtube,
} from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { Slider } from '@/components/ui/slider';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { EmptyState } from '@/components/ui/empty-state';
import type { SignalEngine } from '@/hooks/use-signal-engine';
import { compressBuckets, formatOffset } from '@/lib/signals/analyze';
import { timestampUrl } from '@/lib/sources/url';
import type { TwitchCredentials, TwitchVideo, VideoSource, YouTubeCredentials } from '@/types/twitch-growth';
import { findLiveBroadcast, YouTubeError } from '@/lib/youtube/api';
import { toast } from 'sonner';
import { ConnectionCard } from '../shared/ConnectionCard';
import { YouTubeConnection } from '../shared/YouTubeConnection';
import { Panel, RealityNote, SectionHeading, Stat } from '../shared/shared';

interface SignalLabProps {
  engine: SignalEngine;
  credentials: TwitchCredentials | null;
  onSaveCredentials: (credentials: TwitchCredentials | null) => void;
  youtubeCredentials: YouTubeCredentials | null;
  onSaveYouTubeCredentials: (credentials: YouTubeCredentials | null) => void;
  youtubeSources: VideoSource[];
  activeSource: VideoSource | null;
  pinned: string[];
  onTogglePin: (momentId: string) => void;
  videos: TwitchVideo[];
  onAddVodSource: (video: TwitchVideo) => void;
  onLoadVideos: () => void;
  loadingVideos: boolean;
}

function statusTone(status: SignalEngine['status']): 'default' | 'secondary' | 'destructive' | 'outline' {
  if (status === 'connected') return 'default';
  if (status === 'error') return 'destructive';
  if (status === 'connecting' || status === 'reconnecting') return 'secondary';
  return 'outline';
}

export function SignalLab({
  engine,
  credentials,
  onSaveCredentials,
  youtubeCredentials,
  onSaveYouTubeCredentials,
  youtubeSources,
  activeSource,
  pinned,
  onTogglePin,
  videos,
  onAddVodSource,
  onLoadVideos,
  loadingVideos,
}: SignalLabProps) {
  const [channel, setChannel] = useState(engine.channel || credentials?.login || '');
  const [platformChoice, setPlatformChoice] = useState<'twitch' | 'youtube' | null>(null);
  const platform = platformChoice ?? (engine.platform === 'youtube' ? 'youtube' : 'twitch');
  const [findingLive, setFindingLive] = useState(false);
  const [log, setLog] = useState('');
  const [bucketSeconds, setBucketSeconds] = useState(5);
  const [clipSeconds, setClipSeconds] = useState(30);
  const [zThreshold, setZThreshold] = useState(2.5);

  const report = engine.report;
  const capturing = engine.status === 'connected' || engine.status === 'connecting' || engine.status === 'reconnecting';

  const options = useMemo(
    () => ({
      bucketMs: bucketSeconds * 1_000,
      clipSeconds,
      zThreshold,
      minGapMs: Math.max(clipSeconds * 1_000, 30_000),
    }),
    [bucketSeconds, clipSeconds, zThreshold],
  );

  // Re-analyse while live so the timeline updates without losing the view.
  const analyzeRef = useRef(engine.analyze);
  analyzeRef.current = engine.analyze;
  useEffect(() => {
    if (engine.status !== 'connected') return;
    const timer = window.setInterval(() => analyzeRef.current(options), 10_000);
    return () => window.clearInterval(timer);
  }, [engine.status, options]);

  const chartData = useMemo(() => {
    if (!report) return [];
    return compressBuckets(report.buckets, 80).map((bucket) => ({
      label: formatOffset(bucket.startMs),
      messages: bucket.messages,
      score: Number((bucket.score * 100).toFixed(0)),
      velocity: Number(bucket.velocityZ.toFixed(1)),
    }));
  }, [report]);

  const pinnedSet = new Set(pinned);
  const topBets = report
    ? [...report.moments].sort((a, b) => b.trendScore - a.trendScore).slice(0, 3)
    : [];

  async function handleFindLiveChat() {
    if (!youtubeCredentials?.accessToken) {
      toast.error('Add a YouTube OAuth token in the YouTube connection panel first.');
      return;
    }
    setFindingLive(true);
    try {
      const live = await findLiveBroadcast(youtubeCredentials);
      if (!live) {
        toast.error('No live broadcast found on your channel right now.');
        return;
      }
      engine.startYouTube({
        liveChatId: live.liveChatId,
        credentials: youtubeCredentials,
        label: live.title,
      });
      toast.success('Capturing YouTube live chat.');
    } catch (error) {
      toast.error(error instanceof YouTubeError ? error.message : 'Could not look up your live broadcast.');
    } finally {
      setFindingLive(false);
    }
  }

  function handleCaptureSource(source: VideoSource) {
    if (!youtubeCredentials) {
      toast.error('Add YouTube credentials first.');
      return;
    }
    if (!source.liveChatId) {
      toast.error('That video is not live, so it has no live chat.');
      return;
    }
    engine.startYouTube({
      liveChatId: source.liveChatId,
      credentials: youtubeCredentials,
      label: source.title,
    });
    toast.success(`Capturing “${source.title}”.`);
  }

  async function handleAnalyze() {
    if (engine.messages.length < 5) {
      toast.error('Capture at least five chat messages first (or load a log).');
      return;
    }
    const next = engine.analyze(options);
    if (!next) {
      toast.error('Not enough chat to analyse.');
      return;
    }
    toast.success(
      next.moments.length === 0
        ? `Analyzed ${next.messageCount} messages — no breakthrough spike over z=${zThreshold}.`
        : `Analyzed ${next.messageCount} messages — ${next.moments.length} moment(s) found.`,
    );
  }

  function handleLoadLog() {
    if (!log.trim()) {
      toast.error('Paste a chat log first.');
      return;
    }
    const result = engine.loadLog(log);
    if (result.messageCount === 0) {
      toast.error(result.message);
      return;
    }
    const next = engine.analyze(options);
    toast.success(
      `${result.message}${next ? ` ${next.moments.length} moment(s) detected.` : ''}`,
    );
    setLog('');
  }

  async function copy(value: string, label: string) {
    try {
      await navigator.clipboard.writeText(value);
      toast.success(`${label} copied`);
    } catch {
      toast.error('Clipboard is blocked in this browser.');
    }
  }

  return (
    <div className="space-y-6">
      <SectionHeading
        title="Signals"
        description="Capture chat, then find the moments where the room actually reacted — with the numbers that made them stand out."
        actions={
          <Badge variant={engine.source === 'live' ? 'default' : 'outline'} className="gap-1.5">
            <Activity className="h-3 w-3" />
            {engine.source === 'live' ? 'Live capture' : engine.source === 'import' ? 'Imported log' : 'No source'}
          </Badge>
        }
      />

      <div className="grid gap-4 lg:grid-cols-3">
        <Card className="lg:col-span-2">
          <CardHeader className="pb-3">
            <CardTitle className="text-base">Chat source</CardTitle>
            <CardDescription>
              Live capture connects straight to Twitch IRC over WebSocket — no token needed to read chat.
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-5">
            <div className="flex flex-wrap gap-1 rounded-md bg-muted p-1">
              {(['twitch', 'youtube'] as const).map((option) => (
                <button
                  key={option}
                  type="button"
                  onClick={() => setPlatformChoice(option)}
                  className={`inline-flex flex-1 items-center justify-center gap-1.5 rounded-sm px-3 py-1.5 text-sm font-medium transition-colors ${
                    platform === option
                      ? 'bg-background text-foreground shadow-sm'
                      : 'text-muted-foreground hover:text-foreground'
                  }`}
                >
                  {option === 'twitch' ? <Twitch className="h-3.5 w-3.5" /> : <Youtube className="h-3.5 w-3.5" />}
                  {option === 'twitch' ? 'Twitch' : 'YouTube'}
                </button>
              ))}
            </div>

            {platform === 'twitch' ? (
              <div className="flex flex-col gap-2 sm:flex-row">
                <div className="flex-1 space-y-1.5">
                  <Label htmlFor="signal-channel">Channel login</Label>
                  <Input
                    id="signal-channel"
                    value={channel}
                    onChange={(event) => setChannel(event.target.value)}
                    placeholder="your_channel"
                    autoComplete="off"
                  />
                </div>
                <div className="flex items-end">
                  {capturing ? (
                    <Button variant="destructive" onClick={() => engine.stopLive()} className="h-10">
                      <Square className="h-4 w-4" />
                      Stop
                    </Button>
                  ) : (
                    <Button
                      className="h-10"
                      onClick={() => {
                        if (!channel.trim()) {
                          toast.error('Enter a channel login.');
                          return;
                        }
                        engine.startLive(channel, credentials?.accessToken);
                      }}
                    >
                      <Radio className="h-4 w-4" />
                      Start capture
                    </Button>
                  )}
                </div>
              </div>
            ) : (
              <div className="space-y-3">
                {youtubeCredentials?.accessToken ? (
                  <div className="space-y-2">
                    <Button onClick={() => void handleFindLiveChat()} disabled={findingLive || capturing}>
                      {findingLive ? <Loader2 className="h-4 w-4 animate-spin" /> : <Radio className="h-4 w-4" />}
                      Find my live broadcast
                    </Button>
                    <p className="text-xs text-muted-foreground">
                      Queries <code>/liveBroadcasts?mine=true</code>, then polls that broadcast’s live chat.
                    </p>
                  </div>
                ) : (
                  <RealityNote>
                    YouTube live chat needs an OAuth token with <code>youtube.readonly</code> — an API key cannot
                    read chat. Add one in the YouTube connection panel, or import a chat log below.
                  </RealityNote>
                )}

                {youtubeSources.length > 0 ? (
                  <div className="space-y-1.5">
                    <p className="text-xs font-medium">Live videos in your library</p>
                    {youtubeSources.map((source) => (
                      <Button
                        key={source.id}
                        size="sm"
                        variant="outline"
                        className="w-full justify-start"
                        onClick={() => handleCaptureSource(source)}
                      >
                        <Radio className="h-3.5 w-3.5" />
                        <span className="truncate">Capture “{source.title}”</span>
                      </Button>
                    ))}
                  </div>
                ) : null}
              </div>
            )}

            <div className="flex flex-wrap gap-2">
              {capturing ? (
                <Button variant="destructive" onClick={() => engine.stopLive()}>
                  <Square className="h-4 w-4" />
                  Stop capture
                </Button>
              ) : null}
              <Button variant="outline" onClick={handleAnalyze} disabled={engine.messages.length === 0}>
                <Activity className="h-4 w-4" />
                Analyze
              </Button>
            </div>

            <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
              <Badge variant={statusTone(engine.status)} className="capitalize">
                {engine.status}
              </Badge>
              <span>{engine.messages.length.toLocaleString()} messages buffered</span>
              {engine.statusDetail ? <span>· {engine.statusDetail}</span> : null}
              {engine.channel ? <span>· #{engine.channel}</span> : null}
            </div>

            <div className="grid gap-4 sm:grid-cols-3">
              <div className="space-y-2">
                <Label className="text-xs">Bucket size · {bucketSeconds}s</Label>
                <Slider
                  value={[bucketSeconds]}
                  min={2}
                  max={15}
                  step={1}
                  onValueChange={([value]) => setBucketSeconds(value)}
                />
              </div>
              <div className="space-y-2">
                <Label className="text-xs">Clip length</Label>
                <Select value={String(clipSeconds)} onValueChange={(value) => setClipSeconds(Number(value))}>
                  <SelectTrigger className="h-9">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {[15, 30, 45, 60, 90].map((seconds) => (
                      <SelectItem key={seconds} value={String(seconds)}>
                        {seconds}s
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
              <div className="space-y-2">
                <Label className="text-xs">Sensitivity · z ≥ {zThreshold.toFixed(1)}</Label>
                <Slider
                  value={[zThreshold]}
                  min={1.5}
                  max={4.5}
                  step={0.1}
                  onValueChange={([value]) => setZThreshold(value)}
                />
              </div>
            </div>

            <div className="space-y-2 border-t pt-4">
              <Label htmlFor="chat-log" className="flex items-center gap-2">
                <Upload className="h-4 w-4" />
                Or import a chat log
              </Label>
              <Textarea
                id="chat-log"
                value={log}
                onChange={(event) => setLog(event.target.value)}
                placeholder={'[1:02:11] someviewer: that transition was clean\n[1:02:14] anotherviewer: KEKW KEKW\n…'}
                className="min-h-[92px] font-mono text-xs"
              />
              <div className="flex flex-wrap items-center gap-2">
                <Button variant="outline" size="sm" onClick={handleLoadLog}>
                  <Upload className="h-4 w-4" />
                  Load log
                </Button>
                <Button
                  variant="ghost"
                  size="sm"
                  onClick={() => {
                    engine.clear();
                    setLog('');
                  }}
                >
                  <Trash2 className="h-4 w-4" />
                  Clear
                </Button>
                <span className="text-xs text-muted-foreground">
                  Accepts <code>[hh:mm:ss] user: text</code>, <code>hh:mm:ss user: text</code>, plain{' '}
                  <code>user: text</code> or JSON.
                </span>
              </div>
            </div>
          </CardContent>
        </Card>

        <div className="space-y-4">
          <Tabs defaultValue="twitch">
            <TabsList className="mb-2 grid w-full grid-cols-2">
              <TabsTrigger value="twitch">Twitch</TabsTrigger>
              <TabsTrigger value="youtube">YouTube</TabsTrigger>
            </TabsList>
            <TabsContent value="twitch">
              <ConnectionCard credentials={credentials} onSave={onSaveCredentials} />
            </TabsContent>
            <TabsContent value="youtube">
              <YouTubeConnection credentials={youtubeCredentials} onSave={onSaveYouTubeCredentials} />
            </TabsContent>
          </Tabs>

          <Panel
            title="VOD reference"
            description="Used to jump straight to a detected moment when trimming."
            actions={
              <Button
                variant="outline"
                size="sm"
                onClick={onLoadVideos}
                disabled={!credentials?.userId || loadingVideos}
              >
                {loadingVideos ? 'Loading…' : 'Load VODs'}
              </Button>
            }
          >
            {!credentials?.userId ? (
              <RealityNote>Connect Twitch above to list your recent broadcasts.</RealityNote>
            ) : videos.length === 0 ? (
              <RealityNote>No broadcasts loaded yet.</RealityNote>
            ) : (
              <div className="space-y-1.5">
                {videos.slice(0, 6).map((video) => (
                  <Button
                    key={video.id}
                    size="sm"
                    variant="outline"
                    className="w-full justify-start"
                    onClick={() => onAddVodSource(video)}
                  >
                    <span className="truncate">{video.createdAt.slice(0, 10)} · {video.duration}</span>
                  </Button>
                ))}
                <p className="text-[11px] text-muted-foreground">Adds the broadcast to Video sources.</p>
              </div>
            )}
          </Panel>
        </div>
      </div>

      {report ? (
        <>
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            <Stat label="Messages" value={report.messageCount.toLocaleString()} hint={`${report.uniqueChatters} chatters`} />
            <Stat
              label="Peak rate"
              value={`${report.peakMessagesPerMinute}/min`}
              hint={`resting rate ${report.baseline.toFixed(1)} per bucket`}
            />
            <Stat label="Moments" value={report.moments.length} hint={`z ≥ ${zThreshold.toFixed(1)}`} tone={report.moments.length > 0 ? 'positive' : 'default'} />
            <Stat
              label="Room sentiment"
              value={report.overallSentiment.toFixed(2)}
              hint={report.overallSentiment >= 0 ? 'leaning positive' : 'leaning negative'}
              tone={report.overallSentiment >= 0 ? 'positive' : 'warning'}
            />
          </div>

          <Panel title="Chat velocity" description={`Messages per ${bucketSeconds}s bucket, with the breakthrough score overlaid.`}>
            <div className="h-[260px] w-full">
              <ResponsiveContainer width="100%" height="100%">
                <ComposedChart data={chartData} margin={{ top: 8, right: 8, bottom: 0, left: -20 }}>
                  <CartesianGrid strokeDasharray="3 3" vertical={false} opacity={0.35} />
                  <XAxis dataKey="label" tick={{ fontSize: 11 }} interval="preserveStartEnd" minTickGap={24} />
                  <YAxis yAxisId="left" tick={{ fontSize: 11 }} />
                  <YAxis yAxisId="right" orientation="right" domain={[0, 100]} tick={{ fontSize: 11 }} width={34} />
                  <Tooltip
                    contentStyle={{ fontSize: 12, borderRadius: 8 }}
                    formatter={(value, name) => [value, name === 'score' ? 'score (0–100)' : String(name)]}
                  />
                  <Bar yAxisId="left" dataKey="messages" fill="hsl(var(--primary))" radius={[2, 2, 0, 0]} />
                  <Line
                    yAxisId="right"
                    type="monotone"
                    dataKey="score"
                    stroke="#f59e0b"
                    strokeWidth={2}
                    dot={false}
                  />
                </ComposedChart>
              </ResponsiveContainer>
            </div>
            {engine.estimatedTiming ? (
              <RealityNote>
                This log had no timestamps, so positions are estimated from line order. Velocity is relative, not
                wall-clock accurate.
              </RealityNote>
            ) : null}
          </Panel>

          {report.moments.length === 0 ? (
            <EmptyState
              title="No breakthrough moments yet"
              description={`Nothing cleared z=${zThreshold.toFixed(1)} against this chat's resting rate. Lower the sensitivity, capture more chat, or try a busier window.`}
              icon={<Activity className="h-8 w-8" />}
            />
          ) : (
            <div className="space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h3 className="text-lg font-semibold">Breakthrough moments</h3>
                <p className="text-xs text-muted-foreground">
                  Pin moments to plan clips from a subset, or leave everything unpinned to use all of them.
                </p>
              </div>
              <div className="grid gap-3 md:grid-cols-2">
                {report.moments.map((moment) => (
                  <Card key={moment.id} className="flex flex-col">
                    <CardHeader className="pb-2">
                      <div className="flex items-start justify-between gap-2">
                        <div>
                          <CardTitle className="text-base tabular-nums">
                            {formatOffset(moment.startMs)} – {formatOffset(moment.endMs)}
                          </CardTitle>
                          <CardDescription>
                            {moment.messages} messages · {moment.uniqueChatters} chatters
                          </CardDescription>
                        </div>
                        <div className="flex flex-col items-end gap-1">
                          <Badge className="gap-1">
                            <Flame className="h-3 w-3" />
                            {(moment.score * 100).toFixed(0)}%
                          </Badge>
                          <Badge variant="outline" className="gap-1">
                            <TrendingUp className="h-3 w-3" />
                            {moment.trendScore}/100
                          </Badge>
                        </div>
                      </div>
                    </CardHeader>
                    <CardContent className="flex flex-1 flex-col gap-3">
                      <ul className="space-y-1 text-xs text-muted-foreground">
                        {moment.reasons.map((reason) => (
                          <li key={reason}>· {reason}</li>
                        ))}
                      </ul>

                      {moment.topMessages.length > 0 ? (
                        <div className="space-y-1 rounded-md bg-muted/50 p-2 text-xs">
                          {moment.topMessages.map((quote) => (
                            <p key={`${quote.user}-${quote.text}`}>
                              <span className="font-medium">{quote.user}:</span> {quote.text}
                            </p>
                          ))}
                        </div>
                      ) : null}

                      {moment.topEmotes.length > 0 ? (
                        <p className="text-xs text-muted-foreground">
                          {moment.topEmotes.map((emote) => `${emote.name} ×${emote.count}`).join(' · ')}
                        </p>
                      ) : null}

                      <div className="mt-auto flex flex-wrap gap-1.5 pt-1">
                        <Button
                          size="sm"
                          variant={pinnedSet.has(moment.id) ? 'default' : 'outline'}
                          onClick={() => onTogglePin(moment.id)}
                        >
                          {pinnedSet.has(moment.id) ? <PinOff className="h-3.5 w-3.5" /> : <Pin className="h-3.5 w-3.5" />}
                          {pinnedSet.has(moment.id) ? 'Unpin' : 'Pin'}
                        </Button>
                        <Button
                          size="sm"
                          variant="ghost"
                          onClick={() => copy(formatOffset(moment.startMs), 'Timestamp')}
                        >
                          <ClipboardCopy className="h-3.5 w-3.5" />
                          Timestamp
                        </Button>
                        {activeSource && timestampUrl(activeSource, moment.startMs) ? (
                          <Button size="sm" variant="ghost" asChild>
                            <a
                              href={timestampUrl(activeSource, moment.startMs) ?? '#'}
                              target="_blank"
                              rel="noreferrer noopener"
                            >
                              <ExternalLink className="h-3.5 w-3.5" />
                              Open at {formatOffset(moment.startMs)}
                            </a>
                          </Button>
                        ) : null}
                      </div>
                    </CardContent>
                  </Card>
                ))}
              </div>
            </div>
          )}

          {topBets.length > 0 ? (
            <Panel
              title="What the signals say will travel"
              description="Ranked by momentum: velocity, audience breadth, emote variety and sentiment intensity."
            >
              <ol className="space-y-2">
                {topBets.map((moment, index) => (
                  <li key={moment.id} className="flex items-start gap-3 rounded-md border p-3">
                    <span className="text-sm font-bold text-muted-foreground">#{index + 1}</span>
                    <div className="flex-1">
                      <p className="text-sm font-medium tabular-nums">
                        {formatOffset(moment.startMs)} · {moment.trendScore}/100 momentum
                      </p>
                      <p className="text-xs text-muted-foreground">
                        {moment.reasons.slice(0, 2).join(' · ')}
                      </p>
                    </div>
                    <Button size="sm" variant="ghost" onClick={() => copy(formatOffset(moment.startMs), 'Timestamp')}>
                      <Copy className="h-3.5 w-3.5" />
                    </Button>
                  </li>
                ))}
              </ol>
              <div className="mt-3">
                <RealityNote>
                  This is a heuristic ranking of the captured chat, not a forecast from Twitch. It has no view of
                  the video, audio, game events or a recommendation model, so treat it as a shortlist — the clip
                  choice is still yours.
                </RealityNote>
              </div>
            </Panel>
          ) : null}

          <RealityNote>
            Detection is a robust z-score on message volume (median + MAD) combined with unique chatters, emote
            density and sentiment intensity. It reads text only — no audio, video or view-count data — and it never
            invents chat.
          </RealityNote>
        </>
      ) : (
        <EmptyState
          title="No analysis yet"
          description="Start live capture, or paste a chat log, then press Analyze. Nothing is generated until real chat is present."
          icon={<Activity className="h-8 w-8" />}
        />
      )}
    </div>
  );
}
