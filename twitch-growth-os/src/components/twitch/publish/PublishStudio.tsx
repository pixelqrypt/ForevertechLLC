/**
 * Publishing tab: send the clips the Live panel finishes.
 *
 * Everything here is what the browser can actually do: YouTube accepts an
 * upload signed in by the user, the other platforms need the user's own relay
 * because they send no CORS headers. The switch below sends each clip the
 * moment it is cut, while PixelClip is open — nothing is queued server-side.
 */
import { useCallback, useEffect, useState } from 'react';
import { AlertTriangle, RefreshCw, Send, UploadCloud } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { LiveClipsPanel } from '@/components/twitch/clips/LiveClipsPanel';
import { RealityNote, SectionHeading, Stat } from '@/components/twitch/shared/shared';
import { storedClipBlob, type StoredLiveClip } from '@/lib/live/clip-store';
import {
  AUTO_PUBLISH_KEY,
  PUBLISHED_EVENT,
  readAutoPublish,
  readPublishResults,
  readYouTubeToken,
  sendLiveClip,
  type AutoPublishConfig,
} from '@/lib/publish/auto';
import { PLATFORMS } from '@/lib/publish/platforms';
import type { Privacy, PublishPlatform, PublishResult } from '@/lib/publish/types';
import { useLocalStorage } from '@/lib/storage';
import type { YouTubeCredentials } from '@/types/twitch-growth';
import { toast } from 'sonner';

interface PublishStudioProps {
  youtubeCredentials: YouTubeCredentials | null;
  channel: string;
  onGoToSignals: () => void;
}

export function PublishStudio({ youtubeCredentials, channel, onGoToSignals }: PublishStudioProps) {
  const [config, setConfig] = useLocalStorage<AutoPublishConfig>(AUTO_PUBLISH_KEY, readAutoPublish());
  const [results, setResults] = useState<Record<string, PublishResult[]>>({});
  const [sendingId, setSendingId] = useState<string | null>(null);
  const [progress, setProgress] = useState(0);

  const refresh = useCallback(() => setResults(readPublishResults()), []);

  useEffect(() => {
    refresh();
    const onPublished = () => refresh();
    const onFocus = () => refresh();
    window.addEventListener(PUBLISHED_EVENT, onPublished);
    window.addEventListener('focus', onFocus);
    return () => {
      window.removeEventListener(PUBLISHED_EVENT, onPublished);
      window.removeEventListener('focus', onFocus);
    };
  }, [refresh]);

  function togglePlatform(id: PublishPlatform) {
    setConfig({
      ...config,
      platforms: config.platforms.includes(id)
        ? config.platforms.filter((platform) => platform !== id)
        : [...config.platforms, id],
    });
  }

  async function send(clip: StoredLiveClip) {
    if (config.platforms.length === 0) {
      toast.error('Pick at least one destination first.');
      return;
    }
    setSendingId(clip.id);
    setProgress(0);
    const blob = await storedClipBlob(clip.id);
    if (!blob) {
      setSendingId(null);
      toast.error('The file is no longer on this device, so there is nothing to upload.');
      return;
    }
    try {
      const sent = await sendLiveClip(clip, blob, config, {
        channel,
        accessToken: youtubeCredentials?.accessToken ?? readYouTubeToken(),
        onProgress: setProgress,
      });
      setResults(readPublishResults());
      const failed = sent.filter((result) => !result.ok);
      if (failed.length > 0) {
        toast.error(failed[0].message);
      } else {
        toast.success(`Sent to ${sent.map((result) => result.platform).join(', ')}.`);
      }
    } finally {
      setSendingId(null);
      setProgress(0);
    }
  }

  const youtubeReady = Boolean(youtubeCredentials?.accessToken ?? readYouTubeToken());
  const relayReady = config.relayEndpoint.trim().length > 0;
  const sentCount = Object.values(results).filter((rows) => rows.some((row) => row.ok)).length;
  const failedClip = Object.entries(results).find(([, rows]) => rows.every((row) => !row.ok));

  return (
    <div className="space-y-6">
      <SectionHeading
        title="Publish"
        description="Send the clips your Live panel finishes — one press each, or automatically as they are cut."
        actions={
          <Badge variant="outline" className="gap-1.5">
            <UploadCloud className="h-3 w-3" />
            {config.enabled ? 'Auto-send on' : 'Auto-send off'}
          </Badge>
        }
      />

      <div className="grid gap-3 sm:grid-cols-3">
        <Stat label="Destinations" value={config.platforms.length} hint="selected below" />
        <Stat label="Clips sent" value={sentCount} hint="this browser" tone="positive" />
        <Stat
          label="Mode"
          value={config.enabled ? 'Automatic' : 'Manual'}
          hint={config.enabled ? 'each finished clip goes out' : 'press Send per clip'}
        />
      </div>

      <Card>
        <CardHeader className="pb-3">
          <CardTitle className="text-base">1 · Where finished clips go</CardTitle>
          <CardDescription>
            Tick the destinations you want. YouTube uploads straight from this tab with your own
            Google sign-in; the others need a relay you run, because they block browser uploads.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="flex flex-wrap items-center gap-2">
            <Button
              variant={config.enabled ? 'default' : 'outline'}
              onClick={() => setConfig({ ...config, enabled: !config.enabled })}
            >
              <Send className="h-4 w-4" />
              {config.enabled ? 'Auto-send is on' : 'Auto-send finished clips'}
            </Button>
            <div className="w-40">
              <Select
                value={config.privacy}
                onValueChange={(value) => setConfig({ ...config, privacy: value as Privacy })}
              >
                <SelectTrigger className="h-9">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="public">Public</SelectItem>
                  <SelectItem value="unlisted">Unlisted</SelectItem>
                  <SelectItem value="private">Private</SelectItem>
                </SelectContent>
              </Select>
            </div>
            <span className="text-xs text-muted-foreground">
              {config.enabled
                ? 'Every clip the Live panel finishes is sent as soon as the cut ends.'
                : 'Nothing is sent until you press Send on a clip.'}
            </span>
          </div>

          <div className="space-y-2">
            {PLATFORMS.map((platform) => {
              const selected = config.platforms.includes(platform.id);
              const ready = platform.id === 'youtube' ? youtubeReady : relayReady;
              return (
                <div
                  key={platform.id}
                  className="flex flex-wrap items-center justify-between gap-2 rounded-lg border p-2.5"
                >
                  <div className="min-w-0">
                    <p className="flex items-center gap-2 text-sm font-medium">
                      {platform.label}
                      {ready ? null : (
                        <span className="text-[11px] font-normal text-amber-700">not set up</span>
                      )}
                    </p>
                    <p className="text-[11px] text-muted-foreground">{platform.note}</p>
                  </div>
                  <Button
                    size="sm"
                    variant={selected ? 'default' : 'outline'}
                    className="h-7 px-2"
                    onClick={() => togglePlatform(platform.id)}
                  >
                    {selected ? 'Sending here' : 'Add'}
                  </Button>
                </div>
              );
            })}
          </div>

          {youtubeReady ? null : (
            <p className="flex flex-wrap items-center gap-2 rounded-md border border-amber-500/40 bg-amber-50 px-3 py-2 text-xs text-amber-800">
              <AlertTriangle className="h-3.5 w-3.5" />
              YouTube is not signed in on this browser, so a YouTube send fails until you sign in
              once.
              <Button size="sm" variant="outline" className="h-7 px-2" onClick={onGoToSignals}>
                Go to Signals → YouTube
              </Button>
            </p>
          )}

          <details className="rounded-lg border p-3">
            <summary className="cursor-pointer text-xs font-medium">
              Your relay (needed for TikTok, Instagram, X, Facebook, LinkedIn)
            </summary>
            <div className="mt-3 space-y-2">
              <div className="space-y-1.5">
                <Label htmlFor="relay-endpoint" className="text-xs">
                  Relay endpoint
                </Label>
                <Input
                  id="relay-endpoint"
                  value={config.relayEndpoint}
                  onChange={(event) => setConfig({ ...config, relayEndpoint: event.target.value })}
                  placeholder="https://your-relay.example.com/publish"
                />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="relay-token" className="text-xs">
                  Relay token (optional)
                </Label>
                <Input
                  id="relay-token"
                  type="password"
                  value={config.relayToken}
                  onChange={(event) => setConfig({ ...config, relayToken: event.target.value })}
                  placeholder="Bearer token your relay expects"
                />
              </div>
              <p className="text-[11px] text-muted-foreground">
                The relay receives a multipart POST with <code>platforms</code>,{' '}
                <code>metadata</code>, <code>fileName</code> and <code>file</code>, and answers{' '}
                <code>{'{"results":[{"platform":"tiktok","ok":true,"url":"…"}]}'}</code>. The
                contract is in <code>README.md</code>.
              </p>
            </div>
          </details>

          <RealityNote>
            Auto-send runs in this tab: a clip goes out right after its cut finishes, and nothing is
            sent while PixelClip is closed or asleep. YouTube needs your Google sign-in for the
            upload; TikTok, Instagram, X, Facebook and LinkedIn only work through a relay holding
            their app credentials, because their APIs refuse a direct browser upload.
          </RealityNote>
        </CardContent>
      </Card>

      {failedClip ? (
        <p className="flex flex-wrap items-center gap-2 rounded-md border border-amber-500/40 bg-amber-50 px-3 py-2 text-xs text-amber-800">
          <AlertTriangle className="h-3.5 w-3.5" />
          Last failure: {failedClip[1][0]?.message}
          <Button size="sm" variant="ghost" className="h-7 px-2" onClick={refresh}>
            <RefreshCw className="h-3.5 w-3.5" />
            Refresh
          </Button>
        </p>
      ) : null}

      <LiveClipsPanel
        title="2 · Finished live clips"
        description="Every clip the Live panel finished, newest first. One press sends it to the destinations above; the result is shown on the clip."
        emptyHint="Start a capture in the Live tab. Each clip appears here the moment its cut finishes, ready to send."
        onSend={(clip) => void send(clip)}
        sendingId={sendingId}
        sendProgress={progress}
        results={results}
      />
    </div>
  );
}
