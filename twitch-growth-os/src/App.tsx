import { useCallback, useEffect, useState } from 'react';
import { Activity, Atom, FileVideo, Film, Radio, Scissors, Youtube } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { ClipStudio } from '@/components/twitch/clips/ClipStudio';
import { LiveClipsPanel } from '@/components/twitch/clips/LiveClipsPanel';
import { CommunityBuildRoom } from '@/components/twitch/community/CommunityBuildRoom';
import { VideoConverter } from '@/components/twitch/convert/VideoConverter';
import { FunnelConsole } from '@/components/twitch/funnel/FunnelConsole';
import { LiveClipper } from '@/components/twitch/live/LiveClipper';
import { LiveHostMode } from '@/components/twitch/host/LiveHostMode';
import { OpsBoard } from '@/components/twitch/ops/OpsBoard';
import { SignalLab } from '@/components/twitch/signals/SignalLab';
import { Studio } from '@/components/twitch/studio/Studio';
import { SignInBar } from '@/components/twitch/shared/SignInBar';
import {
  SiteInfoPage,
  infoPageFromHash,
  type InfoPageId,
} from '@/components/twitch/shared/SiteInfoPage';
import {
  SourceLibrary,
  type SeekRequest,
} from '@/components/twitch/sources/SourceLibrary';
import { useSignalEngine } from '@/hooks/use-signal-engine';
import { useGrowthState } from '@/lib/growth/state';
import { useLocalStorage, uid } from '@/lib/storage';
import { getRecentVideos, parseTwitchDuration, HelixError } from '@/lib/twitch/helix';
import type {
  ClipPlan,
  KickCredentials,
  TwitchVideo,
  VideoSource,
  YouTubeCredentials,
} from '@/types/twitch-growth';
import { toast } from 'sonner';

function App() {
  const growth = useGrowthState();
  const engine = useSignalEngine();
  // Terms, Privacy, Cookies, Legal Help, Accessibility and AI Help are real pages behind hash links.
  const [infoPage, setInfoPage] = useState<InfoPageId | null>(() =>
    typeof window === 'undefined' ? null : infoPageFromHash(window.location.hash),
  );
  useEffect(() => {
    const sync = () => setInfoPage(infoPageFromHash(window.location.hash));
    window.addEventListener('hashchange', sync);
    return () => window.removeEventListener('hashchange', sync);
  }, []);
  useEffect(() => {
    if (infoPage) window.scrollTo(0, 0);
  }, [infoPage]);
  // A Facebook sign-in comes back to this page with its answer after the #.
  // Open the tab that reads it, so the person sees the finished sign-in.
  const [tab, setTab] = useState(() =>
    typeof window !== 'undefined' &&
    (window.location.hash.includes('access_token=') ||
      window.location.hash.includes('error_reason='))
      ? 'studio'
      : 'live',
  );
  const [pinned, setPinned] = useState<string[]>([]);
  const [plans, setPlans] = useState<ClipPlan[]>([]);
  const [videos, setVideos] = useState<TwitchVideo[]>([]);
  const [loadingVideos, setLoadingVideos] = useState(false);
  const [sources, setSources] = useLocalStorage<VideoSource[]>('tgos.sources.v1', []);
  const [activeSourceId, setActiveSourceId] = useLocalStorage<string | null>(
    'tgos.active-source.v1',
    null,
  );
  const [youtubeCredentials, setYouTubeCredentials] = useLocalStorage<YouTubeCredentials | null>(
    'tgos.youtube.v1',
    null,
  );
  const [kickCredentials, setKickCredentials] = useLocalStorage<KickCredentials | null>(
    'tgos.kick.v1',
    null,
  );
  const [seekRequest, setSeekRequest] = useState<SeekRequest | null>(null);

  const activeSource = sources.find((source) => source.id === activeSourceId) ?? null;
  const liveChatSources = sources.filter(
    (source) => source.kind === 'youtube' && Boolean(source.liveChatId),
  );

  const togglePin = useCallback((momentId: string) => {
    setPinned((previous) =>
      previous.includes(momentId)
        ? previous.filter((id) => id !== momentId)
        : [...previous, momentId],
    );
  }, []);

  const addSource = useCallback(
    (source: VideoSource) => {
      const existing = source.url ? sources.find((item) => item.url === source.url) : undefined;
      if (existing) {
        setActiveSourceId(existing.id);
        toast.info('That link is already in your library.');
        return;
      }
      setSources([source, ...sources]);
      setActiveSourceId(source.id);
    },
    [sources, setActiveSourceId, setSources],
  );

  const updateSource = useCallback(
    (id: string, patch: Partial<VideoSource>) => {
      setSources(sources.map((source) => (source.id === id ? { ...source, ...patch } : source)));
    },
    [sources, setSources],
  );

  const removeSource = useCallback(
    (id: string) => {
      setSources(sources.filter((source) => source.id !== id));
      if (activeSourceId === id) setActiveSourceId(null);
    },
    [activeSourceId, setActiveSourceId, setSources, sources],
  );

  const seekSource = useCallback((ms: number) => {
    setSeekRequest({ ms, nonce: Date.now() });
    setTab('sources');
  }, []);

  const loadVideos = useCallback(async () => {
    if (!growth.credentials?.userId) {
      toast.error('Connect Twitch first — listing broadcasts needs a user id.');
      return;
    }
    setLoadingVideos(true);
    try {
      const list = await getRecentVideos(growth.credentials.userId, growth.credentials, 12);
      setVideos(list);
      toast.success(
        list.length === 0 ? 'No archived broadcasts on this channel.' : `Loaded ${list.length} broadcast(s).`,
      );
    } catch (error) {
      toast.error(error instanceof HelixError ? error.message : 'Could not load VODs.');
    } finally {
      setLoadingVideos(false);
    }
  }, [growth.credentials]);

  const addVodSource = useCallback(
    (video: TwitchVideo) => {
      const existing = sources.find(
        (source) => source.kind === 'twitch-vod' && source.externalId === video.id,
      );
      if (existing) {
        setActiveSourceId(existing.id);
        toast.info('That broadcast is already in your library.');
        return;
      }
      const source: VideoSource = {
        id: uid(),
        kind: 'twitch-vod',
        title: video.title,
        url: video.url,
        externalId: video.id,
        fileName: null,
        fileSize: null,
        durationS: parseTwitchDuration(video.duration) || null,
        width: null,
        height: null,
        thumbnailUrl: video.thumbnailUrl,
        addedAt: Date.now(),
        notes: '',
        hasLocalFile: false,
        liveChatId: null,
      };
      setSources([source, ...sources]);
      setActiveSourceId(source.id);
      toast.success('Added to Video sources.');
    },
    [setActiveSourceId, setSources, sources],
  );

  const captureYouTube = useCallback(
    (source: VideoSource) => {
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
      setTab('signals');
      toast.success(`Capturing “${source.title}”.`);
    },
    [engine, youtubeCredentials],
  );

  const live = engine.status === 'connected';
  // The channel name that goes on clips: the live capture, then Twitch, then Kick.
  const channel = engine.channel || growth.credentials?.login || kickCredentials?.login || '';
  const capturingLabel =
    engine.platform === 'youtube'
      ? engine.channel || 'YouTube chat'
      : engine.platform === 'kick'
        ? `Kick · ${engine.channel}`
        : `#${engine.channel}`;

  /** Back to the app: drop the hash without adding a browser history entry. */
  function closeInfo() {
    if (typeof window !== 'undefined') {
      window.history.pushState(null, '', `${window.location.pathname}${window.location.search}`);
    }
    setInfoPage(null);
  }

  if (infoPage) {
    return <SiteInfoPage page={infoPage} onBack={closeInfo} />;
  }

  return (
    <div className="min-h-screen bg-background pb-16 font-sans text-foreground">
      <div className="container mx-auto space-y-6 px-4 py-6 md:px-6 md:py-8">
        <header className="flex flex-col justify-between gap-4 border-b pb-5 md:flex-row md:items-center">
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <span className="flex h-9 w-9 items-center justify-center overflow-hidden rounded-full ring-1 ring-border">
                <img src="/logo.webp" alt="PixelClip" className="h-9 w-9 object-contain" />
              </span>
              <h1 className="text-3xl font-black tracking-tight">PixelClip</h1>
              <Badge variant="outline" className="gap-1.5">
                <Atom className="h-3 w-3" />
                QAOA clip selection
              </Badge>
              <Badge variant="outline" className="gap-1.5">
                <Youtube className="h-3 w-3" />
                Twitch · Kick · YouTube
              </Badge>
            </div>
            <p className="mt-2 max-w-2xl text-muted-foreground">
              Find the moments your chat reacted to, clip loud moments and trigger words as you
              stream, cut and caption clips in your browser, and send them to YouTube, Facebook
              and Instagram. Sign in with Twitch, Kick or Google to link your channel and post.
            </p>
          </div>

          <div className="flex flex-col items-start gap-2 md:items-end">
            <div className="flex flex-wrap gap-1.5">
              <Badge variant={live ? 'default' : 'outline'} className="gap-1.5">
                <Radio className="h-3 w-3" />
                {live ? `Capturing ${capturingLabel}` : 'Not capturing'}
              </Badge>
              {engine.report ? (
                <Badge variant="secondary" className="gap-1.5">
                  <Activity className="h-3 w-3" />
                  {engine.report.moments.length} moment(s)
                </Badge>
              ) : null}
              {sources.length > 0 ? (
                <Badge variant="outline" className="gap-1.5">
                  <Film className="h-3 w-3" />
                  {sources.length} source(s)
                </Badge>
              ) : null}
            </div>
            <p className="max-w-xs text-xs text-muted-foreground md:text-right">
              Sessions, clips, sources and sign-ins live in this browser. Sign-in is only for your
              channels and posting. No PixelClip account, no tracking.
            </p>
            <p className="flex flex-wrap gap-x-2 gap-y-1 text-xs text-muted-foreground md:justify-end">
              <a className="underline underline-offset-2 hover:text-foreground" href="#ai-help">
                AI Help
              </a>
              <span aria-hidden="true">·</span>
              <a className="underline underline-offset-2 hover:text-foreground" href="#terms">
                Terms
              </a>
              <span aria-hidden="true">·</span>
              <a className="underline underline-offset-2 hover:text-foreground" href="#privacy">
                Privacy
              </a>
              <span aria-hidden="true">·</span>
              <a className="underline underline-offset-2 hover:text-foreground" href="#cookies">
                Cookies
              </a>
              <span aria-hidden="true">·</span>
              <a className="underline underline-offset-2 hover:text-foreground" href="#legal">
                Legal Help
              </a>
              <span aria-hidden="true">·</span>
              <a
                className="underline underline-offset-2 hover:text-foreground"
                href="#accessibility"
              >
                Accessibility
              </a>
            </p>
          </div>
        </header>

        {/* Above the tabs and above the fold: a visitor opening the site sees
            the Google button without hunting for it. */}
        <SignInBar
          twitch={growth.credentials}
          onSaveTwitch={growth.saveCredentials}
          youtube={youtubeCredentials}
          onSaveYouTube={setYouTubeCredentials}
          kick={kickCredentials}
          onSaveKick={setKickCredentials}
          onOpenTab={setTab}
        />

        <Tabs value={tab} onValueChange={setTab} className="w-full">
          <TabsList className="mb-6 grid h-auto w-full grid-cols-3 gap-1 p-1 lg:grid-cols-9">
            <TabsTrigger value="live">Live</TabsTrigger>
            <TabsTrigger value="signals">
              Signals
              {engine.report ? (
                <span className="ml-1.5 rounded bg-primary/10 px-1.5 text-xs tabular-nums">
                  {engine.report.moments.length}
                </span>
              ) : null}
            </TabsTrigger>
            <TabsTrigger value="sources">
              Sources
              {sources.length > 0 ? (
                <span className="ml-1.5 rounded bg-primary/10 px-1.5 text-xs tabular-nums">
                  {sources.length}
                </span>
              ) : null}
            </TabsTrigger>
            <TabsTrigger value="convert">
              <FileVideo className="mr-1 h-3.5 w-3.5" />
              Convert
            </TabsTrigger>
            <TabsTrigger value="clips">Clips</TabsTrigger>
            <TabsTrigger value="studio">
              <Scissors className="mr-1 h-3.5 w-3.5" />
              AutoClip &amp; Publish
            </TabsTrigger>
            <TabsTrigger value="community">Community</TabsTrigger>
            <TabsTrigger value="funnel">Funnel</TabsTrigger>
            <TabsTrigger value="ops">Ops</TabsTrigger>
          </TabsList>

          {/* forceMount keeps the panel alive while another tab is open: unmounting
              it stopped the screen recorder and threw away the clips. */}
          <TabsContent
            value="live"
            forceMount
            className="space-y-6 data-[state=inactive]:hidden"
          >
            <LiveClipper onAddSource={addSource} />
            <LiveHostMode growth={growth} onNavigate={setTab} />
          </TabsContent>

          {/* forceMount keeps the all-channels feed connected while another tab
              is open. */}
          <TabsContent
            value="signals"
            forceMount
            className="space-y-6 data-[state=inactive]:hidden"
          >
            <SignalLab
              engine={engine}
              credentials={growth.credentials}
              youtubeCredentials={youtubeCredentials}
              youtubeSources={liveChatSources}
              activeSource={activeSource}
              pinned={pinned}
              onTogglePin={togglePin}
              videos={videos}
              onAddVodSource={addVodSource}
              onLoadVideos={loadVideos}
              loadingVideos={loadingVideos}
            />
          </TabsContent>

          <TabsContent value="sources" className="space-y-6">
            <SourceLibrary
              sources={sources}
              activeSourceId={activeSourceId}
              onAdd={addSource}
              onUpdate={updateSource}
              onRemove={removeSource}
              onSelect={setActiveSourceId}
              twitchCredentials={growth.credentials}
              youtubeCredentials={youtubeCredentials}
              seekRequest={seekRequest}
              onSeekHandled={() => setSeekRequest(null)}
              onCaptureLiveChat={captureYouTube}
            />
          </TabsContent>

          <TabsContent value="convert" className="space-y-6">
            <VideoConverter onAddSource={addSource} onNavigate={setTab} />
          </TabsContent>

          <TabsContent value="clips" className="space-y-6">
            <LiveClipsPanel
              title="Live clips you finished"
              description="Every clip the Live panel cut, kept in this browser. Play it, download it, or send it from AutoClip & Publish."
              emptyHint="Start a capture in the Live tab. Clips appear here the moment their cut finishes."
              channel={channel}
            />
            <ClipStudio
              report={engine.report}
              credentials={growth.credentials}
              channel={channel}
              sessionTitle={growth.activeSession?.title ?? ''}
              source={activeSource}
              pinned={pinned}
              plans={plans}
              setPlans={setPlans}
              onGoToSignals={() => setTab('signals')}
              onSeekSource={seekSource}
            />
          </TabsContent>

          {/* forceMount keeps a running clip batch alive while another tab is
              open: unmounting it threw away the queue and the finished clips. */}
          <TabsContent
            value="studio"
            forceMount
            className="space-y-6 data-[state=inactive]:hidden"
          >
            <Studio
              sources={sources}
              activeSourceId={activeSourceId}
              youtubeCredentials={youtubeCredentials}
              onSaveYouTubeCredentials={setYouTubeCredentials}
              channel={channel}
            />
          </TabsContent>

          <TabsContent value="community" className="space-y-6">
            <CommunityBuildRoom growth={growth} />
          </TabsContent>

          <TabsContent value="funnel" className="space-y-6">
            <FunnelConsole growth={growth} />
          </TabsContent>

          <TabsContent value="ops" className="space-y-6">
            <OpsBoard growth={growth} />
          </TabsContent>
        </Tabs>

        <footer className="space-y-2 border-t pt-4 text-xs text-muted-foreground">
          <p>
            PixelClip runs in your browser. Signals reads Twitch IRC, Kick public chat and YouTube
            live chat to find the moments where the room reacted, with five text signals for chat
            mood, hype, curiosity and community spread. Clip studio rebuilds the clip set and
            captions automatically from each analysis, including compound clips that weave nearby
            moments together. Clip choice is a QUBO solved with QAOA on a browser statevector
            simulator, which also gives every moment a quantum score and every clip plan a quantum
            stamp; the same circuit exports as OpenQASM 3, QUBO JSON and a Qiskit Python script for
            your own local or IBM Quantum run. Signals also has an all-channels live feed that reads
            Twitch and Kick chat together, plus your YouTube live chat when signed in. Live clipping
            hears loud moments and trigger words in a screen capture or your camera or phone, cuts
            clips on this device with FFmpeg, and burns the captions and top and bottom lines you
            choose. AutoClip &amp; Publish hears a recording on this device
            with the free Whisper speech model, writes captions and automatic titles from the words
            said, and lets you type your own title and caption lines and your own post title and
            caption for every clip. Twitch clips are created live through Twitch's API, so each one
            captures the live moment when you publish it. With your own sign-in, clips go to
            YouTube, Facebook and Instagram; nothing is posted unless you press Post or turn
            auto-send on.
            Sessions, clips, sources and sign-ins stay in this browser.
          </p>
          <p className="flex flex-wrap items-center gap-x-3 gap-y-1">
            <a className="underline underline-offset-2 hover:text-foreground" href="#terms">
              Terms of Service
            </a>
            <a className="underline underline-offset-2 hover:text-foreground" href="#privacy">
              Privacy Policy
            </a>
            <a className="underline underline-offset-2 hover:text-foreground" href="#cookies">
              Cookie Notice
            </a>
            <a className="underline underline-offset-2 hover:text-foreground" href="#legal">
              Legal Help
            </a>
            <a className="underline underline-offset-2 hover:text-foreground" href="#accessibility">
              Accessibility
            </a>
            <a className="underline underline-offset-2 hover:text-foreground" href="#ai-help">
              AI Help
            </a>
            <a
              className="underline underline-offset-2 hover:text-foreground"
              href="/overlay/setup.html"
              target="_blank"
              rel="noreferrer noopener"
            >
              Kick Overlay
            </a>
            <span>© 2026 PixelClip · pixelclip.tech</span>
            <a
              className="underline underline-offset-2 hover:text-foreground"
              href="https://github.com/pixelqrypt/social-command-center/blob/master/docs/superpowers/specs/2026-07-26-twitch-growth-os-design.md"
              target="_blank"
              rel="noreferrer noopener"
            >
              Design notes
            </a>
          </p>
        </footer>
      </div>
    </div>
  );
}

export default App;
