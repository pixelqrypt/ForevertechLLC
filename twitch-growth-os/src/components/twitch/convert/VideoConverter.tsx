import { useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Download,
  ExternalLink,
  FileVideo,
  Film,
  Loader2,
  Upload,
  Youtube,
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

const ACCEPT = 'video/*,.mp4,.mov,.m4v,.webm,.mkv,.avi,.ogv';

interface VideoConverterProps {
  onAddSource: (source: VideoSource) => void;
  onNavigate: (tab: string) => void;
}

export function VideoConverter({ onAddSource, onNavigate }: VideoConverterProps) {
  const [link, setLink] = useState('');
  const [file, setFile] = useState<File | null>(null);
  const [converting, setConverting] = useState(false);
  const [progress, setProgress] = useState(0);
  const [output, setOutput] = useState<Blob | null>(null);
  const [error, setError] = useState('');
  const [added, setAdded] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);

  const parsed = useMemo(() => parseVideoLink(link), [link]);
  const youtubeId = parsed && parsed.kind === 'youtube' ? parsed.externalId : null;
  const alreadyMp4 = file ? looksLikeMp4(file) : false;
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
    try {
      const blob = alreadyMp4 ? file : await convertToMp4({ file, onProgress: setProgress });
      setOutput(blob);
      toast.success(alreadyMp4 ? 'That file is already MP4.' : 'Converted to MP4.');
    } catch (caught) {
      setError(
        caught instanceof Error && caught.message ? caught.message : 'The conversion failed.',
      );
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
        description="Check a YouTube link, then turn a video file you own into an MP4 this site can cut into clips."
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
              <Youtube className="h-4 w-4" />
              1 · Paste a YouTube link
            </CardTitle>
            <CardDescription>Check the link, then get your own copy from YouTube Studio.</CardDescription>
          </CardHeader>
          <CardContent className="space-y-3">
            <div className="space-y-1.5">
              <Label htmlFor="youtube-link">YouTube link</Label>
              <Input
                id="youtube-link"
                value={link}
                onChange={(event) => setLink(event.target.value)}
                placeholder="https://www.youtube.com/watch?v=..."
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
            ) : link.trim() ? (
              <p className="text-xs text-amber-700">
                That is not a YouTube link. Paste a watch, youtu.be, Shorts or live link.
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

            {file ? (
              <div className="flex flex-wrap items-center gap-2">
                <Button onClick={() => void run()} disabled={converting || (alreadyMp4 && Boolean(output))}>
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

      <RealityNote>
        Conversion runs in this browser with FFmpeg WebAssembly, so the file never leaves the device.
        A long or 4K video can run out of memory in a tab — use a shorter cut or a 1080p copy. A
        YouTube page still cannot be downloaded by any website; the MP4 has to be one you own.
      </RealityNote>
    </div>
  );
}
