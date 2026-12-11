/**
 * The one place a clip's destinations are set — shared by the Studio tab's
 * cutting and by the clips the Live panel finishes.
 *
 * YouTube is a genuine one-click connection: Google's token flow runs in the
 * browser and the site needs only its public client id. The other platforms do
 * not accept a browser upload at all, so their one button opens the account
 * page and a single relay field covers all of them. The card never shows a
 * destination as ready when it is not.
 */
import { useEffect, useState } from 'react';
import {
  CheckCircle2,
  ExternalLink,
  Loader2,
  Plug,
  RefreshCw,
  Send,
  Youtube,
} from 'lucide-react';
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
import { AutoSendBoard } from '@/components/twitch/publish/AutoSendBoard';
import { connectGoogle, googleSignInReady } from '@/lib/connections/google-oauth';
import { youtubeTokenReady, type AutoPublishConfig } from '@/lib/publish/auto';
import { PLATFORMS, platformLabel } from '@/lib/publish/platforms';
import { PLATFORM_LIMITS } from '@/lib/publish/brain';
import { formatSlotTime, paceSummary } from '@/lib/publish/spacing';
import { isSiteRelay } from '@/lib/publish/relay';
import type { Privacy, PublishPlatform } from '@/lib/publish/types';
import { fetchMyChannel } from '@/lib/youtube/api';
import type { YouTubeCredentials } from '@/types/twitch-growth';
import { toast } from 'sonner';
import { RealityNote } from '@/components/twitch/shared/shared';

interface PublishTargetsProps {
  config: AutoPublishConfig;
  onChange: (next: AutoPublishConfig) => void;
  youtubeCredentials: YouTubeCredentials | null;
  onSaveYouTubeCredentials: (credentials: YouTubeCredentials | null) => void;
}

export function PublishTargets({
  config,
  onChange,
  youtubeCredentials,
  onSaveYouTubeCredentials,
}: PublishTargetsProps) {
  const [connecting, setConnecting] = useState(false);
  const [connectError, setConnectError] = useState('');
  // Keeps "used today" and the next free time honest while the card is open.
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 30_000);
    return () => window.clearInterval(timer);
  }, []);
  const pace = paceSummary(config, now);

  const youtubeConnected = Boolean(youtubeCredentials?.accessToken);
  const youtubeReady = youtubeTokenReady(youtubeCredentials);
  const relayReady = config.relayEndpoint.trim().length > 0;
  /** This site's own relay posts to Facebook and Instagram only. */
  const siteRelay = isSiteRelay(config.relayEndpoint);

  function readyFor(id: PublishPlatform): boolean {
    if (id === 'youtube') return youtubeReady;
    if (siteRelay) return relayReady && (id === 'facebook' || id === 'instagram');
    return relayReady;
  }

  const unreadySelected = config.platforms.filter((id) => !readyFor(id));

  function togglePlatform(id: PublishPlatform) {
    if (config.platforms.includes(id)) {
      onChange({
        ...config,
        platforms: config.platforms.filter((platform) => platform !== id),
      });
      return;
    }
    // A destination that is not set up would only produce a failure, so it is
    // not selectable: the message says exactly what is missing instead.
    if (!readyFor(id)) {
      const label = platformLabel(id);
      toast.error(
        id === 'youtube'
          ? 'YouTube is not connected yet. Press Connect YouTube above, then add it here.'
          : !relayReady
            ? `${label} needs your own relay. Open “Your relay” below, paste the endpoint, then add it here.`
            : `${label} is not wired in this site's relay yet. It posts to Facebook and Instagram only. TikTok, X and LinkedIn need their own app credentials in Vercel.`,
      );
      return;
    }
    onChange({ ...config, platforms: [...config.platforms, id] });
  }

  /** One click fixes a saved selection whose destination is not set up. */
  function stopSendingUnready() {
    onChange({ ...config, platforms: config.platforms.filter((id) => readyFor(id)) });
  }

  async function connectYouTube() {
    setConnecting(true);
    setConnectError('');
    try {
      const token = await connectGoogle();
      const draft: YouTubeCredentials = {
        apiKey: '',
        accessToken: token.accessToken,
        authKind: 'oauth',
        expiresAt: token.expiresAt,
      };
      const channel = await fetchMyChannel(draft).catch(() => null);
      onSaveYouTubeCredentials({
        ...draft,
        channelTitle: channel?.title,
        channelId: channel?.id,
        validatedAt: Date.now(),
      });
      if (!config.platforms.includes('youtube')) {
        onChange({ ...config, platforms: [...config.platforms, 'youtube'] });
      }
      toast.success(channel ? `Connected to ${channel.title}.` : 'YouTube connected.');
    } catch (error) {
      setConnectError(
        error instanceof Error && error.message
          ? error.message
          : 'Could not finish the Google sign-in.',
      );
    } finally {
      setConnecting(false);
    }
  }

  return (
    <Card>
      <CardHeader className="pb-3">
        <CardTitle className="flex items-center gap-2 text-base">
          <Plug className="h-4 w-4" />
          1 · Where clips go
        </CardTitle>
        <CardDescription>
          Connect once, tick the destinations, and every clip you make or finish goes there.
          Nothing is posted until you press Post, unless you switch auto-send on.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        <div className="space-y-2">
          <Label className="text-xs">Connect</Label>
          <div className="flex flex-wrap gap-1.5">
            {youtubeReady ? (
              <Badge variant="secondary" className="h-8 gap-1.5 px-2.5">
                <CheckCircle2 className="h-3.5 w-3.5" />
                YouTube
                {youtubeCredentials?.channelTitle ? ` · ${youtubeCredentials.channelTitle}` : ''}
              </Badge>
            ) : (
              <Button
                size="sm"
                className="h-8"
                onClick={() => void connectYouTube()}
                disabled={connecting || !googleSignInReady}
                title={
                  googleSignInReady
                    ? 'Google sign-in with youtube.upload'
                    : 'The site owner adds VITE_GOOGLE_CLIENT_ID to switch this on'
                }
              >
                {connecting ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <Youtube className="h-3.5 w-3.5" />
                )}
                Connect YouTube
              </Button>
            )}

            {PLATFORMS.filter((platform) => platform.id !== 'youtube' && platform.connectUrl).map(
              (platform) => (
                <Button
                  key={platform.id}
                  size="sm"
                  variant="outline"
                  className="h-8"
                  asChild
                  title={platform.requirement}
                >
                  <a href={platform.connectUrl} target="_blank" rel="noreferrer noopener">
                    <ExternalLink className="h-3.5 w-3.5" />
                    {platform.label}
                  </a>
                </Button>
              ),
            )}
          </div>
          <p className="text-[11px] text-muted-foreground">
            YouTube connects right here. The rest open that site so you can get your app
            credentials, then one relay endpoint below covers all of them — those platforms block
            a browser upload.
          </p>
          {youtubeConnected ? (
            <div className="flex flex-wrap gap-1.5">
              {googleSignInReady ? (
                <Button
                  size="sm"
                  variant="ghost"
                  className="h-7 px-2"
                  onClick={() => void connectYouTube()}
                  disabled={connecting}
                >
                  <RefreshCw className="h-3.5 w-3.5" />
                  Refresh sign-in
                </Button>
              ) : null}
              <Button
                size="sm"
                variant="ghost"
                className="h-7 px-2"
                onClick={() => onSaveYouTubeCredentials(null)}
              >
                Disconnect YouTube
              </Button>
            </div>
          ) : null}
          {!googleSignInReady && !youtubeReady ? (
            <p className="rounded-md border border-amber-500/40 bg-amber-50 px-2 py-1.5 text-[11px] text-amber-800">
              Google sign-in is not switched on for this site yet — the owner adds
              VITE_GOOGLE_CLIENT_ID and redeploys.
            </p>
          ) : null}
          {youtubeConnected && !youtubeReady ? (
            <p className="rounded-md border border-amber-500/40 bg-amber-50 px-2 py-1.5 text-[11px] text-amber-800">
              The YouTube sign-in expired — Google tokens last about an hour. Press Connect YouTube
              again before sending, or the upload is refused.
            </p>
          ) : null}
          {connectError ? <p className="text-xs text-destructive">{connectError}</p> : null}
        </div>

        <div className="space-y-2 rounded-lg border-2 border-primary/50 bg-primary/5 p-3">
          <div className="flex flex-wrap items-center gap-2">
            <Button
              size="lg"
              variant={config.enabled ? 'default' : 'outline'}
              className="h-11 gap-2 px-4 text-sm font-semibold"
              aria-pressed={config.enabled}
              onClick={() => onChange({ ...config, enabled: !config.enabled })}
            >
              <Send className="h-4 w-4" />
              {config.enabled ? 'Auto-send is on' : 'Auto-send finished clips'}
            </Button>
            <div className="w-40">
              <Select
                value={config.privacy}
                onValueChange={(value) => onChange({ ...config, privacy: value as Privacy })}
              >
                <SelectTrigger className="h-9 bg-background">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="public">Public</SelectItem>
                  <SelectItem value="unlisted">Unlisted</SelectItem>
                  <SelectItem value="private">Private</SelectItem>
                </SelectContent>
              </Select>
            </div>
          </div>
          <p className="text-xs text-muted-foreground">
            {config.enabled
              ? `On: each clip takes its own slot, ${config.gapMinutes} min apart, while this tab is open.`
              : 'Off: nothing is sent until you press Post or Send.'}
          </p>
        </div>

        <AutoSendBoard enabled={config.enabled} />

        <div className="space-y-2">
          <Label className="text-xs">Send to</Label>
          {unreadySelected.length > 0 ? (
            <div className="flex flex-wrap items-center gap-2 rounded-md border border-amber-500/40 bg-amber-50 px-2 py-1.5 text-[11px] text-amber-800">
              <span>
                {unreadySelected.map(platformLabel).join(', ')}{' '}
                {unreadySelected.length === 1 ? 'is' : 'are'} selected but not set up, so nothing
                posts there.
              </span>
              <Button
                size="sm"
                variant="outline"
                className="h-6 px-2 text-[11px]"
                onClick={stopSendingUnready}
              >
                Stop sending there
              </Button>
            </div>
          ) : null}
          <div className="space-y-2">
            {PLATFORMS.map((platform) => {
              const selected = config.platforms.includes(platform.id);
              const ready = readyFor(platform.id);
              return (
                <div
                  key={platform.id}
                  className="flex flex-wrap items-center justify-between gap-2 rounded-lg border p-2.5"
                >
                  <div className="min-w-0">
                    <p className="flex flex-wrap items-center gap-2 text-sm font-medium">
                      {platform.label}
                      {ready ? (
                        <span className="text-[11px] font-normal text-emerald-700">ready</span>
                      ) : (
                        <span className="text-[11px] font-normal text-amber-700">not set up</span>
                      )}
                    </p>
                    <p className="text-[11px] text-muted-foreground">{platform.note}</p>
                  </div>
                  <Button
                    size="sm"
                    variant={selected ? 'default' : 'outline'}
                    className="h-7 px-2"
                    aria-pressed={selected}
                    onClick={() => togglePlatform(platform.id)}
                  >
                    {selected ? 'Sending here' : 'Add'}
                  </Button>
                </div>
              );
            })}
          </div>
        </div>

        {config.enabled ? (
          <div className="space-y-2 rounded-lg border p-2.5">
            <Label className="text-xs">Spacing (so the platforms keep accepting posts)</Label>
            <div className="flex flex-wrap gap-2">
              <div className="w-40">
                <Select
                  value={String(config.gapMinutes)}
                  onValueChange={(value) => onChange({ ...config, gapMinutes: Number(value) })}
                >
                  <SelectTrigger className="h-9">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="5">5 min apart</SelectItem>
                    <SelectItem value="10">10 min apart</SelectItem>
                    <SelectItem value="20">20 min apart</SelectItem>
                    <SelectItem value="30">30 min apart</SelectItem>
                    <SelectItem value="60">60 min apart</SelectItem>
                  </SelectContent>
                </Select>
              </div>
              <div className="w-44">
                <Select
                  value={String(config.perDay)}
                  onValueChange={(value) => onChange({ ...config, perDay: Number(value) })}
                >
                  <SelectTrigger className="h-9">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="2">2 clips a day</SelectItem>
                    <SelectItem value="3">3 clips a day</SelectItem>
                    <SelectItem value="4">4 clips a day</SelectItem>
                    <SelectItem value="6">6 clips a day</SelectItem>
                    <SelectItem value="8">8 clips a day</SelectItem>
                    <SelectItem value="12">12 clips a day</SelectItem>
                  </SelectContent>
                </Select>
              </div>
            </div>
            <p className="text-[11px] text-muted-foreground">
              Used today: {pace.used} of {pace.limit}. The next clip waits until{' '}
              {formatSlotTime(pace.nextAt)}. YouTube takes about six uploads a day, so six is the
              safe ceiling there.
            </p>
          </div>
        ) : null}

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
                onChange={(event) => onChange({ ...config, relayEndpoint: event.target.value })}
                placeholder="https://www.pixelclip.tech/api/social"
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="relay-token" className="text-xs">
                Relay token (optional)
              </Label>
              <Input
                id="relay-token"
                type="password"
                autoComplete="off"
                value={config.relayToken}
                onChange={(event) => onChange({ ...config, relayToken: event.target.value })}
                placeholder="Bearer token your relay expects"
              />
            </div>
            {siteRelay ? (
              <p className="text-[11px] text-muted-foreground">
                Facebook answers “(100) No permission to publish the video” or “(200) Subject does
                not have permission to post videos on this target” when the token cannot act for
                the Page. The relay reads the Page token from a user token itself, so
                FACEBOOK_PAGE_TOKEN can be either. The token must come from the same Page as
                FACEBOOK_PAGE_ID, it needs pages_show_list and pages_manage_posts, and the person
                needs a Page role that can create content.{' '}
                <a className="underline" href="/api/social?check=facebook" target="_blank" rel="noreferrer noopener">
                  Check the token this site holds
                </a>
                . With FACEBOOK_APP_ID and FACEBOOK_APP_SECRET in Vercel, the link also lists the
                token&apos;s permissions.
              </p>
            ) : null}
            <p className="text-[11px] text-muted-foreground">
              This site's own relay is <code>/api/social</code> — it posts to Facebook and
              Instagram. A relay of your own receives a multipart POST with{' '}
              <code>platforms</code>, <code>metadata</code>, <code>fileName</code> and{' '}
              <code>file</code>, and answers{' '}
              <code>{'{"results":[{"platform":"tiktok","ok":true,"url":"…"}]}'}</code>. The
              contract is in <code>README.md</code>.
            </p>
          </div>
        </details>

        <details className="rounded-lg border p-3">
          <summary className="cursor-pointer text-xs font-medium">
            The text every post uses (template)
          </summary>
          <div className="mt-3 space-y-2 text-[11px] text-muted-foreground">
            <p className="font-medium text-foreground">Title</p>
            <p>The app fills it with the first line of your transcript.</p>
            <p className="italic">Example: chat lost it — pixelqrypt</p>
            <p className="font-medium text-foreground">Text under the clip</p>
            <p className="italic">
              Clip from my stream at 0:42. Cut, reframed and captioned in the browser.
            </p>
            <ol className="list-decimal space-y-1 pl-4">
              <li>Paste a transcript in the AutoClip tab, so the title comes from real words.</li>
              <li>
                Each clip shows a “Post check” under its Post button. It lists the words to fix and
                the exact title that will go out.
              </li>
              <li>Keep the title under 100 characters, with no link and three hashtags at most.</li>
            </ol>
            <p>
              YouTube decides flags and claims. This check reads the words only. It cannot hear the
              music or know who recorded the stream. Post clips of your own stream, and use music
              you own or the platform&apos;s own sound library.
            </p>
            <p className="flex flex-wrap gap-x-3 gap-y-1">
              <a
                className="underline"
                href="https://support.google.com/youtube/answer/2801973"
                target="_blank"
                rel="noreferrer noopener"
              >
                Why YouTube flags a video
              </a>
              <a
                className="underline"
                href="https://support.google.com/youtube/answer/2797449"
                target="_blank"
                rel="noreferrer noopener"
              >
                Copyright basics
              </a>
              <a
                className="underline"
                href="https://studio.youtube.com/"
                target="_blank"
                rel="noreferrer noopener"
              >
                Studio · see a claim
              </a>
            </p>
          </div>
        </details>

        <details className="rounded-lg border p-3">
          <summary className="cursor-pointer text-xs font-medium">
            What each platform accepts
          </summary>
          <ul className="mt-3 space-y-1.5 text-[11px] text-muted-foreground">
            {PLATFORM_LIMITS.map((limit) => (
              <li key={limit.id}>
                <span className="font-medium text-foreground">{limit.label}</span> — {limit.note}
              </li>
            ))}
          </ul>
          <p className="mt-2 text-[11px] text-muted-foreground">
            Every clip is measured against these numbers before it is sent. If one destination
            cannot take the file, the clip still goes to the others, and the reason appears under
            the clip. A wide export is the most common reason YouTube files a clip as a normal
            video instead of a Short.
          </p>
        </details>

        <RealityNote>
          YouTube uploads straight from this tab with your own Google sign-in. Instagram and
          Facebook post through this site's relay once its Page token is in Vercel. TikTok, X and
          LinkedIn still need an approved app each, so they are not wired yet. Before a post, the
          clip's length, shape, size and words are checked against each destination: a file that
          would be refused is held, and the reason is shown. Auto-send runs while PixelClip is
          open, one clip per gap and up to the day's limit. Nothing is queued in the background, so
          a closed tab sends nothing.
        </RealityNote>
      </CardContent>
    </Card>
  );
}
