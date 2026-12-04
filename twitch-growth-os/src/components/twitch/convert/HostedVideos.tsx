import { useCallback, useEffect, useRef, useState } from 'react';
import { Download, HardDrive, Loader2, RefreshCw, Server, Trash2, Upload } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Progress } from '@/components/ui/progress';
import { formatAdded, formatBytes } from '@/lib/sources/url';
import {
  fetchHostedVideo,
  hostedVideoUrl,
  listHostedVideos,
  mediaServerBase,
  mediaServerIsSameOrigin,
  removeHostedVideo,
  uploadHostedVideo,
  type HostedVideo,
} from '@/lib/media/serverVideos';
import { toast } from 'sonner';

const ACCEPT = 'video/*,.mp4,.mov,.m4v,.webm,.mkv,.avi,.ogv';

interface HostedVideosProps {
  /** Hand a stored video back to the converter in step 2. */
  onPick: (file: File) => void;
}

function serverLabel(): string {
  return mediaServerIsSameOrigin ? 'this site' : mediaServerBase.replace(/^https?:\/\//, '');
}

export function HostedVideos({ onPick }: HostedVideosProps) {
  const [videos, setVideos] = useState<HostedVideo[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [uploading, setUploading] = useState(false);
  const [uploadProgress, setUploadProgress] = useState(0);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [readProgress, setReadProgress] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);

  const refresh = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      setVideos(await listHostedVideos());
    } catch (caught) {
      setError(
        caught instanceof Error && caught.message
          ? caught.message
          : 'The video server did not answer.',
      );
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  async function upload(file: File | null | undefined) {
    if (!file || uploading) return;
    setUploading(true);
    setUploadProgress(0);
    setError('');
    try {
      const saved = await uploadHostedVideo(file, setUploadProgress);
      setVideos((current) => [saved, ...current.filter((item) => item.id !== saved.id)]);
      toast.success(`${saved.name} is on the server. Press Use in converter.`);
    } catch (caught) {
      setError(
        caught instanceof Error && caught.message ? caught.message : 'The upload did not finish.',
      );
    } finally {
      setUploading(false);
      setUploadProgress(0);
    }
  }

  async function use(video: HostedVideo) {
    if (busyId) return;
    setBusyId(video.id);
    setReadProgress(0);
    setError('');
    try {
      const file = await fetchHostedVideo(video, setReadProgress);
      onPick(file);
      toast.success(`${video.name} is in step 2. Press Convert to MP4.`);
    } catch (caught) {
      setError(
        caught instanceof Error && caught.message ? caught.message : 'That video could not be read.',
      );
    } finally {
      setBusyId(null);
      setReadProgress(0);
    }
  }

  async function remove(video: HostedVideo) {
    if (!window.confirm(`Remove ${video.name} from the server? Anyone holding its link loses it.`)) {
      return;
    }
    setError('');
    try {
      await removeHostedVideo(video.id);
      setVideos((current) => current.filter((item) => item.id !== video.id));
      toast.success('Removed from the server.');
    } catch (caught) {
      setError(
        caught instanceof Error && caught.message ? caught.message : 'That video was not removed.',
      );
    }
  }

  return (
    <Card>
      <CardHeader className="pb-3">
        <CardTitle className="flex items-center gap-2 text-base">
          <Server className="h-4 w-4" />
          3 · Upload the MP4 to the server
        </CardTitle>
        <CardDescription>
          Add the file once and it stays on {serverLabel()} — ready for you on another device, or for
          anyone you give the link to.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-3">
        <input
          ref={inputRef}
          type="file"
          accept={ACCEPT}
          className="hidden"
          onChange={(event) => {
            void upload(event.target.files?.[0]);
            event.target.value = '';
          }}
        />

        <div
          className="flex flex-col items-center gap-2 rounded-lg border border-dashed px-4 py-5 text-center"
          onDragOver={(event) => event.preventDefault()}
          onDrop={(event) => {
            event.preventDefault();
            void upload(event.dataTransfer.files?.[0]);
          }}
        >
          <HardDrive className="h-7 w-7 text-muted-foreground" />
          <p className="text-sm text-muted-foreground">
            {uploading ? 'Uploading…' : 'Drop your downloaded MP4 here, or'}
          </p>
          <Button size="sm" variant="outline" onClick={() => inputRef.current?.click()} disabled={uploading}>
            {uploading ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Upload className="h-3.5 w-3.5" />}
            {uploading ? 'Uploading…' : 'Choose the file to upload'}
          </Button>
        </div>

        {uploading ? (
          <div className="space-y-1">
            <Progress value={uploadProgress * 100} />
            <p className="text-[11px] text-muted-foreground">
              {Math.round(uploadProgress * 100)}% sent. Keep this tab open until it finishes.
            </p>
          </div>
        ) : null}

        <div className="flex items-center justify-between gap-2">
          <p className="text-[11px] font-medium uppercase tracking-wide text-muted-foreground">
            On the server
          </p>
          <Button size="sm" variant="ghost" onClick={() => void refresh()} disabled={loading || uploading}>
            {loading ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <RefreshCw className="h-3.5 w-3.5" />}
            Refresh
          </Button>
        </div>

        {error ? (
          <p className="rounded-md border border-destructive/40 bg-destructive/5 px-3 py-2 text-xs text-destructive">
            {error}
          </p>
        ) : null}

        {loading && !videos.length ? (
          <p className="text-xs text-muted-foreground">Asking the server…</p>
        ) : videos.length ? (
          <ul className="divide-y rounded-md border">
            {videos.map((video) => (
              <li key={video.id} className="flex flex-col gap-2 p-2.5 sm:flex-row sm:items-center">
                <div className="min-w-0 flex-1">
                  <p className="truncate text-sm font-medium">{video.name}</p>
                  <p className="text-xs text-muted-foreground">
                    {formatBytes(video.size)} · added {formatAdded(video.addedAt)}
                  </p>
                </div>
                <div className="flex flex-wrap items-center gap-1.5">
                  <Button size="sm" onClick={() => void use(video)} disabled={Boolean(busyId)}>
                    {busyId === video.id ? (
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    ) : (
                      <Upload className="h-3.5 w-3.5" />
                    )}
                    {busyId === video.id ? 'Reading…' : 'Use in converter'}
                  </Button>
                  <Button size="sm" variant="outline" asChild>
                    <a href={hostedVideoUrl(video, true)} target="_blank" rel="noreferrer noopener">
                      <Download className="h-3.5 w-3.5" />
                      Download
                    </a>
                  </Button>
                  <Button
                    size="sm"
                    variant="ghost"
                    onClick={() => void remove(video)}
                    aria-label={`Remove ${video.name} from the server`}
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </Button>
                </div>
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-xs text-muted-foreground">Nothing on the server yet.</p>
        )}

        {busyId ? <Progress value={readProgress * 100} /> : null}

        <div className="rounded-md border border-amber-500/40 bg-amber-50 px-3 py-2 text-xs text-amber-800">
          <p className="flex items-center gap-1.5 font-medium">
            <Badge variant="outline" className="border-amber-600/40 text-amber-800">
              Not private
            </Badge>
            Anyone with a stored video's link can download it.
          </p>
          <p className="mt-1">
            The server keeps files on its disk: a redeploy or restart clears them, and the free
            server sleeps when idle, so the first request can take up to a minute. Conversion still
            runs in this browser — only the upload leaves your device.
          </p>
        </div>
      </CardContent>
    </Card>
  );
}
