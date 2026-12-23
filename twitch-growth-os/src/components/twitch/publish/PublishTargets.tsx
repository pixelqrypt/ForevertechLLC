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
import {
  googleSignInReady,
  resetGoogleConnection,
  revokeGoogleToken,
} from '@/lib/connections/google-oauth';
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
import {
  normalizeAutoPublish,
  readyDestinations,
  writeAutoPublish,
  youtubeTokenReady,
  type AutoPublishConfig,
} from '@/lib/publish/auto';
import { PLATFORMS, platformLabel } from '@/lib/publish/platforms';
import { PLATFORM_LIMITS } from '@/lib/publish/brain';
import { POOL_EVENT, readThreshold } from '@/lib/publish/pool';
import type { Privacy, PublishPlatform } from '@/lib/publish/types';
import { errorText } from '@/lib/utils';
import type { YouTubeCredentials } from '@/types/twitch-growth';
import { toast } from 'sonner';
import { RealityNote } from '@/components/twitch/shared/shared';

interface RelayStatus {
  ok?: boolean;
  switchedOn?: boolean;
  platforms?: Record<string, { ready?: boolean; missing?: string[] }>;
  upload?: { ready?: boolean };
}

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
  /** The site relay token typed here stays in this browser only. */
  const [siteTokenDraft, setSiteTokenDraft] = useState(() => config.relayToken || '');
  const [poolMin, setPoolMin] = useState(() => readThreshold());
  const [relayStatus, setRelayStatus] = useState<RelayStatus | null>(null);
  const [relayError, setRelayError] = useState('');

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
        // A connected destination joins auto-send at once, so the switch below
        // does not stay aimed at an account that is not connected.
        const nextPlatforms = [...config.platforms];
        const added: PublishPlatform[] = [];
        if (account.pageId && !nextPlatforms.includes('facebook')) {
          nextPlatforms.push('facebook');
          added.push('facebook');
        }
        const ig = account.instagramId || savedInstagramId();
        if (ig && !nextPlatforms.includes('instagram')) {
          nextPlatforms.push('instagram');
          added.push('instagram');
        }
        if (added.length > 0) applyConfig({ ...config, platforms: nextPlatforms });
        toast.success(
          page
            ? `Connected to ${page.name}.${
                added.length > 0
                  ? ` Added ${added.map(platformLabel).join(' and ')} to auto-send.`
                  : account.instagramId
                    ? ' Instagram is ready.'
                    : ''
              }`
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

  const readyNow = readyDestinations({
    youtubeReady,
    facebookPageId: meta?.pageId,
    instagramId: igDraft || meta?.instagramId,
    siteToken: savedSiteToken,
  });
  const readyKey = readyNow.join(',');

  /** Every auto-send change goes through here, so the card and other tabs agree. */
  function applyConfig(next: AutoPublishConfig) {
    const clean = normalizeAutoPublish(next);
    writeAutoPublish(clean);
    onChange(clean);
  }

  // Keep the saved selection linked to the destinations that can post right now.
  useEffect(() => {
    if (!config.enabled) return;
    const ready = readyKey ? (readyKey.split(',') as PublishPlatform[]) : [];
    const kept = config.platforms.filter((id) => ready.includes(id));
    let platforms = kept;
    if (kept.length === 0 && config.platforms.length > 0 && ready.length > 0) platforms = ready;
    if (
      platforms.length === config.platforms.length &&
      platforms.every((id, index) => id === config.platforms[index])
    ) {
      return;
    }
    applyConfig({ ...config, platforms });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [config.enabled, config.platforms, readyKey]);

  useEffect(() => {
    const refresh = () => setPoolMin(readThreshold());
    window.addEventListener(POOL_EVENT, refresh);
    window.addEventListener('storage', refresh);
    return () => {
      window.removeEventListener(POOL_EVENT, refresh);
      window.removeEventListener('storage', refresh);
    };
  }, []);

  // Shows what the site's own posting service has switched on. The route
  // returns readiness and missing names only, never a value.
  useEffect(() => {
    let alive = true;
    const controller = new AbortController();
    const timer = window.setTimeout(() => controller.abort(), 15_000);
    fetch('/api/social', { headers: { Accept: 'application/json' }, signal: controller.signal })
      .then(async (response) => {
        const text = await response.text().catch(() => '');
        let payload: RelayStatus & { message?: string } = {};
        try {
          payload = text ? (JSON.parse(text) as RelayStatus & { message?: string }) : {};
        } catch {
          payload = {};
        }
        if (!response.ok) {
          throw new Error(payload.message || `The posting service answered ${response.status}.`);
        }
        return payload;
      })
      .then((payload) => {
        if (alive) setRelayStatus(payload);
      })
      .catch((error: unknown) => {
        if (!alive) return;
        const caught = error as { name?: string; message?: string };
        setRelayError(
          caught?.name === 'AbortError'
            ? 'The posting service did not answer in 15 seconds.'
            : caught?.message || 'Could not reach the posting service.',
        );
      })
      .finally(() => window.clearTimeout(timer));
    return () => {
      alive = false;
      window.clearTimeout(timer);
      controller.abort();
    };
  }, []);

  const gapOptions = Array.from(
    new Set([0, 5, 10, 20, 30, 60, config.gapMinutes]),
  ).sort((left, right) => left - right);
  const perDayOptions = Array.from(
    new Set([1, 2, 3, 4, 6, 8, 12, config.perDay]),
  ).sort((left, right) => left - right);

  const unreadySelected = config.platforms.filter((id) => !readyFor(id));

  function togglePlatform(id: PublishPlatform) {
    if (config.platforms.includes(id)) {
      applyConfig({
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
    applyConfig({ ...config, platforms: [...config.platforms, id] });
  }

  /** One click fixes a saved selection whose destination is not set up. */
  function stopSendingUnready() {
    applyConfig({ ...config, platforms: config.platforms.filter((id) => readyFor(id)) });
  }

  /**
   * Turns auto-send on with the destinations that can really post. A switch
   * with no connected destination would do nothing, so it says what to fix.
   */
  function toggleAutoSend() {
    if (config.enabled) {
      applyConfig({ ...config, enabled: false });
      return;
    }
    if (readyNow.length === 0) {
      toast.error('Connect YouTube or Facebook & Instagram first, then turn auto-send on.');
      return;
    }
    const selected = config.platforms.filter((id) => readyNow.includes(id));
    const platforms = selected.length > 0 ? selected : readyNow;
    applyConfig({ ...config, enabled: true, platforms });
    toast.success(
      `Auto-send is on. Clips go to ${platforms.map(platformLabel).join(', ')}.`,
    );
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
    // The page reloads at once, so the next value is written before it goes.
    applyConfig(next);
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
    applyConfig({
      ...config,
      platforms: config.platforms.filter((id) => id !== 'facebook' && id !== 'instagram'),
    });
  }

  /** Saves or forgets the site relay token in this browser only. */
  function commitSiteToken(raw: string) {
    const token = raw.trim();
    const platforms = [...config.platforms];
    if (token) {
      for (const id of ['facebook', 'instagram'] as PublishPlatform[]) {
        if (!platforms.includes(id)) platforms.push(id);
      }
    } else {
      const keepFacebook = Boolean(meta?.pageId);
      const keepInstagram = Boolean(meta?.instagramId || igDraft);
      const kept = platforms.filter((id) =>
        id === 'facebook' ? keepFacebook : id === 'instagram' ? keepInstagram : true,
      );
      platforms.splice(0, platforms.length, ...kept);
    }
    applyConfig({ ...config, relayToken: token, platforms });
    setSiteTokenDraft(token);
    toast.success(
      token
        ? 'Site token saved in this browser. Facebook and Instagram can post.'
        : 'Site token cleared from this browser.',
    );
  }

  /**
   * Signs in with Google. By default it opens Google's account picker, so the
   * user can choose a different account. Pass `false` to renew the same one.
   */
  async function connectYouTube(selectAccount = true) {
    setConnecting(true);
    setConnectError('');
    try {
      const credentials = await signInWithGoogle({ selectAccount });
      onSaveYouTubeCredentials(credentials);
      if (!config.platforms.includes('youtube')) {
        applyConfig({ ...config, platforms: [...config.platforms, 'youtube'] });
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

  function disconnectYouTube() {
    void revokeGoogleToken(youtubeCredentials?.accessToken ?? '');
    onSaveYouTubeCredentials(null);
    applyConfig({
      ...config,
      platforms: config.platforms.filter((id) => id !== 'youtube'),
    });
    toast.success('Disconnected YouTube. Press “Connect YouTube” to pick another Google account.');
  }

  /**
   * Absolute sign-off, like the Facebook & Instagram reset: revokes the Google
   * token, forgets YouTube, the saved Google Client ID (the old client) and the
   * YouTube destination, then reloads clean.
   */
  function resetGoogle() {
    setConnectError('');
    applyConfig({ ...config, platforms: config.platforms.filter((id) => id !== 'youtube') });
    void resetGoogleConnection(youtubeCredentials);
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
            and LinkedIn need their own developer app, so they are not wired yet. Kick links your
            Kick channel for names and labels only: Kick has no upload endpoint for clips yet, so
            Kick is not a posting destination.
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
                  if (next && !config.platforms.includes('instagram')) {
                    applyConfig({ ...config, platforms: [...config.platforms, 'instagram'] });
                  }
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
                <>
                  <Button
                    size="sm"
                    variant="outline"
                    className="h-7 px-2"
                    onClick={() => void connectYouTube(true)}
                    disabled={connecting}
                    title="Open Google's account picker and choose another account"
                  >
                    {connecting ? (
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    ) : (
                      <Youtube className="h-3.5 w-3.5" />
                    )}
                    Switch Google account
                  </Button>
                  <Button
                    size="sm"
                    variant="ghost"
                    className="h-7 px-2"
                    onClick={() => void connectYouTube(false)}
                    disabled={connecting}
                  >
                    <RefreshCw className="h-3.5 w-3.5" />
                    Refresh sign-in
                  </Button>
                </>
              ) : null}
              <Button
                size="sm"
                variant="ghost"
                className="h-7 px-2"
                onClick={disconnectYouTube}
              >
                Disconnect YouTube
              </Button>
              <Button
                size="sm"
                variant="ghost"
                className="h-7 px-2"
                onClick={resetGoogle}
                title="Revoke the Google token, forget YouTube, the saved Google Client ID and this destination in this browser, then reload"
              >
                <LogOut className="h-3.5 w-3.5" />
                Reset Google &amp; YouTube
              </Button>
              <Button size="sm" variant="ghost" className="h-7 px-2" asChild>
                <a
                  href="https://accounts.google.com/Logout"
                  target="_blank"
                  rel="noreferrer noopener"
                  title="Sign out of the Google account in this browser, then come back and connect the account you want"
                >
                  <ExternalLink className="h-3.5 w-3.5" />
                  Sign out of Google
                </a>
              </Button>
            </div>
          ) : null}
          {!googleSignInReady && !youtubeReady ? (
            <p className="rounded-md border border-amber-500/40 bg-amber-50 px-2 py-1.5 text-[11px] text-amber-800">
              Google sign-in is not switched on for this site yet — the owner adds
              VITE_GOOGLE_CLIENT_ID and redeploys.
            </p>
          ) : null}
          {youtubeConnected && googleSignInReady ? (
            <p className="text-[11px] text-muted-foreground">
              Switch Google account opens Google’s account list. Pick another account, or choose
              “Use another account”. Reset Google &amp; YouTube removes this login and the saved
              Google Client ID and reloads; “Sign out of Google” signs out the Google account in
              this browser so the next sign-in can be a different one.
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

        <div className="space-y-1 rounded-lg border border-dashed p-3 text-[11px] text-muted-foreground">
          <p className="font-medium text-foreground">Posting service on this site</p>
          {relayError ? (
            <p className="text-amber-700">{relayError}</p>
          ) : !relayStatus ? (
            <p>Checking the posting service…</p>
          ) : (
            <>
              <p>
                Service: {relayStatus.switchedOn ? 'on' : 'off'} · Clip storage:{' '}
                {relayStatus.upload?.ready ? 'ready' : 'not ready'}.
              </p>
              <p>
                Server account:{' '}
                {(['facebook', 'instagram'] as PublishPlatform[])
                  .map(
                    (id) =>
                      `${platformLabel(id)} ${relayStatus.platforms?.[id]?.ready ? 'ready' : 'not ready'}`,
                  )
                  .join(' · ')}
              </p>
              <p>
                {savedSiteToken
                  ? 'This browser uses the saved site token. Facebook and Instagram post with the server account.'
                  : meta
                    ? 'This browser posts with your own Facebook login.'
                    : 'This browser has no posting login yet. Connect Facebook & Instagram, or save the site token below.'}
              </p>
            </>
          )}
        </div>

        <details className="rounded-lg border p-3">
          <summary className="cursor-pointer text-xs font-medium">
            Use the site&apos;s own Page account (server token)
          </summary>
          <div className="mt-2 space-y-2 text-[11px] text-muted-foreground">
            <p>
              The server can post to the site&apos;s Page and Instagram with the account saved in
              Vercel. To use it from this browser, paste the same value as SOCIAL_RELAY_TOKEN in
              Vercel. It stays in this browser only.
            </p>
            <div className="flex flex-wrap items-center gap-1.5">
              <Input
                type="password"
                value={siteTokenDraft}
                onChange={(event) => setSiteTokenDraft(event.target.value)}
                placeholder="SOCIAL_RELAY_TOKEN"
                autoComplete="off"
                className="h-8 max-w-[240px] bg-background text-xs"
              />
              <Button size="sm" className="h-8" onClick={() => commitSiteToken(siteTokenDraft)}>
                Save token
              </Button>
              {savedSiteToken ? (
                <Button size="sm" variant="ghost" className="h-8" onClick={() => commitSiteToken('')}>
                  Forget token
                </Button>
              ) : null}
            </div>
            {savedSiteToken ? (
              <p className="text-emerald-700">
                Token saved in this browser. Facebook and Instagram show as ready.
              </p>
            ) : null}
          </div>
        </details>

        <div className="space-y-3 rounded-lg border-2 border-primary/50 bg-primary/5 p-3">
          <div className="flex flex-wrap items-center gap-2">
            <Button
              size="lg"
              variant={config.enabled ? 'default' : 'outline'}
              className="h-11 gap-2 px-4 text-sm font-semibold"
              aria-pressed={config.enabled}
              onClick={toggleAutoSend}
            >
              <Send className="h-4 w-4" />
              {config.enabled ? 'Auto-send is on' : 'Auto-send finished clips'}
            </Button>
            <div className="w-40">
              <Select
                value={config.privacy}
                onValueChange={(value) => applyConfig({ ...config, privacy: value as Privacy })}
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
          <div className="grid gap-2 sm:grid-cols-2">
            <div className="space-y-1">
              <Label className="text-[11px]">Space between auto posts</Label>
              <Select
                value={String(config.gapMinutes)}
                onValueChange={(value) =>
                  applyConfig({ ...config, gapMinutes: Number(value) })
                }
              >
                <SelectTrigger className="h-8 bg-background text-xs">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {gapOptions.map((value) => (
                    <SelectItem key={value} value={String(value)}>
                      {value === 0 ? 'No wait' : `${value} min apart`}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-1">
              <Label className="text-[11px]">Most clips a day</Label>
              <Select
                value={String(config.perDay)}
                onValueChange={(value) => applyConfig({ ...config, perDay: Number(value) })}
              >
                <SelectTrigger className="h-8 bg-background text-xs">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {perDayOptions.map((value) => (
                    <SelectItem key={value} value={String(value)}>
                      {value} clip{value === 1 ? '' : 's'} a day
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          </div>
          <div className="space-y-1 text-[11px] text-muted-foreground">
            <p>
              {config.enabled
                ? `On: each clip takes its own slot, ${config.gapMinutes} min apart, up to ${config.perDay} a day, while this tab is open.`
                : 'Off: nothing is sent until you press Post or Send.'}
            </p>
            <p>
              Destinations:{' '}
              {config.platforms.length > 0
                ? config.platforms.map(platformLabel).join(', ')
                : 'none picked yet.'}
            </p>
            <p>
              Pool wait:{' '}
              {poolMin === 1
                ? 'sends as soon as one clip passes the check.'
                : `waits for ${poolMin} ready clips.`}
            </p>
            {config.enabled && readyNow.length === 0 ? (
              <p className="font-medium text-amber-700">
                Auto-send cannot send yet: connect YouTube or Facebook & Instagram above, then turn
                auto-send on again.
              </p>
            ) : null}
            {config.enabled &&
            readyNow.length > 0 &&
            config.platforms.some((id) => !readyNow.includes(id)) ? (
              <p className="text-amber-700">
                Selected but not connected:{' '}
                {
                  config.platforms
                    .filter((id) => !readyNow.includes(id))
                    .map(platformLabel)
                    .join(', ')
                }
                . It is skipped until connected.
              </p>
            ) : null}
          </div>
        </div>

        <AutoSendBoard enabled={config.enabled} config={config} />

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
