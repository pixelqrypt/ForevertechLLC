/**
 * The one place a clip's destinations are set — shared by the Studio tab's
 * cutting and by the clips the Live panel finishes.
 *
 * YouTube is a genuine one-click connection: Google's token flow runs in the
 * browser and the site needs only its public client id. Facebook and Instagram
 * work the same way, with the visitor's own Facebook login: the clip goes to a
 * Page that person manages. TikTok, X and LinkedIn accept no browser upload
 * and need their own approved developer app each, so they say so plainly
 * instead of failing late. The card never shows a destination as ready when it
 * is not.
 */
import { useEffect, useState } from 'react';
import {
  CheckCircle2,
  Copy,
  ExternalLink,
  Facebook,
  Loader2,
  LogOut,
  Plug,
  RefreshCw,
  Send,
  Settings2,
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
import { ClipPoolBoard } from '@/components/twitch/publish/ClipPoolBoard';
import { googleSignInReady } from '@/lib/connections/google-oauth';
import {
  clearMetaAccount,
  clearMetaHash,
  completeMetaSignIn,
  isMetaAppId,
  META_CHANGED_EVENT,
  metaAppId,
  metaAppIdSource,
  metaSignInReady,
  metaSignInUrl,
  readMetaAccount,
  readMetaRedirect,
  resetMetaConnection,
  savedInstagramId,
  savedMetaAppId,
  saveInstagramId,
  saveMetaAppId,
  type MetaAccount,
} from '@/lib/connections/meta-oauth';
import { signInWithGoogle } from '@/lib/connections/signin';
import { writeAutoPublish, youtubeTokenReady, type AutoPublishConfig } from '@/lib/publish/auto';
import { PLATFORMS, platformLabel } from '@/lib/publish/platforms';
import { PLATFORM_LIMITS } from '@/lib/publish/brain';
import type { Privacy, PublishPlatform } from '@/lib/publish/types';
import { errorText } from '@/lib/utils';
import type { YouTubeCredentials } from '@/types/twitch-growth';
import { toast } from 'sonner';
import { RealityNote } from '@/components/twitch/shared/shared';

interface PublishTargetsProps {
  config: AutoPublishConfig;
  onChange: (next: AutoPublishConfig) => void;
  youtubeCredentials: YouTubeCredentials | null;
  onSaveYouTubeCredentials: (credentials: YouTubeCredentials | null) => void;
  /** Releases the best ready clips, through the Studio tab's own sender. */
  onSendBest?: () => void;
  /** True while a release is running. */
  poolSending?: boolean;
}

export function PublishTargets({
  config,
  onChange,
  youtubeCredentials,
  onSaveYouTubeCredentials,
  onSendBest,
  poolSending = false,
}: PublishTargetsProps) {
  const [connecting, setConnecting] = useState(false);
  const [connectError, setConnectError] = useState('');
  const [metaBusy, setMetaBusy] = useState(false);
  /** The visitor's own Facebook login: their Page and its Instagram account. */
  const [meta, setMeta] = useState<MetaAccount | null>(() => readMetaAccount());
  const [appIdDraft, setAppIdDraft] = useState(() => savedMetaAppId() || metaAppId);
  /** The Instagram account id, typed when Facebook reports none for the Page. */
  const [igDraft, setIgDraft] = useState(() => savedInstagramId());
  const [appIdError, setAppIdError] = useState('');
  /** The id box is hidden once an id works, so it can be opened to fix a typo. */
  const [showAppId, setShowAppId] = useState(false);

  // The Facebook button sends this whole page to Facebook, so the answer comes
  // back in the address. Read it once, tidy the address bar, keep the account.
  // A refused upload forgets a dead sign-in, so the card follows the stored
  // account instead of keeping one that Facebook no longer accepts.
  useEffect(() => {
    const sync = () => setMeta(readMetaAccount());
    window.addEventListener(META_CHANGED_EVENT, sync);
    return () => window.removeEventListener(META_CHANGED_EVENT, sync);
  }, []);

  useEffect(() => {
    const result = readMetaRedirect();
    if (result.kind === 'none') return;
    clearMetaHash();
    if (result.kind === 'error') {
      setConnectError(result.message);
      return;
    }
    setMetaBusy(true);
    completeMetaSignIn(result.token, result.expiresIn)
      .then((account) => {
        setMeta(account);
        const page = account.pages.find((item) => item.id === account.pageId);
        toast.success(
          page
            ? `Connected to ${page.name}.${account.instagramId ? ' Instagram is ready.' : ''}`
            : 'Facebook connected.',
        );
      })
      .catch((error) => setConnectError(errorText(error, 'Could not finish the Facebook sign-in.')))
      .finally(() => setMetaBusy(false));
  }, []);

  const youtubeConnected = Boolean(youtubeCredentials?.accessToken);
  const youtubeReady = youtubeTokenReady(youtubeCredentials);
  const metaPageName = meta?.pages.find((page) => page.id === meta.pageId)?.name ?? '';
  /** A site token saved before this card asked for one still posts as the site. */
  const savedSiteToken = config.relayToken.trim().length > 0;

  /** Ready only when this browser holds the login that can post there. */
  function readyFor(id: PublishPlatform): boolean {
    if (id === 'youtube') return youtubeReady;
    if (id === 'facebook') return Boolean(meta?.pageId) || savedSiteToken;
    if (id === 'instagram') return Boolean(meta?.instagramId || igDraft) || savedSiteToken;
    return false;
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
          : id === 'facebook' || id === 'instagram'
            ? `Sign in with Facebook first. Press Connect Facebook & Instagram above, then add ${label} here.`
            : `${label} needs its own approved developer app, so it is not wired yet. The site owner creates the app, then this button starts working.`,
      );
      return;
    }
    onChange({ ...config, platforms: [...config.platforms, id] });
  }

  /** One click fixes a saved selection whose destination is not set up. */
  function stopSendingUnready() {
    onChange({ ...config, platforms: config.platforms.filter((id) => readyFor(id)) });
  }

  /**
   * Sends the whole page to Facebook. A redirect cannot be blocked as a
   * pop-up, which is what stopped Opera and Firefox from showing anything.
   */
  function startMetaSignIn() {
    setConnectError('');
    if (!isMetaAppId(metaAppId)) {
      setShowAppId(true);
      setConnectError(
        'Facebook sign-in is not switched on yet. Paste the Meta app id — a long number — in the box, press Turn on, then press this button.',
      );
      return;
    }
    window.location.assign(metaSignInUrl());
  }

  /** Opens or closes the id box with the id in use, so a wrong one can be replaced. */
  function toggleAppIdPanel() {
    setAppIdDraft(savedMetaAppId() || metaAppId);
    setAppIdError('');
    setShowAppId((open) => !open);
  }

  /** Copies the app id in use, so it can be pasted into another browser. */
  function copyAppId() {
    const id = savedMetaAppId() || metaAppId;
    if (!id) return;
    if (typeof navigator === 'undefined' || !navigator.clipboard?.writeText) {
      toast.error('Copy is not available here. Select the number in the box and copy it.');
      return;
    }
    void navigator.clipboard.writeText(id).then(
      () => toast.success('Meta app id copied.'),
      () => toast.error('Copy was blocked. Select the number in the box and copy it.'),
    );
  }

  /** Signs out and forgets the saved app id, so a new one can be typed. */
  function signOutAndClearAppId() {
    setMeta(null);
    setConnectError('');
    const next = {
      ...config,
      platforms: config.platforms.filter((id) => id !== 'facebook' && id !== 'instagram'),
    };
    onChange(next);
    // The page reloads at once, before React saves the new state, so write it here.
    writeAutoPublish(next);
    resetMetaConnection();
  }

  function turnOnAppId() {
    if (!isMetaAppId(appIdDraft)) {
      setAppIdError('That is not a Meta app id. It is a long number, like 1234567890123456.');
      return;
    }
    setAppIdError('');
    saveMetaAppId(appIdDraft);
  }

  function disconnectMeta() {
    clearMetaAccount();
    setMeta(null);
    onChange({
      ...config,
      platforms: config.platforms.filter((id) => id !== 'facebook' && id !== 'instagram'),
    });
  }

  async function connectYouTube() {
    setConnecting(true);
    setConnectError('');
    try {
      const credentials = await signInWithGoogle();
      onSaveYouTubeCredentials(credentials);
      if (!config.platforms.includes('youtube')) {
        onChange({ ...config, platforms: [...config.platforms, 'youtube'] });
      }
      toast.success(
        credentials.channelTitle ? `Connected to ${credentials.channelTitle}.` : 'YouTube connected.',
      );
    } catch (error) {
      setConnectError(errorText(error, 'Could not finish the Google sign-in.'));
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

            {meta ? (
              <Badge variant="secondary" className="h-8 gap-1.5 px-2.5">
                <CheckCircle2 className="h-3.5 w-3.5" />
                {meta.userName || 'Facebook'}
                {metaPageName ? ` · ${metaPageName}` : ''}
              </Badge>
            ) : (
              <Button
                size="sm"
                className="h-8"
                onClick={startMetaSignIn}
                disabled={metaBusy || !metaSignInReady}
                title={
                  metaSignInReady
                    ? 'Facebook sign-in with pages_manage_posts and instagram_content_publish'
                    : 'The site owner adds VITE_FACEBOOK_APP_ID to switch this on'
                }
              >
                {metaBusy ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <Facebook className="h-3.5 w-3.5" />
                )}
                Connect Facebook & Instagram
              </Button>
            )}
            <Button
              size="sm"
              variant="outline"
              className="h-8"
              onClick={toggleAppIdPanel}
              aria-expanded={showAppId}
            >
              <Settings2 className="h-3.5 w-3.5" />
              Manage Meta app id
            </Button>
            {metaBusy ? (
              <p className="rounded-md border border-amber-500/40 bg-amber-50 px-2 py-1.5 text-[11px] text-amber-800">
                Finishing the Facebook sign-in…
              </p>
            ) : null}

            {PLATFORMS.filter(
              (platform) =>
                platform.id !== 'youtube' &&
                platform.id !== 'facebook' &&
                platform.id !== 'instagram' &&
                platform.connectUrl,
            ).map((platform) => (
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
            ))}
          </div>
          <p className="text-[11px] text-muted-foreground">
            YouTube connects with your Google login. Facebook opens in this same window — no
            pop-up — and brings you back here, then a clip goes to a Page you manage. TikTok, X
            and LinkedIn need their own developer app, so they are not wired yet.
          </p>
          {!meta || showAppId ? (
            <p className="text-[11px] text-muted-foreground">
              Meta app id in use: <span className="font-mono">{metaAppId || 'none'}</span> (
              {metaAppIdSource() === 'browser'
                ? 'saved in this browser'
                : metaAppIdSource() === 'build'
                  ? 'the site default'
                  : 'not set'}
              ). If Facebook says “Invalid App ID”, press Manage Meta app id and paste the right
              number.
            </p>
          ) : null}
          {meta ? (
            <div className="space-y-1.5 rounded-md border px-2 py-2 text-[11px]">
              <Label htmlFor="instagram-account" className="text-[11px] font-medium">
                Instagram account id
              </Label>
              <Input
                id="instagram-account"
                className="h-8 max-w-[220px] text-xs"
                inputMode="numeric"
                value={igDraft}
                placeholder="17841447439636064"
                onChange={(event) => {
                  const next = event.target.value.replace(/\D/g, '');
                  setIgDraft(next);
                  saveInstagramId(next);
                }}
              />
              <p className="text-muted-foreground">
                {meta.instagramId
                  ? `Facebook reported ${meta.instagramId} for this Page. A number here is used instead.`
                  : 'Facebook reported no Instagram account for this Page. Paste the number from your Instagram professional account settings, then tick Instagram Reels below.'}
              </p>
            </div>
          ) : null}
          {meta ? (
            <Button
              size="sm"
              variant="ghost"
              className="h-7 px-2"
              onClick={disconnectMeta}
            >
              <LogOut className="h-3.5 w-3.5" />
              Sign out of Facebook
            </Button>
          ) : null}
          {showAppId || (!meta && !metaSignInReady) ? (
            <div className="space-y-1.5 rounded-md border border-amber-500/40 bg-amber-50 px-2 py-2 text-[11px] text-amber-800">
              <p className="font-medium">
                {metaSignInReady
                  ? 'Facebook is using the Meta app id shown above. If Facebook says “Invalid App ID”, replace it below with the app id from your Meta app, then press Turn on.'
                  : "Facebook sign-in needs the site's Meta app id first. It is a long number, not a secret, and it is free."}
              </p>
              <ol className="list-decimal space-y-0.5 pl-4">
                <li>Open the Meta app page and make an app of the type “Business”.</li>
                <li>
                  In that app open Settings → Basic. Copy the <span className="font-medium">App ID</span>{' '}
                  number.
                </li>
                <li>Paste the number in the box and press Turn on. The page reloads.</li>
                <li>Press Connect Facebook &amp; Instagram. Facebook asks you to press Continue.</li>
              </ol>
              <p>
                In the Meta app open Facebook Login → Settings. Put{' '}
                <span className="font-medium">https://www.pixelclip.tech/</span> in “Valid OAuth
                redirect URIs”, and set Client OAuth Login and Web OAuth Login to Yes. That is
                what lets Facebook send you back to this page.
              </p>
              <p>
                To copy the id from another browser, open this card there, press Manage Meta app id,
                then Copy id. Paste the number here and press Turn on.
              </p>
              <div className="flex flex-wrap gap-1.5">
                <Input
                  value={appIdDraft}
                  onChange={(event) => {
                    setAppIdDraft(event.target.value);
                    setAppIdError('');
                  }}
                  placeholder="Meta app id (a long number)"
                  className="h-8 max-w-[220px] bg-background text-xs"
                />
                <Button
                  size="sm"
                  className="h-8"
                  onClick={turnOnAppId}
                  disabled={appIdDraft.trim().length === 0}
                >
                  Turn on
                </Button>
                <Button size="sm" variant="outline" className="h-8" asChild>
                  <a
                    href="https://developers.facebook.com/apps/"
                    target="_blank"
                    rel="noreferrer noopener"
                  >
                    <ExternalLink className="h-3.5 w-3.5" />
                    Get an app id
                  </a>
                </Button>
                {metaAppId ? (
                  <Button size="sm" variant="outline" className="h-8" onClick={copyAppId}>
                    <Copy className="h-3.5 w-3.5" />
                    Copy id
                  </Button>
                ) : null}
              </div>
              {appIdError ? <p className="font-medium">{appIdError}</p> : null}
              <Button
                size="sm"
                variant="ghost"
                className="h-7 px-2"
                onClick={signOutAndClearAppId}
              >
                <LogOut className="h-3.5 w-3.5" />
                Reset Facebook &amp; Instagram in this browser
              </Button>
              <p>
                For every visitor, add VITE_FACEBOOK_APP_ID in Vercel as well, then redeploy.
              </p>
            </div>
          ) : null}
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

        <ClipPoolBoard
          autoSendOn={config.enabled}
          onSendBest={onSendBest}
          sending={poolSending}
        />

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
          YouTube uploads straight from this tab with your own Google sign-in. Facebook and
          Instagram use your own Facebook login too, so a clip lands on a Page you manage; the
          site's server only carries the request. TikTok, X and LinkedIn still need an approved
          developer app each, so they are not wired yet and say so before you tick them. Before a post, the
          clip's length, shape, size and words are checked against each destination: a file that
          would be refused is held, and the reason is shown. Auto-send runs while PixelClip is
          open, one clip per gap and up to the day's limit. Nothing is queued in the background, so
          a closed tab sends nothing.
        </RealityNote>
      </CardContent>
    </Card>
  );
}
