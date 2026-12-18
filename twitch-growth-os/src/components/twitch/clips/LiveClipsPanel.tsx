/**
 * Finished live clips, read back from the browser's own store.
 *
 * Used by the Clips tab (Play / Download / Remove) and by AutoClip & Publish
 * (the same, plus Send). Bytes are loaded only when a clip is played or
 * downloaded, so a dozen clips do not all sit in memory.
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import { Download, Film, Loader2, Play, Send, Trash2 } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { EmptyState } from '@/components/ui/empty-state';
import { Progress } from '@/components/ui/progress';
import {
  deleteStoredClip,
  listStoredClips,
  storedClipBlob,
  type StoredLiveClip,
} from '@/lib/live/clip-store';
import { liveClipMetadata } from '@/lib/publish/auto';
import type { PublishResult } from '@/lib/publish/types';
import { TitleAndPostCard } from '../shared/TitleAndPostCard';
import { toast } from 'sonner';

export function formatClipSize(bytes: number): string {
  if (bytes <= 0) return '0 MB';
  const mb = bytes / 1_048_576;
  return mb >= 10 ? `${Math.round(mb)} MB` : `${mb.toFixed(1)} MB`;
}

interface LiveClipsPanelProps {
  title: string;
  description: string;
  /** Channel handle, used in the post title and text. */
  channel?: string;
  /** Omit to hide the Send button (the Clips tab keeps sending in Publish). */
  onSend?: (clip: StoredLiveClip) => void;
  sendingId?: string | null;
  sendProgress?: number;
  results?: Record<string, PublishResult[]>;
  emptyHint: string;
}

export function LiveClipsPanel({
  title,
  description,
  channel,
  onSend,
  sendingId,
  sendProgress,
  results,
  emptyHint,
}: LiveClipsPanelProps) {
  const [clips, setClips] = useState<StoredLiveClip[]>([]);
  const [playingId, setPlayingId] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  const urlsRef = useRef<Map<string, string>>(new Map());

  const reload = useCallback(() => setClips(listStoredClips()), []);

  useEffect(() => {
    reload();
    const urls = urlsRef.current;
    return () => {
      for (const url of urls.values()) URL.revokeObjectURL(url);
      urls.clear();
    };
  }, [reload]);

  // Another tab finishing a clip, or a send, should show up here.
  useEffect(() => {
    const onStorage = () => reload();
    window.addEventListener('storage', onStorage);
    window.addEventListener('focus', onStorage);
    return () => {
      window.removeEventListener('storage', onStorage);
      window.removeEventListener('focus', onStorage);
      reload();
    };
  }, [reload]);

  async function play(clip: StoredLiveClip) {
    if (playingId === clip.id) {
      setPlayingId(null);
      return;
    }
    if (urlsRef.current.has(clip.id)) {
      setPlayingId(clip.id);
      return;
    }
    setBusyId(clip.id);
    const blob = await storedClipBlob(clip.id);
    setBusyId(null);
    if (!blob) {
      toast.error('The file is no longer on this device. Send or download clips while they are listed.');
      return;
    }
    urlsRef.current.set(clip.id, URL.createObjectURL(blob));
    setPlayingId(clip.id);
  }

  async function download(clip: StoredLiveClip) {
    let url = urlsRef.current.get(clip.id);
    if (!url) {
      setBusyId(clip.id);
      const blob = await storedClipBlob(clip.id);
      setBusyId(null);
      if (!blob) {
        toast.error('The file is no longer on this device.');
        return;
      }
      url = URL.createObjectURL(blob);
      urlsRef.current.set(clip.id, url);
    }
    const anchor = document.createElement('a');
    anchor.href = url;
    anchor.download = `live-clip-${clip.id}.${clip.ext}`;
    document.body.appendChild(anchor);
    anchor.click();
    anchor.remove();
  }

  async function remove(clip: StoredLiveClip) {
    await deleteStoredClip(clip.id);
    const url = urlsRef.current.get(clip.id);
    if (url) {
      URL.revokeObjectURL(url);
      urlsRef.current.delete(clip.id);
    }
    if (playingId === clip.id) setPlayingId(null);
    reload();
    toast.success('Clip removed from this browser.');
  }

  return (
    <Card>
      <CardHeader className="pb-3">
        <CardTitle className="flex items-center gap-2 text-base">
          <Film className="h-4 w-4" />
          {title}
        </CardTitle>
        <CardDescription>{description}</CardDescription>
      </CardHeader>
      <CardContent className="space-y-2">
        {clips.length === 0 ? (
          <EmptyState
            title="No finished live clips yet"
            description={emptyHint}
            icon={<Film className="h-8 w-8" />}
          />
        ) : (
          <ul className="space-y-2">
            {clips.map((clip) => {
              const sent = results?.[clip.id];
              const url = urlsRef.current.get(clip.id) ?? null;
              // The card reads the manual title and caption by itself; this stays automatic text.
              const meta = liveClipMetadata(clip, channel ?? '', 'public', { manual: false });
              // A caption warning belongs in the card, not in a second yellow box.
              const captionNote = /captions were skipped|has no subtitles/i.test(clip.note);
              // The same reason usually applies to every relayed platform, so
              // group it instead of repeating one sentence three times.
              const failures: { message: string; platforms: string[] }[] = [];
              for (const result of sent ?? []) {
                if (result.ok) continue;
                const hit = failures.find((item) => item.message === result.message);
                if (hit) hit.platforms.push(result.platform);
                else failures.push({ message: result.message, platforms: [result.platform] });
              }
              return (
                <li key={clip.id} className="rounded-lg border p-2.5">
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div className="min-w-0">
                      <p className="truncate text-sm font-medium">{clip.title}</p>
                      <p className="text-xs text-muted-foreground">
                        {new Date(clip.createdAt).toLocaleString()} · {clip.seconds}s ·{' '}
                        {formatClipSize(clip.size)} · {clip.ext.toUpperCase()}
                      </p>
                      <TitleAndPostCard
                        title={meta.title}
                        text={meta.description}
                        burned={clip.cues?.length ? { captions: true } : null}
                        captionLines={clip.cues?.length ?? 0}
                        captionNote={captionNote ? clip.note : undefined}
                        captionId={clip.id}
                      />
                      {clip.note && !captionNote ? (
                        <p className="mt-1 text-[11px] text-amber-700">{clip.note}</p>
                      ) : null}
                      {sent ? (
                        <p className="mt-1 flex flex-wrap items-center gap-1.5 text-[11px]">
                          {sent.map((result) => (
                            <Badge
                              key={`${clip.id}-${result.platform}`}
                              variant={result.ok ? 'secondary' : 'outline'}
                              className={result.ok ? '' : 'text-amber-700'}
                            >
                              {result.ok ? 'sent' : 'failed'} · {result.platform}
                            </Badge>
                          ))}
                        </p>
                      ) : null}
                      {failures.length > 0 ? (
                        <ul className="mt-1 space-y-0.5 text-[11px] text-amber-700">
                          {failures.map((failure) => (
                            <li key={failure.message}>
                              <span className="font-medium">
                                {failure.platforms.join(', ')}:
                              </span>{' '}
                              {failure.message}
                            </li>
                          ))}
                        </ul>
                      ) : null}
                    </div>
                    <div className="flex flex-wrap gap-1.5">
                      <Button
                        size="sm"
                        variant="outline"
                        className="h-7 px-2"
                        onClick={() => void play(clip)}
                        disabled={busyId === clip.id}
                      >
                        {busyId === clip.id ? (
                          <Loader2 className="h-3.5 w-3.5 animate-spin" />
                        ) : (
                          <Play className="h-3.5 w-3.5" />
                        )}
                        {playingId === clip.id ? 'Hide' : 'Play'}
                      </Button>
                      <Button
                        size="sm"
                        variant="ghost"
                        className="h-7 px-2"
                        onClick={() => void download(clip)}
                        disabled={busyId === clip.id}
                      >
                        <Download className="h-3.5 w-3.5" />
                        Download
                      </Button>
                      {onSend ? (
                        <Button
                          size="sm"
                          className="h-7 px-2"
                          onClick={() => onSend(clip)}
                          disabled={sendingId !== null}
                        >
                          {sendingId === clip.id ? (
                            <Loader2 className="h-3.5 w-3.5 animate-spin" />
                          ) : (
                            <Send className="h-3.5 w-3.5" />
                          )}
                          Send
                        </Button>
                      ) : null}
                      <Button
                        size="sm"
                        variant="ghost"
                        className="h-7 px-2 text-destructive"
                        onClick={() => void remove(clip)}
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                        Remove
                      </Button>
                    </div>
                  </div>
                  {sendingId === clip.id && typeof sendProgress === 'number' ? (
                    <Progress className="mt-2" value={sendProgress * 100} />
                  ) : null}
                  {playingId === clip.id && url ? (
                    <video className="mt-2 w-full rounded" controls autoPlay src={url} />
                  ) : null}
                  {sent?.filter((result) => result.ok && result.url).length ? (
                    <p className="mt-1 text-[11px]">
                      {sent
                        .filter((result) => result.ok && result.url)
                        .map((result) => (
                          <a
                            key={`${clip.id}-link-${result.platform}`}
                            href={result.url}
                            target="_blank"
                            rel="noreferrer noopener"
                            className="mr-2 underline"
                          >
                            Open on {result.platform}
                          </a>
                        ))}
                    </p>
                  ) : null}
                </li>
              );
            })}
          </ul>
        )}
      </CardContent>
    </Card>
  );
}
