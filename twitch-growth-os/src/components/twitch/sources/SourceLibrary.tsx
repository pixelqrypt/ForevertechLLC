import { useEffect, useMemo, useRef, useState } from 'react';
import {
  ExternalLink,
  Film,
  HardDrive,
  Link2,
  Loader2,
  Play,
  Radio,
  Trash2,
  Upload,
  Youtube,
} from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { EmptyState } from '@/components/ui/empty-state';
import { uid } from '@/lib/storage';
import {
  embedUrl,
  formatAdded,
  formatBytes,
  formatDuration,
  parseVideoLink,
  sourceKindLabel,
  timestampUrl,
  youtubeThumbnail,
} from '@/lib/sources/url';
import { deleteVideoFile, getVideoFile, putVideoFile } from '@/lib/sources/db';
import { forgetSessionFile, rememberSessionFile, sessionFile } from '@/lib/sources/blob';
import { probeFile, probeUrl } from '@/lib/sources/probe';
import { getVideoById, parseTwitchDuration } from '@/lib/twitch/helix';
import { fetchVideo, YouTubeError, studioEditorUrl } from '@/lib/youtube/api';
import type {
  TwitchCredentials,
  VideoSource,
  YouTubeCredentials,
} from '@/types/twitch-growth';
import { toast } from 'sonner';
import { Panel, RealityNote, SectionHeading, Stat } from '../shared/shared';

export interface SeekRequest {
  ms: number;
  nonce: number;
}

interface SourceLibraryProps {
  sources: VideoSource[];
  activeSourceId: string | null;
  onAdd: (source: VideoSource) => void;
  onUpdate: (id: string, patch: Partial<VideoSource>) => void;
  onRemove: (id: string) => void;
  onSelect: (id: string | null) => void;
  twitchCredentials: TwitchCredentials | null;
  youtubeCredentials: YouTubeCredentials | null;
  seekRequest: SeekRequest | null;
  onSeekHandled: () => void;
  onCaptureLiveChat: (source: VideoSource) => void;
}

const VIDEO_EXTENSION = /\.(mp4|webm|mov|m4v|mkv|ogv|avi)$/i;

function hostLabel(url: string): string {
  try {
    return new URL(url).hostname.replace(/^www\./, '');
  } catch {
    return url;
  }
}

export function SourceLibrary({
  sources,
  activeSourceId,
  onAdd,
  onUpdate,
  onRemove,
  onSelect,
  twitchCredentials,
  youtubeCredentials,
  seekRequest,
  onSeekHandled,
  onCaptureLiveChat,
}: SourceLibraryProps) {
  const [url, setUrl] = useState('');
  const [busy, setBusy] = useState(false);
  const [dragging, setDragging] = useState(false);
  const [objectUrl, setObjectUrl] = useState<string | null>(null);
  const [seekMs, setSeekMs] = useState(0);
  const videoRef = useRef<HTMLVideoElement>(null);
  // Inside the panel's preview iframe the system file dialog is suppressed, so
  // paste and drag/drop are first-class ways to add a file.
  const [inFrame] = useState(
    () => typeof window !== 'undefined' && window.self !== window.top,
  );

  const active = sources.find((source) => source.id === activeSourceId) ?? null;

  const totals = useMemo(
    () => ({
      local: sources.filter((source) => source.kind === 'file').length,
      bytes: sources.reduce((total, source) => total + (source.fileSize ?? 0), 0),
      timed: sources.filter((source) => source.durationS).length,
    }),
    [sources],
  );

  /* Load a stored blob for the active local file. */
  useEffect(() => {
    let cancelled = false;
    const holder: { url: string | null } = { url: null };
    setObjectUrl(null);
    setSeekMs(0);

    if (active && (active.kind === 'file' || active.hasLocalFile)) {
      const id = active.id;
      void (async () => {
        const blob = sessionFile(id) ?? (await getVideoFile(id).catch(() => null));
        if (!blob || cancelled) return;
        holder.url = URL.createObjectURL(blob);
        setObjectUrl(holder.url);
      })();
    }

    return () => {
      cancelled = true;
      if (holder.url) URL.revokeObjectURL(holder.url);
    };
  }, [active?.id, active?.kind, active?.hasLocalFile]);

  /* Apply a seek request coming from Signals or Clips. */
  const seekHandledRef = useRef(onSeekHandled);
  seekHandledRef.current = onSeekHandled;
  useEffect(() => {
    if (!seekRequest) return;
    setSeekMs(seekRequest.ms);
    const video = videoRef.current;
    if (video) {
      try {
        video.currentTime = seekRequest.ms / 1000;
      } catch {
        // Metadata may not be loaded yet; the objectUrl effect retries.
      }
    }
    seekHandledRef.current();
  }, [seekRequest]);

  useEffect(() => {
    if (objectUrl && seekMs > 0 && videoRef.current) {
      try {
        videoRef.current.currentTime = seekMs / 1000;
      } catch {
        // Ignore: the browser will clamp once metadata is available.
      }
    }
  }, [objectUrl, seekMs]);

  async function addFromUrl() {
    const parsed = parseVideoLink(url);
    if (!parsed) {
      toast.error('Paste a full video URL (https://…).');
      return;
    }

    setBusy(true);
    let title = hostLabel(parsed.url);
    let durationS: number | null = null;
    let width: number | null = null;
    let height: number | null = null;
    let thumbnailUrl =
      parsed.kind === 'youtube' && parsed.externalId ? youtubeThumbnail(parsed.externalId) : null;
    let liveChatId: string | null = null;
    let metadataNote = '';

    try {
      if (parsed.kind === 'youtube' && parsed.externalId) {
        if (youtubeCredentials?.apiKey || youtubeCredentials?.accessToken) {
          const video = await fetchVideo(parsed.externalId, youtubeCredentials);
          if (video) {
            title = video.title;
            durationS = video.durationS;
            thumbnailUrl = video.thumbnailUrl ?? thumbnailUrl;
            liveChatId = video.liveChatId;
          }
        } else {
          metadataNote = 'Add a YouTube API key to load the real title and duration.';
        }
      } else if (parsed.kind === 'twitch-vod' && parsed.externalId && twitchCredentials) {
        const video = await getVideoById(parsed.externalId, twitchCredentials);
        if (video) {
          title = video.title;
          durationS = parseTwitchDuration(video.duration) || null;
          thumbnailUrl = video.thumbnailUrl;
        }
      } else if (parsed.kind === 'direct') {
        const probe = await probeUrl(parsed.url);
        durationS = probe.durationS;
        width = probe.width;
        height = probe.height;
        thumbnailUrl = probe.thumbnailUrl;
      } else if (parsed.kind === 'other' || parsed.kind === 'vimeo' || parsed.kind === 'twitch-clip') {
        metadataNote = 'This site does not expose metadata to the browser; the link is saved as-is.';
      }
    } catch (error) {
      metadataNote =
        error instanceof YouTubeError
          ? error.message
          : 'Metadata lookup failed; the link was still saved.';
    }

    const source: VideoSource = {
      id: uid(),
      kind: parsed.kind,
      title,
      url: parsed.url,
      externalId: parsed.externalId,
      fileName: null,
      fileSize: null,
      durationS,
      width,
      height,
      thumbnailUrl,
      addedAt: Date.now(),
      notes: metadataNote,
      hasLocalFile: false,
      liveChatId,
    };

    onAdd(source);
    onSelect(source.id);
    setUrl('');
    setBusy(false);
    toast.success(
      metadataNote ? `Added ${sourceKindLabel(source.kind).toLowerCase()} — ${metadataNote}` : 'Source added.',
    );
  }

  async function addFromFile(file: File) {
    if (!file.type.startsWith('video/') && !VIDEO_EXTENSION.test(file.name)) {
      toast.error('That file is not a video.');
      return;
    }

    setBusy(true);
    try {
      const probe = await probeFile(file);
      const id = uid();
      let stored = false;
      try {
        await putVideoFile(id, file);
        stored = true;
      } catch {
        rememberSessionFile(id, file);
      }

      const source: VideoSource = {
        id,
        kind: 'file',
        title: file.name.replace(/\.[^.]+$/, '') || file.name,
        url: null,
        externalId: null,
        fileName: file.name,
        fileSize: file.size,
        durationS: probe.durationS,
        width: probe.width,
        height: probe.height,
        thumbnailUrl: probe.thumbnailUrl,
        addedAt: Date.now(),
        notes: '',
        hasLocalFile: stored,
        liveChatId: null,
      };

      onAdd(source);
      onSelect(id);
      toast.success(
        stored
          ? 'Added. The file stays on this device in IndexedDB — it is never uploaded.'
          : 'Added for this session. Persistent storage is unavailable in this browser.',
      );
    } finally {
      setBusy(false);
    }
  }

  const addFromFileRef = useRef(addFromFile);
  addFromFileRef.current = addFromFile;
  useEffect(() => {
    const onPaste = (event: ClipboardEvent) => {
      const pasted = Array.from(event.clipboardData?.files ?? []);
      const file = pasted.find((item) => item.type.startsWith('video/')) ?? pasted[0];
      if (!file) return;
      if (!file.type.startsWith('video/') && !VIDEO_EXTENSION.test(file.name)) return;
      event.preventDefault();
      void addFromFileRef.current(file);
    };
    window.addEventListener('paste', onPaste);
    return () => window.removeEventListener('paste', onPaste);
  }, []);

  async function removeSource(source: VideoSource) {
    forgetSessionFile(source.id);
    await deleteVideoFile(source.id).catch(() => undefined);
    onRemove(source.id);
  }

  const embed = active ? embedUrl(active, seekMs) : null;
  const seekLink = active ? timestampUrl(active, seekMs) : null;
  const isLocalPlayable = active?.kind === 'file' || Boolean(active?.hasLocalFile);

  return (
    <div className="space-y-6">
      <SectionHeading
        title="Video sources"
        description="Bring a YouTube, Twitch or Vimeo link, a direct video URL, or a video file from this device. Links give exact timestamps; files let AutoClip hear, caption and cut clips in this browser."
        actions={
          <Badge variant="outline" className="gap-1.5">
            <Film className="h-3 w-3" />
            {sources.length} source{sources.length === 1 ? '' : 's'}
          </Badge>
        }
      />

      <div className="grid gap-3 sm:grid-cols-3">
        <Stat label="Sources" value={sources.length} hint={`${totals.timed} with known duration`} />
        <Stat label="Local files" value={totals.local} hint="stored on this device" />
        <Stat label="Local bytes" value={formatBytes(totals.bytes)} hint="never uploaded" />
      </div>

      <div className="grid gap-4 lg:grid-cols-2">
        <Card>
          <CardHeader className="pb-3">
            <CardTitle className="flex items-center gap-2 text-base">
              <Link2 className="h-4 w-4" />
              Add a video link
            </CardTitle>
            <CardDescription>
              YouTube, Twitch VOD or clip, Vimeo, a direct .mp4/.webm URL, or any other page containing a video.
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-3">
            <div className="flex flex-col gap-2 sm:flex-row sm:items-end">
              <div className="flex-1 space-y-1.5">
                <Label htmlFor="source-url">Video URL</Label>
                <Input
                  id="source-url"
                  value={url}
                  onChange={(event) => setUrl(event.target.value)}
                  onKeyDown={(event) => {
                    if (event.key === 'Enter') void addFromUrl();
                  }}
                  placeholder="https://www.youtube.com/watch?v=…"
                  autoComplete="off"
                />
              </div>
              <Button onClick={() => void addFromUrl()} disabled={busy || !url.trim()}>
                {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Link2 className="h-4 w-4" />}
                Add link
              </Button>
            </div>
            <RealityNote>
              A link gives exact timestamps and playback. Chat-based moments come from chat; to find
              loud moments from sound, add the video file or a direct .mp4/.webm link and use
              AutoClip. The browser cannot pull a Twitch, Kick or YouTube stream by link.
            </RealityNote>
          </CardContent>
        </Card>

        <Card>
          <CardHeader className="pb-3">
            <CardTitle className="flex items-center gap-2 text-base">
              <Upload className="h-4 w-4" />
              Add a video file
            </CardTitle>
            <CardDescription>
              Any local video file — mp4, webm, mov, mkv. It stays on this device in IndexedDB.
            </CardDescription>
          </CardHeader>
          <CardContent>
            <label
              onDragOver={(event) => {
                event.preventDefault();
                setDragging(true);
              }}
              onDragLeave={() => setDragging(false)}
              onDrop={(event) => {
                event.preventDefault();
                setDragging(false);
                const file = event.dataTransfer.files?.[0];
                if (file) void addFromFile(file);
              }}
              className={`flex cursor-pointer flex-col items-center justify-center gap-2 rounded-lg border-2 border-dashed px-4 py-8 text-center transition-colors focus-within:border-primary ${
                dragging ? 'border-primary bg-primary/5' : 'border-muted-foreground/25'
              }`}
            >
              <HardDrive className="h-6 w-6 text-muted-foreground" />
              <p className="text-sm">Drop a video here, or paste one (Ctrl/⌘+V)</p>
              <span
                className={`inline-flex h-8 items-center gap-1.5 rounded-md border bg-background px-3 text-xs font-medium ${busy ? 'opacity-60' : ''}`}
              >
                {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Upload className="h-4 w-4" />}
                Choose file
              </span>
              <input
                type="file"
                accept="video/*"
                className="sr-only"
                disabled={busy}
                onChange={(event) => {
                  const file = event.target.files?.[0];
                  if (file) void addFromFile(file);
                  event.target.value = '';
                }}
              />
              {inFrame ? (
                <span className="text-[11px] text-muted-foreground">
                  Preview frames can block the system file dialog. Dragging or pasting always works, or open the
                  app in its own tab.
                </span>
              ) : null}
            </label>
            <RealityNote>
              Large files count against this browser’s storage quota and never leave the device. Deleting a source
              removes its stored bytes.
            </RealityNote>
          </CardContent>
        </Card>
      </div>

      <div className="grid gap-4 lg:grid-cols-5">
        <div className="space-y-2 lg:col-span-2">
          {sources.length === 0 ? (
            <EmptyState
              title="No sources yet"
              description="Add a YouTube or Twitch link and clip plans deep-link to the exact second. Add a file so AutoClip can hear it, caption it and cut clips on this device."
              icon={<Film className="h-8 w-8" />}
            />
          ) : (
            <ul className="space-y-2">
              {sources.map((source) => {
                const isActive = source.id === activeSourceId;
                return (
                  <li
                    key={source.id}
                    className={`rounded-lg border p-2.5 transition-colors ${
                      isActive ? 'border-primary bg-primary/5' : ''
                    }`}
                  >
                    <div className="flex gap-2.5">
                      <div className="relative h-14 w-24 shrink-0 overflow-hidden rounded bg-muted">
                        {source.thumbnailUrl ? (
                          <img
                            src={source.thumbnailUrl}
                            alt=""
                            className="h-full w-full object-cover"
                            loading="lazy"
                          />
                        ) : (
                          <div className="flex h-full items-center justify-center text-muted-foreground">
                            {source.kind === 'youtube' ? (
                              <Youtube className="h-5 w-5" />
                            ) : (
                              <Film className="h-5 w-5" />
                            )}
                          </div>
                        )}
                      </div>
                      <div className="min-w-0 flex-1">
                        <p className="truncate text-sm font-medium" title={source.title}>
                          {source.title}
                        </p>
                        <p className="truncate text-xs text-muted-foreground">
                          {sourceKindLabel(source.kind)}
                          {source.durationS ? ` · ${formatDuration(source.durationS)}` : ''}
                          {source.fileSize ? ` · ${formatBytes(source.fileSize)}` : ''}
                        </p>
                        <p className="truncate text-[11px] text-muted-foreground">
                          {source.kind === 'file' ? source.fileName : hostLabel(source.url ?? '')} ·{' '}
                          {formatAdded(source.addedAt)}
                        </p>
                      </div>
                    </div>

                    <div className="mt-2 flex flex-wrap gap-1">
                      <Button
                        size="sm"
                        variant={isActive ? 'default' : 'outline'}
                        className="h-7 px-2"
                        onClick={() => onSelect(isActive ? null : source.id)}
                      >
                        <Play className="h-3.5 w-3.5" />
                        {isActive ? 'Selected' : 'Use'}
                      </Button>
                      {source.liveChatId ? (
                        <Button
                          size="sm"
                          variant="outline"
                          className="h-7 px-2"
                          onClick={() => onCaptureLiveChat(source)}
                        >
                          <Radio className="h-3.5 w-3.5" />
                          Capture chat
                        </Button>
                      ) : null}
                      {source.url ? (
                        <Button size="icon" variant="ghost" className="h-7 w-7" asChild>
                          <a href={source.url} target="_blank" rel="noreferrer noopener" aria-label="Open source">
                            <ExternalLink className="h-3.5 w-3.5" />
                          </a>
                        </Button>
                      ) : null}
                      <Button
                        size="icon"
                        variant="ghost"
                        className="h-7 w-7 text-destructive"
                        onClick={() => void removeSource(source)}
                        aria-label="Remove source"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </Button>
                    </div>
                  </li>
                );
              })}
            </ul>
          )}
        </div>

        <div className="lg:col-span-3">
          <Panel
            title={active ? active.title : 'Player'}
            description={
              active
                ? `${sourceKindLabel(active.kind)}${active.notes ? ` · ${active.notes}` : ''}`
                : 'Select a source to play it and jump to clip timestamps.'
            }
            actions={
              active ? (
                <div className="flex gap-1">
                  {seekLink ? (
                    <Button size="sm" variant="outline" asChild>
                      <a href={seekLink} target="_blank" rel="noreferrer noopener">
                        <ExternalLink className="h-3.5 w-3.5" />
                        {formatDuration(Math.round(seekMs / 1000))}
                      </a>
                    </Button>
                  ) : null}
                  {active.kind === 'youtube' && active.externalId ? (
                    <Button size="sm" variant="ghost" asChild>
                      <a href={studioEditorUrl(active.externalId)} target="_blank" rel="noreferrer noopener">
                        Studio
                      </a>
                    </Button>
                  ) : null}
                  <Button size="sm" variant="ghost" onClick={() => setSeekMs(0)}>
                    Restart
                  </Button>
                </div>
              ) : null
            }
          >
            {!active ? (
              <div className="flex h-[260px] items-center justify-center rounded-md border border-dashed text-sm text-muted-foreground">
                No source selected
              </div>
            ) : isLocalPlayable ? (
              objectUrl ? (
                <video
                  ref={videoRef}
                  src={objectUrl}
                  controls
                  playsInline
                  className="max-h-[420px] w-full rounded-md bg-black"
                />
              ) : (
                <div className="flex h-[260px] items-center justify-center rounded-md border border-dashed px-4 text-center text-sm text-muted-foreground">
                  Loading the stored file… if this stays empty, the file was added in another browser and is not on
                  this device.
                </div>
              )
            ) : active.kind === 'other' ? (
              <div className="flex h-[260px] flex-col items-center justify-center gap-2 rounded-md border border-dashed px-4 text-center text-sm text-muted-foreground">
                <p>This site cannot be embedded here.</p>
                {active.url ? (
                  <Button size="sm" variant="outline" asChild>
                    <a href={active.url} target="_blank" rel="noreferrer noopener">
                      <ExternalLink className="h-4 w-4" />
                      Open the page
                    </a>
                  </Button>
                ) : null}
              </div>
            ) : embed && active.kind !== 'direct' ? (
              <div className="aspect-video w-full overflow-hidden rounded-md bg-black">
                <iframe
                  key={`${active.id}-${seekMs}`}
                  src={embed}
                  title={active.title}
                  className="h-full w-full"
                  allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture"
                  allowFullScreen
                />
              </div>
            ) : active.kind === 'direct' && active.url ? (
              <video ref={videoRef} src={active.url} controls playsInline className="max-h-[420px] w-full rounded-md bg-black" />
            ) : (
              <div className="flex h-[260px] items-center justify-center rounded-md border border-dashed px-4 text-center text-sm text-muted-foreground">
                No player available for this link.
              </div>
            )}
          </Panel>

          {active?.kind === 'youtube' && active.liveChatId ? (
            <div className="mt-3">
              <RealityNote>
                This video is live. “Capture chat” starts YouTube live chat polling for this broadcast and stops by
                itself when the stream ends.
              </RealityNote>
            </div>
          ) : null}
        </div>
      </div>

      {active ? (
        <div className="space-y-2">
          <Label htmlFor="source-notes">Notes for this source</Label>
          <Input
            id="source-notes"
            value={active.notes}
            onChange={(event) => onUpdate(active.id, { notes: event.target.value })}
            placeholder="What is this recording? Which segment matters?"
          />
        </div>
      ) : null}
    </div>
  );
}
