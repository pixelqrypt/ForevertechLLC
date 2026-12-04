import { useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Download,
  ExternalLink,
  FileVideo,
  Film,
  Link2,
  Loader2,
  Upload,
} from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Progress } from '@/components/ui/progress';
import { uid } from '@/lib/storage';
import { formatBytes, parseVideoLink, youtubeThumbnail } from '@/lib/sources/url';
import { probeBlob } from '@/lib/sources/probe';
import { putVideoFile } from '@/lib/sources/db';
import { rememberSessionFile } from '@/lib/sources/blob';
import { convertToMp4, looksLikeMp4 } from '@/lib/media/convert';
import type { VideoSource } from '@/types/twitch-growth';
import { toast } from 'sonner';
import { RealityNote, SectionHeading } from '../shared/shared';
import { HostedVideos } from './HostedVideos';

const ACCEPT = 'video/*,.mp4,.mov,.m4v,.webm,.mkv,.avi,.ogv';

/** WebAssembly keeps the whole file in memory; past this a tab fails on most machines. */
export const MAX_CONVERT_BYTES = 750 * 1024 * 1024;

/** Turn an ffmpeg failure into something a person can act on. */
export function convertErrorText(message: string): string {
  if (/memory|out of bounds|RuntimeError|Cannot enlarge/i.test(message)) {
    return `The browser ran out of memory on this file. Convert a shorter part (roughly under 10 minutes at 1080p) or a smaller copy of the video.`;
  }
  return message;
}

interface VideoConverterProps {
  onAddSource: (source: VideoSource) => void;
  onNavigate: (tab: string) => void;
}

export function VideoConverter({ onAddSource, onNavigate }: VideoConverterProps) {
  const [link, setLink] = useState('');
  const [file, setFile] = useState<File | null>(null);
  const [converting, setConverting] = useState(false);
  const [progress, setProgress] = useState(0);
  const [fetching, setFetching] = useState(false);
  const [fetchProgress, setFetchProgress] = useState(0);
  const [output, setOutput] = useState<Blob | null>(null);
  const [error, setError] = useState('');
  const [added, setAdded] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);

  const parsed = useMemo(() => parseVideoLink(link), [link]);
  const youtubeId = parsed && parsed.kind === 'youtube' ? parsed.externalId : null;
  const directLink = parsed && parsed.kind === 'direct' ? parsed.url : null;
  const streamLink = directLink ? /\.m3u8(?:[?#]|$)/i.test(directLink) : false;
  const alreadyMp4 = file ? looksLikeMp4(file) : false;
  const tooBig = file ? file.size > MAX_CONVERT_BYTES : false;
  const baseName = file ? file.name.replace(/\.[^.]+$/, '') || 'converted-video' : 'converted-video';

  function choose(next: File | null | undefined) {
    if (!next) return;
    setFile(next);
    setOutput(null);
    setError('');
    setAdded(false);
    setProgress(0);
  }

  async function run() {
    if (!file) return;
    setConverting(true);
    setError('');
    setOutput(null);
    setAdded(false);
    setProgress(0);
    if (file.size > MAX_CONVERT_BYTES) {
      setError(
        `That file is ${formatBytes(file.size)}. A browser tab cannot convert more than about 750 MB — cut a shorter piece first, or export a smaller copy.`,
      );
      setConverting(false);
      return;
    }
    try {
      const blob = alreadyMp4 ? file : await convertToMp4({ file, onProgress: setProgress });
      setOutput(blob);
      toast.success(alreadyMp4 ? 'That file is already MP4.' : 'Converted to MP4.');
    } catch (caught) {
      const message =
        caught instanceof Error && caught.message ? caught.message : 'The conversion failed.';
      setError(convertErrorText(message));
    } finally {
      setConverting(false);
      setProgress(0);
    }
  }

  async function addToSources() {
    if (!file || !output) return;
    const id = uid();
    let stored = false;
    try {
      await putVideoFile(id, output);
      stored = true;
    } catch {
      rememberSessionFile(id, output);
    }

    const probe = await probeBlob(output).catch(() => null);
    const source: VideoSource = {
      id,
      kind: 'file',
      title: `${baseName} (MP4)`,
      url: null,
      externalId: null,
      fileName: `${baseName}.mp4`,
      fileSize: output.size,
      durationS: probe?.durationS ?? null,
      width: probe?.width ?? null,
      height: probe?.height ?? null,
      thumbnailUrl: probe?.thumbnailUrl ?? null,
      addedAt: Date.now(),
      notes: '',
      hasLocalFile: stored,
      liveChatId: null,
    };

    onAddSource(source);
    setAdded(true);
    toast.success(
      stored
        ? 'Added to Sources. AutoClip can use it right away.'
        : 'Added for this session — persistent storage is unavailable in this browser.',
    );
  }

  async function fetchDirectLink(url: string) {
    setFetching(true);
    setError('');
    setFetchProgress(0);
    try {
      const response = await fetch(url);
      if (!response.ok) throw new Error(`The host answered ${response.status} for that link.`);

      const type = response.headers.get('content-type') ?? 'video/mp4';
      if (!type.startsWith('video/') && !type.startsWith('application/octet-stream')) {
        throw new Error(
          `That link returned ${type || 'no content type'}, not a video file. A page link cannot be downloaded — use a link that ends in .mp4/.webm/.mov.`,
        );
      }

      const total = Number(response.headers.get('content-length') ?? 0);
      let blob: Blob;
      if (response.body && total > 0) {
        const reader = response.body.getReader();
        const chunks: Uint8Array[] = [];
        let received = 0;
        for (;;) {
          const { done, value } = await reader.read();
          if (done) break;
          if (value) {
            chunks.push(value);
            received += value.byteLength;
            setFetchProgress(Math.min(1, received / total));
          }
        }
        blob = new Blob(chunks as BlobPart[], { type });
      } else {
        blob = await response.blob();
      }

      if (!blob.size) throw new Error('That link returned an empty file.');

      const raw = decodeURIComponent(new URL(url).pathname.split('/').pop() || 'video');
      const name = /\.[a-z0-9]{2,5}$/i.test(raw) ? raw : `${raw}.mp4`;
      choose(new File([blob], name, { type }));
      toast.success(`Downloaded ${formatBytes(blob.size)}. Press Convert to MP4.`);
    } catch (caught) {
      setError(
        caught instanceof TypeError
          ? 'That host does not let this browser download the file (CORS), or the link is wrong. A direct .mp4/.webm link from your own storage works; a YouTube or Twitch page never will.'
          : caught instanceof Error && caught.message
            ? caught.message
            : 'Could not download that link.',
      );
    } finally {
      setFetching(false);
      setFetchProgress(0);
    }
  }

  function download() {
    if (!output) return;
    const url = URL.createObjectURL(output);
    const anchor = document.createElement('a');
    anchor.href = url;
    anchor.download = `${baseName}.mp4`;
    anchor.click();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  return (
    <div className="space-y-6">
      <SectionHeading
        title="Convert a video to MP4"
        description="Paste a YouTube link or a direct video link, then turn a video file you own into an MP4 this site can cut into clips."
        actions={
          <Badge variant="outline" className="gap-1.5">
            <FileVideo className="h-3 w-3" />
            Runs on this device
          </Badge>
        }
      />

      <div className="grid gap-4 lg:grid-cols-2">
        <Card>
          <CardHeader className="pb-3">
            <CardTitle className="flex items-center gap-2 text-base">
              <Link2 className="h-4 w-4" />
              1 · Paste a link
            </CardTitle>
            <CardDescription>
              A YouTube link shows the path to your own copy. A direct .mp4/.webm link is downloaded here.
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-3">
            <div className="space-y-1.5">
              <Label htmlFor="video-link">YouTube or direct video link</Label>
              <Input
                id="video-link"
                value={link}
                onChange={(event) => setLink(event.target.value)}
                placeholder="https://www.youtube.com/watch?v=… or https://…/clip.mp4"
                autoComplete="off"
              />
            </div>

            {youtubeId ? (
              <div className="flex flex-col gap-3 rounded-md border p-2.5 sm:flex-row">
                <img
                  src={youtubeThumbnail(youtubeId, 'hq')}
                  alt=""
                  className="h-20 w-36 shrink-0 rounded object-cover"
                />
                <div className="min-w-0 space-y-1.5">
                  <p className="truncate text-xs text-muted-foreground">
                    Video id <code className="text-foreground">{youtubeId}</code>
                  </p>
                  <p className="text-xs text-muted-foreground">
                    Open the video you own in YouTube Studio, choose Download, then convert that file
                    in step 2.
                  </p>
                  <div className="flex flex-wrap gap-1.5">
                    <Button size="sm" variant="outline" asChild>
                      <a
                        href={`https://studio.youtube.com/video/${youtubeId}/edit`}
                        target="_blank"
                        rel="noreferrer noopener"
                      >
                        <Download className="h-3.5 w-3.5" />
                        YouTube Studio
                      </a>
                    </Button>
                    <Button size="sm" variant="ghost" asChild>
                      <a href={parsed?.url} target="_blank" rel="noreferrer noopener">
                        <ExternalLink className="h-3.5 w-3.5" />
                        Open on YouTube
                      </a>
                    </Button>
                    <Button size="sm" onClick={() => inputRef.current?.click()}>
                      <Upload className="h-3.5 w-3.5" />
                      Choose the MP4
                    </Button>
                  </div>
                </div>
              </div>
            ) : directLink ? (
              <div className="space-y-2 rounded-md border p-2.5">
                <p className="break-all text-xs text-muted-foreground">{directLink}</p>
                {streamLink ? (
                  <p className="text-xs text-amber-700">
                    An .m3u8 playlist is a stream, not a file. Use an .mp4, .webm or .mov link.
                  </p>
                ) : (
                  <>
                    <Button size="sm" onClick={() => void fetchDirectLink(directLink)} disabled={fetching}>
                      {fetching ? (
                        <Loader2 className="h-3.5 w-3.5 animate-spin" />
                      ) : (
                        <Download className="h-3.5 w-3.5" />
                      )}
                      {fetching ? 'Downloading…' : 'Download this video'}
                    </Button>
                    {fetching ? <Progress value={fetchProgress * 100} /> : null}
                    <p className="text-[11px] text-muted-foreground">
                      Works when the host allows browser downloads (your own storage, S3/R2, a plain web
                      server). Nothing is uploaded.
                    </p>
                  </>
                )}
              </div>
            ) : link.trim() ? (
              <p className="text-xs text-amber-700">
                That link is a web page, not a video file. A direct link ending in .mp4/.webm/.mov, or a
                YouTube link for the Studio steps, works here.
              </p>
            ) : null}

            <div className="rounded-md border border-amber-500/40 bg-amber-50 px-3 py-2 text-xs text-amber-800">
              <p className="flex items-center gap-1.5 font-medium">
                <AlertTriangle className="h-3.5 w-3.5" />
                Why a link cannot become a file by itself
              </p>
              <ol className="mt-1 list-decimal space-y-0.5 pl-5">
                <li>YouTube does not let a website download its videos, and this app does not try to.</li>
                <li>For a video you own: YouTube Studio → Content → ⋮ → Download (MP4).</li>
                <li>Then drop that file into step 2 — it is converted here, on this device.</li>
              </ol>
            </div>
          </CardContent>
        </Card>

        <Card>
          <CardHeader className="pb-3">
            <CardTitle className="flex items-center gap-2 text-base">
              <FileVideo className="h-4 w-4" />
              2 · Convert a file to MP4
            </CardTitle>
            <CardDescription>MP4, MOV, M4V, WebM, MKV or AVI. Nothing is uploaded.</CardDescription>
          </CardHeader>
          <CardContent className="space-y-3">
            <input
              ref={inputRef}
              type="file"
              accept={ACCEPT}
              className="hidden"
              onChange={(event) => {
                choose(event.target.files?.[0]);
                event.target.value = '';
              }}
            />

            <div
              className="flex flex-col items-center gap-2 rounded-lg border border-dashed px-4 py-6 text-center"
              onDragOver={(event) => event.preventDefault()}
              onDrop={(event) => {
                event.preventDefault();
                choose(event.dataTransfer.files?.[0]);
              }}
            >
              <FileVideo className="h-8 w-8 text-muted-foreground" />
              {file ? (
                <>
                  <p className="break-all text-sm font-medium">{file.name}</p>
                  <p className="text-xs text-muted-foreground">
                    {formatBytes(file.size)}
                    {alreadyMp4 ? ' · already MP4' : ' · needs converting'}
                  </p>
                </>
              ) : (
                <p className="text-sm text-muted-foreground">Drop a video here, or</p>
              )}
              <Button
                variant={file ? 'ghost' : 'outline'}
                size="sm"
                onClick={() => inputRef.current?.click()}
              >
                <Upload className="h-3.5 w-3.5" />
                {file ? 'Choose another file' : 'Choose a video'}
              </Button>
            </div>

            {tooBig ? (
              <p className="rounded-md border border-amber-500/40 bg-amber-50 px-3 py-2 text-xs text-amber-800">
                {formatBytes(file?.size ?? 0)} is too big for a browser tab (limit ~750 MB). Cut a shorter
                piece, or export a smaller copy, then drop that in.
              </p>
            ) : null}

            {file ? (
              <div className="flex flex-wrap items-center gap-2">
                <Button
                  onClick={() => void run()}
                  disabled={converting || tooBig || (alreadyMp4 && Boolean(output))}
                >
                  {converting ? (
                    <Loader2 className="h-4 w-4 animate-spin" />
                  ) : alreadyMp4 ? (
                    <CheckCircle2 className="h-4 w-4" />
                  ) : (
                    <Film className="h-4 w-4" />
                  )}
                  {converting ? 'Converting…' : alreadyMp4 ? 'Use this MP4' : 'Convert to MP4'}
                </Button>
                <span className="text-xs text-muted-foreground">
                  The first conversion downloads a ~32 MB video engine.
                </span>
              </div>
            ) : null}

            {converting ? <Progress value={progress * 100} /> : null}

            {error ? (
              <p className="rounded-md border border-destructive/40 bg-destructive/5 px-3 py-2 text-xs text-destructive">
                {error}
              </p>
            ) : null}

            {output ? (
              <div className="space-y-2 rounded-md border p-2.5">
                <p className="text-xs font-medium">
                  Ready: {baseName}.mp4 · {formatBytes(output.size)}
                </p>
                <div className="flex flex-wrap gap-1.5">
                  <Button size="sm" variant="outline" onClick={download}>
                    <Download className="h-3.5 w-3.5" />
                    Download MP4
                  </Button>
                  <Button size="sm" onClick={() => void addToSources()} disabled={added}>
                    {added ? (
                      <CheckCircle2 className="h-3.5 w-3.5" />
                    ) : (
                      <Film className="h-3.5 w-3.5" />
                    )}
                    {added ? 'Added to Sources' : 'Add to Sources'}
                  </Button>
                  {added ? (
                    <Button size="sm" variant="ghost" onClick={() => onNavigate('sources')}>
                      Open Sources
                    </Button>
                  ) : null}
                </div>
                <p className="text-[11px] text-muted-foreground">
                  The converted file stays in this browser (IndexedDB) until you remove it in Sources.
                </p>
              </div>
            ) : null}
          </CardContent>
        </Card>
      </div>

      <HostedVideos onPick={choose} />

      <RealityNote>
        Conversion runs in this browser with FFmpeg WebAssembly, so a file never leaves the device
        unless you upload it in step 3. A long or 4K video can run out of memory in a tab — use a
        shorter cut or a 1080p copy. A YouTube page still cannot be downloaded by any website; the
        MP4 has to be one you own.
      </RealityNote>
    </div>
  );
}
