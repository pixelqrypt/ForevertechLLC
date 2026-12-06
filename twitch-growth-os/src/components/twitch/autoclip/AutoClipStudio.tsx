import { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Download,
  ExternalLink,
  Film,
  Loader2,
  Palette,
  RefreshCw,
  Scissors,
  Send,
  Sparkles,
  Type,
  Youtube,
} from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Checkbox } from '@/components/ui/checkbox';
import { EmptyState } from '@/components/ui/empty-state';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Progress } from '@/components/ui/progress';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Textarea } from '@/components/ui/textarea';
import { useLocalStorage } from '@/lib/storage';
import { connectGoogle, googleSignInReady } from '@/lib/connections/google-oauth';
import { fetchMyChannel } from '@/lib/youtube/api';
import { loadSourceBlob } from '@/lib/sources/blob';
import { formatBytes, formatDuration, sourceKindLabel } from '@/lib/sources/url';
import { detectFromAudio } from '@/lib/autoclip/detect';
import { cuesInWindow, parseSubtitles } from '@/lib/autoclip/transcript';
import { candidatesFromKeywordCues, mergeCandidates } from '@/lib/autoclip/keyword-cues';
import { DEFAULT_KEYWORDS, formatKeywordInput, parseKeywordInput } from '@/lib/live/keywords';
import {
  assFromTemplate,
  CLIP_TEMPLATES,
  DEFAULT_TEMPLATE_ID,
  getTemplate,
  type TemplateId,
} from '@/lib/autoclip/templates';
import { extractAccent } from '@/lib/autoclip/palette';
import {
  fitMemeText,
  memeBottomReserve,
  memeIsEmpty,
  type MemeText,
} from '@/lib/autoclip/meme';
import { buildJobs, buildMetadata, clipFileName, timestampLabel } from '@/lib/autoclip/plan';
import {
  ASPECTS,
  applyExportPreset,
  DEFAULT_AUTOCLIP_SETTINGS,
  EXPORT_PRESETS,
  matchExportPreset,
  type AspectChoice,
  type AutoClipCandidate,
  type AutoClipJob,
  type AutoClipSettings,
} from '@/lib/autoclip/types';
import { ffmpegSupported, renderClip, type RenderStage } from '@/lib/autoclip/ffmpeg';
import { PLATFORMS, platformLabel } from '@/lib/publish/platforms';
import { uploadToYouTube } from '@/lib/publish/youtube';
import { postToRelay } from '@/lib/publish/relay';
import type { Privacy, PublishPlatform, PublishResult } from '@/lib/publish/types';
import type { VideoSource, YouTubeCredentials } from '@/types/twitch-growth';
import { toast } from 'sonner';
import { Panel, RealityNote, SectionHeading } from '../shared/shared';

interface AutoClipStudioProps {
  sources: VideoSource[];
  activeSourceId: string | null;
  youtubeCredentials: YouTubeCredentials | null;
  onSaveYouTubeCredentials: (credentials: YouTubeCredentials | null) => void;
}

interface RenderState {
  status: 'rendering' | 'done' | 'error';
  progress: number;
  size?: number;
  error?: string;
}

const CLIPPABLE = new Set(['file', 'direct']);

/** One meme line in the preview tile; the render itself is drawn by libass. */
function MemePreviewLine({ lines, fontSize }: { lines: string[]; fontSize: number }) {
  if (lines.length === 0) return null;
  return (
    <span
      className="block break-words"
      style={{
        color: '#fff',
        fontWeight: 900,
        lineHeight: 1.15,
        fontSize: `${Math.max(6, fontSize)}px`,
        textShadow:
          '0 0 1px #000, 1px 1px 0 #000, -1px 1px 0 #000, 1px -1px 0 #000, -1px -1px 0 #000',
      }}
    >
      {lines.map((line, index) => (
        <span key={`${index}-${line}`} className="block">
          {line}
        </span>
      ))}
    </span>
  );
}

function downloadBlob(name: string, blob: Blob): void {
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = name;
  anchor.click();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function AutoClipStudio({
  sources,
  activeSourceId,
  youtubeCredentials,
  onSaveYouTubeCredentials,
}: AutoClipStudioProps) {
  const clippable = useMemo(() => sources.filter((source) => CLIPPABLE.has(source.kind)), [sources]);
  const skipped = sources.length - clippable.length;

  const [sourceId, setSourceId] = useState(() => {
    const active = sources.find((source) => source.id === activeSourceId);
    if (active && CLIPPABLE.has(active.kind)) return active.id;
    return '';
  });
  const source = sources.find((item) => item.id === sourceId) ?? null;

  const [blob, setBlob] = useState<Blob | null>(null);
  const [loadingSource, setLoadingSource] = useState(false);
  const [loadError, setLoadError] = useState('');
  const [durationS, setDurationS] = useState<number | null>(null);

  const [settings, setSettings] = useState<AutoClipSettings>(DEFAULT_AUTOCLIP_SETTINGS);
  const [templateId, setTemplateId] = useLocalStorage<TemplateId>(
    'tgos.autoclip.template.v1',
    DEFAULT_TEMPLATE_ID,
  );
  const [accent, setAccent] = useLocalStorage('tgos.autoclip.accent.v1', '#7c3aed');
  const [memeTop, setMemeTop] = useLocalStorage('tgos.autoclip.meme-top.v1', '');
  const [memeBottom, setMemeBottom] = useLocalStorage('tgos.autoclip.meme-bottom.v1', '');
  const meme = useMemo<MemeText>(() => ({ top: memeTop, bottom: memeBottom }), [memeTop, memeBottom]);
  const memeActive = !memeIsEmpty(meme);
  const activePreset = matchExportPreset(settings);
  const frame = ASPECTS[settings.aspect];
  const previewScale = 140 / frame.width;
  const [matching, setMatching] = useState(false);
  const matchInputRef = useRef<HTMLInputElement>(null);
  const [detecting, setDetecting] = useState(false);
  const [detectProgress, setDetectProgress] = useState(0);
  const [candidates, setCandidates] = useState<AutoClipCandidate[]>([]);
  const [excluded, setExcluded] = useState<string[]>([]);

  const [transcript, setTranscript] = useState('');
  const cues = useMemo(() => (transcript.trim() ? parseSubtitles(transcript) : []), [transcript]);
  const [keywordText, setKeywordText] = useLocalStorage(
    'tgos.live.keywords.v1',
    formatKeywordInput(DEFAULT_KEYWORDS),
  );
  const keywords = useMemo(() => parseKeywordInput(keywordText), [keywordText]);
  const jobs = useMemo(
    () => buildJobs(candidates.filter((candidate) => !excluded.includes(candidate.id)), cues),
    [candidates, excluded, cues],
  );
  const topFit = useMemo(
    () => fitMemeText(meme.top.toUpperCase(), frame.width, frame.height),
    [meme.top, frame.width, frame.height],
  );
  const bottomFit = useMemo(
    () => fitMemeText(meme.bottom.toUpperCase(), frame.width, frame.height),
    [meme.bottom, frame.width, frame.height],
  );
  const memeSummary = [meme.top.trim(), meme.bottom.trim()]
    .filter(Boolean)
    .join(' / ')
    .toUpperCase();

  const [renders, setRenders] = useState<Record<string, RenderState>>({});
  const [renderStage, setRenderStage] = useState<RenderStage | null>(null);
  const [rendered, setRendered] = useState<Record<string, Blob>>({});
  const [rendering, setRendering] = useState(false);

  const [relayEndpoint, setRelayEndpoint] = useLocalStorage('tgos.publish.relay.v1', '');
  const [relayToken, setRelayToken] = useLocalStorage('tgos.publish.relay-token.v1', '');
  const [privacy, setPrivacy] = useState<Privacy>('public');
  const [platforms, setPlatforms] = useState<PublishPlatform[]>(['youtube']);
  const [postingId, setPostingId] = useState<string | null>(null);
  const [uploadProgress, setUploadProgress] = useState(0);
  const [results, setResults] = useState<Record<string, PublishResult[]>>({});
  const [connectingYouTube, setConnectingYouTube] = useState(false);
  const [connectError, setConnectError] = useState('');

  useEffect(() => {
    // Another tab (or this app's own preview frame) writing to the same
    // localStorage key can empty `sources` for one render. Dropping the work
    // in progress for that is wrong: only a real source change resets it.
    if (!source && sourceId) return;

    let cancelled = false;
    setBlob(null);
    setLoadError('');
    setDurationS(source?.durationS ?? null);
    setCandidates([]);
    setExcluded([]);
    setRenders({});
    setRendered({});
    setResults({});
    setDetectProgress(0);

    if (!source) return;

    setLoadingSource(true);
    loadSourceBlob(source)
      .then((loaded) => {
        if (cancelled) return;
        if (!loaded) {
          setLoadError(
            source.kind === 'file'
              ? 'That file is not stored on this device (it was probably added in another browser). Re-add it in Sources.'
              : 'This source has no file the browser can read. Add the video as a file, or use a direct .mp4/.webm URL.',
          );
          return;
        }
        setBlob(loaded);
      })
      .catch((error: unknown) => {
        if (!cancelled) setLoadError(error instanceof Error ? error.message : 'Could not load the video.');
      })
      .finally(() => {
        if (!cancelled) setLoadingSource(false);
      });

    return () => {
      cancelled = true;
    };
  }, [source?.id, source?.kind]);

  async function detect() {
    if (!blob) return;
    if (!ffmpegSupported()) {
      toast.error('This browser cannot run WebAssembly workers, which the clipper needs.');
      return;
    }
    setDetecting(true);
    setDetectProgress(0);
    try {
      const fromAudio = await detectFromAudio(
        blob,
        { count: settings.count, minSeconds: settings.minSeconds, maxSeconds: settings.maxSeconds },
        setDetectProgress,
      );
      const spoken = candidatesFromKeywordCues(cues, keywords, {
        minSeconds: settings.minSeconds,
        maxSeconds: settings.maxSeconds,
      });
      const found = mergeCandidates(spoken, fromAudio);
      setCandidates(found);
      setExcluded([]);
      setRenders({});
      setRendered({});
      toast.success(
        found.length === 0
          ? 'No clear loudness peaks. Try more clips, a longer window, or paste a transcript.'
          : spoken.length > 0
            ? `Found ${spoken.length} spoken trigger${spoken.length === 1 ? '' : 's'} and ${found.length - spoken.length} loud stretch${found.length - spoken.length === 1 ? '' : 'es'}.`
            : `Found ${found.length} loud stretch${found.length === 1 ? '' : 'es'} to cut.`,
      );
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Detection failed.');
    } finally {
      setDetecting(false);
      setDetectProgress(0);
    }
  }

  /** Spoken triggers come from the pasted transcript, so no audio decode is needed. */
  function detectKeywords() {
    if (cues.length === 0) {
      toast.error('Paste a transcript with timestamps first — the browser cannot transcribe the video itself.');
      return;
    }
    if (keywords.length === 0) {
      toast.error('Add at least one word that should cut a clip.');
      return;
    }
    const found = candidatesFromKeywordCues(cues, keywords, {
      minSeconds: settings.minSeconds,
      maxSeconds: settings.maxSeconds,
    });
    if (found.length === 0) {
      toast.error(
        `None of your ${keywords.length} word${keywords.length === 1 ? ' is' : 's are'} in this transcript.`,
      );
      return;
    }
    setCandidates(found);
    setExcluded([]);
    setRenders({});
    setRendered({});
    toast.success(`Found ${found.length} line${found.length === 1 ? '' : 's'} where your word is said.`);
  }

  async function renderAll() {
    if (!blob || jobs.length === 0) return;
    if (!ffmpegSupported()) {
      toast.error('This browser cannot run WebAssembly workers, which the clipper needs.');
      return;
    }
    setRendering(true);
    try {
      let clipsWithoutCaptions = 0;
      for (const job of jobs) {
        if (rendered[job.id]) continue;
        const windowCues = cues.length ? cuesInWindow(cues, job.startMs, job.endMs) : [];
        setRenders((previous) => ({ ...previous, [job.id]: { status: 'rendering', progress: 0 } }));
        try {
          const clip = await renderClip({
            file: blob,
            startMs: job.startMs,
            endMs: job.endMs,
            aspect: settings.aspect,
            cues: windowCues,
            meme,
            buildCaptions:
              settings.burnCaptions && windowCues.length > 0
                ? (width, height) =>
                    assFromTemplate(windowCues, {
                      width,
                      height,
                      clipStartMs: job.startMs,
                      templateId,
                      accent,
                      // Captions move up so the meme's bottom line stays readable.
                      reservedBottom: memeBottomReserve(meme, width, height),
                    })
                : undefined,
            onNotice: (message) => toast.warning(message),
            onStage: (next) => setRenderStage(next),
            onProgress: (ratio) =>
              setRenders((previous) => ({
                ...previous,
                [job.id]: { status: 'rendering', progress: ratio },
              })),
          });
          setRendered((previous) => ({ ...previous, [job.id]: clip }));
          setRenders((previous) => ({
            ...previous,
            [job.id]: { status: 'done', progress: 1, size: clip.size },
          }));
          if (settings.burnCaptions && windowCues.length === 0) clipsWithoutCaptions += 1;
        } catch (error) {
          setRenders((previous) => ({
            ...previous,
            [job.id]: {
              status: 'error',
              progress: 0,
              error: error instanceof Error ? error.message : 'Render failed.',
            },
          }));
        }
      }
      if (settings.burnCaptions && clipsWithoutCaptions > 0) {
        toast.warning(
          clipsWithoutCaptions === 1
            ? 'One clip had no transcript lines inside its range, so it rendered without captions. Check the transcript timings in step 5.'
            : `${clipsWithoutCaptions} clips had no transcript lines inside their range, so they rendered without captions. Check the transcript timings in step 5.`,
        );
      }
    } finally {
      setRendering(false);
      setRenderStage(null);
    }
  }

  async function matchAccent(file: File) {
    setMatching(true);
    try {
      const next = await extractAccent(file, accent);
      setAccent(next);
      setTemplateId('brand');
      toast.success(`Accent set to ${next} and the brand template selected.`);
    } catch {
      toast.error('Could not read that image.');
    } finally {
      setMatching(false);
    }
  }

  function togglePlatform(platform: PublishPlatform) {
    setPlatforms((previous) =>
      previous.includes(platform)
        ? previous.filter((item) => item !== platform)
        : [...previous, platform],
    );
  }

  async function connectYouTube() {
    setConnectingYouTube(true);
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
      toast.success(channel ? `Connected to ${channel.title}` : 'YouTube connected.');
    } catch (error) {
      setConnectError(
        error instanceof Error && error.message
          ? error.message
          : 'Could not finish the Google sign-in.',
      );
    } finally {
      setConnectingYouTube(false);
    }
  }

  async function publish(job: AutoClipJob) {
    const clip = rendered[job.id];
    if (!clip) return;
    if (platforms.length === 0) {
      toast.error('Pick at least one platform.');
      return;
    }

    const metadata = {
      ...buildMetadata(job, { sourceTitle: source?.title ?? 'this recording' }),
      privacy,
    };
    const output: PublishResult[] = [];
    setPostingId(job.id);

    try {
      if (platforms.includes('youtube')) {
        if (!youtubeCredentials?.accessToken) {
          output.push({
            platform: 'youtube',
            ok: false,
            message: 'Connect YouTube in Signals → YouTube first — uploading needs your own sign-in.',
          });
        } else {
          try {
            setUploadProgress(0);
            const uploaded = await uploadToYouTube({
              accessToken: youtubeCredentials.accessToken,
              file: clip,
              metadata,
              onProgress: setUploadProgress,
            });
            output.push({ platform: 'youtube', ok: true, url: uploaded.url, message: 'Uploaded to YouTube.' });
          } catch (error) {
            output.push({
              platform: 'youtube',
              ok: false,
              message: error instanceof Error ? error.message : 'YouTube upload failed.',
            });
          }
        }
      }

      const relayed = platforms.filter((platform) => platform !== 'youtube');
      if (relayed.length > 0) {
        if (!relayEndpoint.trim()) {
          output.push(
            ...relayed.map((platform) => ({
              platform,
              ok: false,
              message:
                'This platform blocks browser uploads. Set a relay endpoint below to post here.',
            })),
          );
        } else {
          try {
            const relayResults = await postToRelay(
              { endpoint: relayEndpoint.trim(), token: relayToken || undefined },
              {
                fileName: clipFileName(job, jobs.findIndex((item) => item.id === job.id)),
                file: clip,
                metadata,
                platforms: relayed,
              },
            );
            output.push(...relayResults);
          } catch (error) {
            const message = error instanceof Error ? error.message : 'The relay rejected the upload.';
            output.push(...relayed.map((platform) => ({ platform, ok: false, message })));
          }
        }
      }
    } finally {
      setPostingId(null);
      setUploadProgress(0);
      setResults((previous) => ({ ...previous, [job.id]: output }));
    }
  }

  return (
    <div className="space-y-6">
      <SectionHeading
        title="AutoClip"
        description="Cut your recording into short clips in the browser: find the loud stretches, reframe to 9:16, burn captions from a transcript, then post."
        actions={
          <Badge variant="outline" className="gap-1.5">
            <Sparkles className="h-3 w-3" />
            FFmpeg in the browser
          </Badge>
        }
      />

      <div className="grid gap-4 lg:grid-cols-3">
        <div className="space-y-4 lg:col-span-2">
          <Card>
            <CardHeader className="pb-3">
              <CardTitle className="flex items-center gap-2 text-base">
                <Film className="h-4 w-4" />
                1 · Source
              </CardTitle>
              <CardDescription>
                A local video file or a direct .mp4/.webm URL — the same media as the Sources tab.
              </CardDescription>
            </CardHeader>
            <CardContent className="space-y-3">
              {clippable.length === 0 ? (
                <EmptyState
                  title="No clippable source yet"
                  description="Add a video file (or a direct video URL) in Sources. YouTube and Twitch pages are not downloadable by the browser — add the file instead."
                  icon={<Film className="h-8 w-8" />}
                />
              ) : (
                <div className="flex flex-col gap-2 sm:flex-row sm:items-end">
                  <div className="flex-1 space-y-1.5">
                    <Label>Video</Label>
                    <Select value={sourceId} onValueChange={setSourceId}>
                      <SelectTrigger>
                        <SelectValue placeholder="Pick a source" />
                      </SelectTrigger>
                      <SelectContent>
                        {clippable.map((item) => (
                          <SelectItem key={item.id} value={item.id}>
                            {item.title} · {sourceKindLabel(item.kind)}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </div>
                  <Badge variant="outline" className="h-9 gap-1.5 px-3">
                    {loadingSource ? (
                      <Loader2 className="h-3 w-3 animate-spin" />
                    ) : (
                      <CheckCircle2 className="h-3 w-3" />
                    )}
                    {blob ? formatBytes(blob.size) : 'no bytes'}
                    {durationS ? ` · ${formatDuration(durationS)}` : ''}
                  </Badge>
                </div>
              )}

              {loadError ? (
                <p className="flex items-start gap-2 rounded-md border border-amber-500/40 bg-amber-50 px-3 py-2 text-xs text-amber-800">
                  <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                  {loadError}
                </p>
              ) : null}

              {skipped > 0 ? (
                <p className="text-xs text-muted-foreground">
                  {skipped} source{skipped === 1 ? '' : 's'} in your library cannot be clipped here (page links
                  such as YouTube or Twitch — download the video first).
                </p>
              ) : null}
            </CardContent>
          </Card>

          <Card>
            <CardHeader className="pb-3">
              <CardTitle className="flex items-center gap-2 text-base">
                <Scissors className="h-4 w-4" />
                2 · Detect moments
              </CardTitle>
              <CardDescription>
                Ranks sustained loudness in the audio track. It does not understand speech — paste a transcript
                below for captions and smarter titles.
              </CardDescription>
            </CardHeader>
            <CardContent className="space-y-3">
              <div className="space-y-1.5">
                <Label>Platform preset</Label>
                <div className="flex flex-wrap gap-1.5">
                  {EXPORT_PRESETS.map((preset) => {
                    const selected = activePreset?.id === preset.id;
                    return (
                      <Button
                        key={preset.id}
                        type="button"
                        size="sm"
                        variant={selected ? 'default' : 'outline'}
                        aria-pressed={selected}
                        title={preset.note}
                        onClick={() => setSettings(applyExportPreset(settings, preset))}
                      >
                        {preset.label}
                      </Button>
                    );
                  })}
                </div>
                <p className="text-[11px] text-muted-foreground">
                  {activePreset
                    ? activePreset.note
                    : 'A preset sets the canvas and the clip length in one click; the fields below fine-tune it.'}
                </p>
              </div>

              <div className="grid gap-3 sm:grid-cols-3">
                <div className="space-y-1.5">
                  <Label>Clips</Label>
                  <Select
                    value={String(settings.count)}
                    onValueChange={(value) => setSettings({ ...settings, count: Number(value) })}
                  >
                    <SelectTrigger>
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      {[1, 2, 3, 4, 5, 6].map((count) => (
                        <SelectItem key={count} value={String(count)}>
                          {count}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
                <div className="space-y-1.5">
                  <Label>Aspect</Label>
                  <Select
                    value={settings.aspect}
                    onValueChange={(value) => setSettings({ ...settings, aspect: value as AspectChoice })}
                  >
                    <SelectTrigger>
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      {(Object.keys(ASPECTS) as AspectChoice[]).map((aspect) => (
                        <SelectItem key={aspect} value={aspect}>
                          {ASPECTS[aspect].label}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
                <div className="space-y-1.5">
                  <Label>Clip length (s)</Label>
                  <div className="flex items-center gap-2">
                    <Input
                      type="number"
                      min={5}
                      max={120}
                      value={settings.minSeconds}
                      onChange={(event) =>
                        setSettings({ ...settings, minSeconds: Number(event.target.value) || 5 })
                      }
                    />
                    <span className="text-xs text-muted-foreground">to</span>
                    <Input
                      type="number"
                      min={5}
                      max={180}
                      value={settings.maxSeconds}
                      onChange={(event) =>
                        setSettings({ ...settings, maxSeconds: Number(event.target.value) || 45 })
                      }
                    />
                  </div>
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <Button onClick={() => void detect()} disabled={!blob || detecting || loadingSource}>
                  {detecting ? <Loader2 className="h-4 w-4 animate-spin" /> : <Sparkles className="h-4 w-4" />}
                  Detect moments
                </Button>
                {candidates.length > 0 ? (
                  <Button variant="ghost" onClick={() => void detect()} disabled={detecting}>
                    <RefreshCw className="h-4 w-4" />
                    Re-run
                  </Button>
                ) : null}
                <label className="flex items-center gap-2 text-sm text-muted-foreground">
                  <Checkbox
                    checked={settings.burnCaptions}
                    onCheckedChange={(checked) => setSettings({ ...settings, burnCaptions: checked === true })}
                  />
                  Burn captions
                </label>
              </div>

              {detecting ? <Progress value={detectProgress * 100} /> : null}
            </CardContent>
          </Card>

          <Card>
            <CardHeader className="pb-3">
              <CardTitle className="flex items-center gap-2 text-base">
                <Palette className="h-4 w-4" />
                3 · Look
              </CardTitle>
              <CardDescription>
                Caption style burned into the render. The tiles are CSS approximations; libass draws the real
                thing.
              </CardDescription>
            </CardHeader>
            <CardContent className="space-y-3">
              <div className="grid gap-2 sm:grid-cols-3">
                {CLIP_TEMPLATES.map((template) => {
                  const selected = templateId === template.id;
                  const preview = template.preview;
                  return (
                    <button
                      key={template.id}
                      type="button"
                      onClick={() => setTemplateId(template.id)}
                      aria-pressed={selected}
                      className={`rounded-lg border p-1.5 text-left transition-colors ${
                        selected ? 'border-primary bg-primary/5' : 'hover:border-muted-foreground/40'
                      }`}
                    >
                      <span
                        className="relative flex h-20 items-end justify-center overflow-hidden rounded px-2 py-2"
                        style={{ background: preview.backdrop }}
                      >
                        <span
                          style={{
                            color: preview.box ? preview.box.color : preview.color,
                            textShadow: preview.textShadow,
                            fontSize: preview.fontSize,
                            fontWeight: preview.fontWeight,
                            textTransform: preview.textTransform,
                            letterSpacing: preview.letterSpacing,
                            background: preview.box?.background,
                            padding: preview.box?.padding,
                            borderRadius: preview.box?.radius,
                            lineHeight: 1.1,
                            textAlign: 'center',
                          }}
                        >
                          your best moment
                        </span>
                        {template.id === 'brand' ? (
                          <span
                            className="absolute right-1.5 top-1.5 h-2.5 w-2.5 rounded-full ring-1 ring-white/70"
                            style={{ background: accent }}
                          />
                        ) : null}
                      </span>
                      <span className="mt-1 block text-xs font-medium">{template.name}</span>
                    </button>
                  );
                })}
              </div>

              <p className="text-xs text-muted-foreground">{getTemplate(templateId).description}</p>

              <div className="flex flex-wrap items-end gap-2">
                <div className="space-y-1.5">
                  <Label htmlFor="accent-color">Accent</Label>
                  <input
                    id="accent-color"
                    type="color"
                    value={accent}
                    onChange={(event) => setAccent(event.target.value)}
                    className="h-9 w-14 cursor-pointer rounded border bg-transparent p-0.5"
                  />
                </div>
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => matchInputRef.current?.click()}
                  disabled={matching}
                >
                  {matching ? <Loader2 className="h-4 w-4 animate-spin" /> : <Palette className="h-4 w-4" />}
                  Match a screenshot
                </Button>
                <input
                  ref={matchInputRef}
                  type="file"
                  accept="image/*"
                  className="hidden"
                  onChange={(event) => {
                    const file = event.target.files?.[0];
                    if (file) void matchAccent(file);
                    event.target.value = '';
                  }}
                />
              </div>
              <p className="text-[11px] text-muted-foreground">
                Match a screenshot (a frame, cover or brand sheet) and the app takes its main vivid colour for the
                brand and neon templates. Nothing is uploaded.
              </p>
            </CardContent>
          </Card>

          <Card>
            <CardHeader className="pb-3">
              <CardTitle className="flex items-center gap-2 text-base">
                <Type className="h-4 w-4" />
                4 · Meme text (optional)
              </CardTitle>
              <CardDescription>
                Classic meme lines burned over the whole clip: white bold capitals with a black
                outline. Empty fields add nothing.
              </CardDescription>
            </CardHeader>
            <CardContent className="space-y-3">
              <div className="flex flex-col gap-4 sm:flex-row">
                <div
                  className="flex w-[140px] shrink-0 flex-col justify-between self-start overflow-hidden rounded border bg-gradient-to-b from-zinc-700 to-zinc-950 p-1.5 text-center"
                  style={{ aspectRatio: `${frame.width} / ${frame.height}` }}
                  aria-label="Meme placement preview"
                >
                  <div>
                    <MemePreviewLine
                      lines={topFit.lines}
                      fontSize={topFit.fontSize * previewScale}
                    />
                  </div>
                  <div className="flex flex-1 items-center justify-center">
                    {topFit.lines.length === 0 && bottomFit.lines.length === 0 ? (
                      <span className="text-[9px] text-white/40">no meme text</span>
                    ) : null}
                  </div>
                  <div>
                    <MemePreviewLine
                      lines={bottomFit.lines}
                      fontSize={bottomFit.fontSize * previewScale}
                    />
                  </div>
                </div>

                <div className="min-w-0 flex-1 space-y-3">
                  <div className="space-y-1.5">
                    <Label htmlFor="meme-top">Top line</Label>
                    <Input
                      id="meme-top"
                      value={memeTop}
                      onChange={(event) => setMemeTop(event.target.value)}
                      placeholder="WHEN THE CLIP FINALLY LANDS"
                      maxLength={120}
                    />
                  </div>
                  <div className="space-y-1.5">
                    <Label htmlFor="meme-bottom">Bottom line</Label>
                    <Input
                      id="meme-bottom"
                      value={memeBottom}
                      onChange={(event) => setMemeBottom(event.target.value)}
                      placeholder="GG"
                      maxLength={120}
                    />
                  </div>

                  {topFit.truncated || bottomFit.truncated ? (
                    <p className="rounded-md border border-amber-500/40 bg-amber-50 px-3 py-2 text-xs text-amber-800">
                      One line is too long for this frame at a readable size, so it will be cut with
                      … in the render. Shorten it to keep every word.
                    </p>
                  ) : null}

                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-[11px] text-muted-foreground">
                      Text is uppercased in the render. Captions shift above the bottom line when
                      both are on.
                    </span>
                    {memeActive ? (
                      <Button
                        size="sm"
                        variant="ghost"
                        onClick={() => {
                          setMemeTop('');
                          setMemeBottom('');
                        }}
                      >
                        Clear
                      </Button>
                    ) : null}
                  </div>
                </div>
              </div>
            </CardContent>
          </Card>

          <Card>
            <CardHeader className="pb-3">
              <CardTitle className="flex items-center gap-2 text-base">5 · Transcript (optional)</CardTitle>
              <CardDescription>
                Paste an .srt / .vtt file or transcript text. Captions and titles come only from these lines.
              </CardDescription>
            </CardHeader>
            <CardContent className="space-y-2">
              <Textarea
                value={transcript}
                onChange={(event) => setTranscript(event.target.value)}
                rows={5}
                placeholder={'00:01:02,500 --> 00:01:06,000\nwe are so back'}
                className="font-mono text-xs"
              />
              <div className="flex items-center justify-between text-xs text-muted-foreground">
                <span>
                  {cues.length} cue{cues.length === 1 ? '' : 's'} parsed
                </span>
                {transcript ? (
                  <Button variant="ghost" size="sm" onClick={() => setTranscript('')}>
                    Clear
                  </Button>
                ) : null}
              </div>

              <div className="space-y-2 border-t pt-3">
                <Label htmlFor="clip-keywords" className="text-xs">
                  Words that cut a clip
                </Label>
                <Textarea
                  id="clip-keywords"
                  value={keywordText}
                  onChange={(event) => setKeywordText(event.target.value)}
                  rows={3}
                  spellCheck
                  placeholder="clip this, clip it, clipea esto, 剪这段"
                  className="font-mono text-xs"
                />
                <div className="flex flex-wrap items-center gap-2">
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={detectKeywords}
                    disabled={cues.length === 0}
                  >
                    <Sparkles className="h-3.5 w-3.5" />
                    Find spoken words
                  </Button>
                  <span className="text-[11px] text-muted-foreground">
                    {keywords.length} word{keywords.length === 1 ? '' : 's'} · shared with the Live
                    tab
                  </span>
                </div>
                <p className="text-[11px] text-muted-foreground">
                  This reads the transcript above, so a source needs subtitles for words to be
                  found. The browser cannot transcribe a video file by itself — without a transcript,
                  detection is loudness only.
                </p>
              </div>
            </CardContent>
          </Card>
        </div>

        <div className="space-y-4">
          <Panel
            title="Clips"
            description={
              candidates.length === 0
                ? 'Detected moments appear here. Nothing is generated until you ask.'
                : `${jobs.length} selected · ${ASPECTS[settings.aspect].label} · ${getTemplate(templateId).name}${memeActive ? ' · meme text' : ''}`
            }
            actions={
              <Button
                size="sm"
                onClick={() => void renderAll()}
                disabled={!blob || jobs.length === 0 || rendering}
              >
                {rendering ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Scissors className="h-3.5 w-3.5" />}
                Render
              </Button>
            }
          >
            {renderStage ? (
              <p className="mb-2 text-[11px] text-muted-foreground">
                {renderStage === 'engine'
                  ? 'Loading the video engine — 32 MB, downloaded once.'
                  : renderStage === 'preparing'
                    ? 'Preparing the clip…'
                    : 'Encoding the clip…'}
              </p>
            ) : null}
            {candidates.length === 0 ? (
              <EmptyState
                title="No moments yet"
                description="Run detection on a file above. Detection needs an audio track the browser can decode."
                icon={<Scissors className="h-8 w-8" />}
              />
            ) : (
              <ul className="space-y-3">
                {jobs.map((job, index) => {
                  const state = renders[job.id];
                  const clip = rendered[job.id];
                  const jobResults = results[job.id];
                  const captionLines = cuesInWindow(cues, job.startMs, job.endMs).length;
                  return (
                    <li key={job.id} className="rounded-lg border p-3">
                      <div className="flex items-start gap-2">
                        {!state && !clip ? (
                          <Checkbox
                            className="mt-1"
                            checked={!excluded.includes(job.id)}
                            onCheckedChange={(checked) =>
                              setExcluded((previous) =>
                                checked === true
                                  ? previous.filter((id) => id !== job.id)
                                  : [...previous, job.id],
                              )
                            }
                          />
                        ) : null}
                        <div className="min-w-0 flex-1">
                          <p className="truncate text-sm font-medium">{job.title}</p>
                          <p className="text-xs text-muted-foreground">
                            {timestampLabel(job.startMs)} → {timestampLabel(job.endMs)} ·{' '}
                            {Math.round((job.endMs - job.startMs) / 1000)}s · score {Math.round(job.score)}
                          </p>
                          <p className="mt-1 text-xs text-muted-foreground">{job.reason}</p>
                          {job.caption ? (
                            <p className="mt-1 line-clamp-2 text-xs italic text-muted-foreground">
                              “{job.caption}”
                            </p>
                          ) : null}
                          <p
                            className={`mt-1 text-[11px] ${
                              settings.burnCaptions && captionLines === 0
                                ? 'text-amber-700'
                                : 'text-muted-foreground'
                            }`}
                          >
                            {!settings.burnCaptions
                              ? 'Captions are off — this clip renders clean.'
                              : captionLines === 0
                                ? 'No transcript lines in this range — this clip renders without captions.'
                                : `${captionLines} transcript line${captionLines === 1 ? '' : 's'} will be burned in.`}
                          </p>
                          {memeActive ? (
                            <p className="mt-0.5 text-[11px] text-muted-foreground">
                              Meme text burns in: {memeSummary}
                            </p>
                          ) : null}
                        </div>
                      </div>

                      {state?.status === 'rendering' ? <Progress className="mt-2" value={state.progress * 100} /> : null}
                      {state?.status === 'error' ? (
                        <p className="mt-2 text-xs text-destructive">{state.error}</p>
                      ) : null}

                      {clip && state?.status === 'done' ? (
                        <div className="mt-2 space-y-2">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <Button size="sm" variant="outline" onClick={() => downloadBlob(clipFileName(job, index), clip)}>
                              <Download className="h-3.5 w-3.5" />
                              {formatBytes(state.size ?? clip.size)}
                            </Button>
                            <Button
                              size="sm"
                              onClick={() => void publish(job)}
                              disabled={postingId !== null || platforms.length === 0}
                            >
                              {postingId === job.id ? (
                                <Loader2 className="h-3.5 w-3.5 animate-spin" />
                              ) : (
                                <Send className="h-3.5 w-3.5" />
                              )}
                              Post
                            </Button>
                          </div>

                          {postingId === job.id && uploadProgress > 0 ? (
                            <Progress value={uploadProgress * 100} />
                          ) : null}

                          {jobResults?.length ? (
                            <ul className="space-y-1">
                              {jobResults.map((result) => (
                                <li key={result.platform} className="text-xs">
                                  {result.ok ? (
                                    <span className="text-emerald-700">
                                      {platformLabel(result.platform)}:{' '}
                                      {result.url ? (
                                        <a className="underline" href={result.url} target="_blank" rel="noreferrer noopener">
                                          {result.url}
                                        </a>
                                      ) : (
                                        result.message
                                      )}
                                    </span>
                                  ) : (
                                    <span className="text-amber-700">
                                      {platformLabel(result.platform)}: {result.message}
                                    </span>
                                  )}
                                </li>
                              ))}
                            </ul>
                          ) : null}
                        </div>
                      ) : null}
                    </li>
                  );
                })}
              </ul>
            )}
          </Panel>

          <Card>
            <CardHeader className="pb-3">
              <CardTitle className="flex items-center gap-2 text-base">
                <Send className="h-4 w-4" />
                6 · Publishing
              </CardTitle>
              <CardDescription>
                Connect the accounts you post from, then press Post on a rendered clip.
              </CardDescription>
            </CardHeader>
            <CardContent className="space-y-4">
              <div className="space-y-2">
                <Label>Connect your accounts</Label>
                <div className="grid grid-cols-2 gap-1.5">
                  {PLATFORMS.filter(
                    (platform) => platform.connectUrl && platform.id !== 'youtube',
                  ).map((platform) => (
                    <Button
                      key={platform.id}
                      variant="outline"
                      size="sm"
                      className="justify-start"
                      asChild
                    >
                      <a href={platform.connectUrl} target="_blank" rel="noreferrer noopener">
                        <ExternalLink className="h-3.5 w-3.5" />
                        {platform.label}
                      </a>
                    </Button>
                  ))}
                </div>
                <p className="text-[11px] text-muted-foreground">
                  Each button opens that site in a new tab so you can sign in or connect the account.
                </p>
              </div>

              <div className="space-y-2 rounded-md border p-2.5">
                <p className="flex items-center gap-1.5 text-xs font-medium">
                  <Youtube className="h-3.5 w-3.5" />
                  YouTube
                </p>
                {youtubeCredentials?.accessToken ? (
                  <>
                    <p className="text-xs text-muted-foreground">
                      Connected
                      {youtubeCredentials.channelTitle ? ` as ${youtubeCredentials.channelTitle}` : ''}. The
                      sign-in must include youtube.upload.
                    </p>
                    <div className="flex flex-wrap gap-1.5">
                      {googleSignInReady ? (
                        <Button
                          size="sm"
                          variant="outline"
                          onClick={() => void connectYouTube()}
                          disabled={connectingYouTube}
                        >
                          {connectingYouTube ? (
                            <Loader2 className="h-3.5 w-3.5 animate-spin" />
                          ) : (
                            <RefreshCw className="h-3.5 w-3.5" />
                          )}
                          Reconnect
                        </Button>
                      ) : null}
                      <Button
                        size="sm"
                        variant="ghost"
                        onClick={() => onSaveYouTubeCredentials(null)}
                        disabled={connectingYouTube}
                      >
                        Disconnect
                      </Button>
                    </div>
                  </>
                ) : googleSignInReady ? (
                  <>
                    <Button size="sm" onClick={() => void connectYouTube()} disabled={connectingYouTube}>
                      {connectingYouTube ? (
                        <Loader2 className="h-3.5 w-3.5 animate-spin" />
                      ) : (
                        <Youtube className="h-3.5 w-3.5" />
                      )}
                      Connect with Google
                    </Button>
                    <p className="text-xs text-muted-foreground">
                      Opens Google’s own window and asks only for youtube.readonly and youtube.upload.
                    </p>
                  </>
                ) : (
                  <p className="rounded-md border border-amber-500/40 bg-amber-50 px-2 py-1.5 text-xs text-amber-800">
                    Google sign-in is not switched on for this site yet — the owner adds
                    VITE_GOOGLE_CLIENT_ID and redeploys. The YouTube button above opens YouTube meanwhile.
                  </p>
                )}
                {connectError ? <p className="text-xs text-destructive">{connectError}</p> : null}
              </div>

              <div className="space-y-2">
                <Label>Post to</Label>
                <div className="flex flex-wrap gap-1.5">
                  {PLATFORMS.map((platform) => {
                    const selected = platforms.includes(platform.id);
                    return (
                      <Button
                        key={platform.id}
                        type="button"
                        size="sm"
                        variant={selected ? 'default' : 'outline'}
                        aria-pressed={selected}
                        title={platform.requirement}
                        onClick={() => togglePlatform(platform.id)}
                      >
                        {platform.label}
                      </Button>
                    );
                  })}
                </div>
                <p className="text-[11px] text-muted-foreground">
                  Filled buttons are where Post sends. YouTube uploads from this tab; the rest need your relay.
                </p>
              </div>

              <div className="space-y-1.5">
                <Label>Privacy</Label>
                <Select value={privacy} onValueChange={(value) => setPrivacy(value as Privacy)}>
                  <SelectTrigger>
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="public">Public</SelectItem>
                    <SelectItem value="unlisted">Unlisted</SelectItem>
                    <SelectItem value="private">Private</SelectItem>
                  </SelectContent>
                </Select>
              </div>

              <details className="rounded-md border px-3 py-2">
                <summary className="cursor-pointer text-xs font-medium">Advanced: your own relay</summary>
                <div className="mt-3 space-y-2">
                  <Input
                    value={relayEndpoint}
                    onChange={(event) => setRelayEndpoint(event.target.value)}
                    placeholder="https://your-relay.example.com/publish"
                  />
                  <Input
                    type="password"
                    value={relayToken}
                    onChange={(event) => setRelayToken(event.target.value)}
                    placeholder="Bearer token (optional)"
                    autoComplete="off"
                  />
                  <p className="text-[11px] text-muted-foreground">
                    TikTok, Instagram, X, Facebook and LinkedIn refuse cross-origin uploads, so the clip goes to
                    your relay, which posts with your own app credentials. The request contract is in the
                    README.
                  </p>
                </div>
              </details>

              <RealityNote>
                Rendering happens on this device; nothing is uploaded until you press Post. Detection is a
                loudness heuristic, captions are only what your transcript says, and a platform can still reject
                a clip for its own reasons.
              </RealityNote>
            </CardContent>
          </Card>
        </div>
      </div>
    </div>
  );
}
