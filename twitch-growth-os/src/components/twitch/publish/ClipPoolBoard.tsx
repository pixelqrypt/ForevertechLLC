/**
 * The clip pool card.
 *
 * It shows the clips the app has checked but not posted, how many of them are
 * good enough, and what the pool waits for. Nothing here sends a clip itself:
 * the Studio tab owns the send, and this card asks it to release the best ones.
 *
 * The Instagram Reels pool is shown on its own because Reels has its own
 * window: 3 to 60 seconds, 9:16, at least 720 pixels wide. A long or wide clip
 * stays in the shared pool for the other platforms, and one press cuts a
 * separate 59 second vertical copy for Instagram only.
 */
import { useEffect, useState } from 'react';
import { Boxes, CheckCircle2, Clock, Film, Loader2, Scissors, Send, Trash2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Progress } from '@/components/ui/progress';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { ffmpegSupported, renderClip, type RenderStage } from '@/lib/autoclip/ffmpeg';
import { MIN_CLIP_SECONDS } from '@/lib/autoclip/types';
import { readClip } from '@/lib/autoclip/session';
import { saveStoredClip, storedClipBlob, type StoredLiveClip } from '@/lib/live/clip-store';
import { liveClipMetadata } from '@/lib/publish/auto';
import { decide, probeClip, readHistory } from '@/lib/publish/brain';
import {
  addToPool,
  clearPool,
  entryFromDecision,
  heldMessage,
  MAX_POOL_MIN,
  MIN_POOL_MIN,
  POOL_EVENT,
  poolStatus,
  readPool,
  reelsMessage,
  writeThreshold,
  type PoolEntry,
  type PoolStatus,
} from '@/lib/publish/pool';
import {
  INSTAGRAM_CUT_MS,
  instagramCutId,
  instagramWindow,
} from '@/lib/publish/instagram';
import { toast } from 'sonner';

interface ClipPoolBoardProps {
  /** True when the card's auto-send switch is on. */
  autoSendOn: boolean;
  /** Releases the best ready clips, through the Studio tab's own sender. */
  onSendBest?: () => void;
  /** True while a release is running. */
  sending?: boolean;
}

function statusOf(): PoolStatus {
  return poolStatus();
}

function firstReason(entry: PoolEntry): string {
  if (entry.verdict === 'hold' && entry.reasons.length === 0) {
    return 'The check did not pass this clip.';
  }
  return entry.reasons[0] ?? 'The check passed this clip.';
}

/** Why Instagram Reels refuses this clip, or null when it takes it. */
function reelsRefusal(entry: PoolEntry): string | null {
  return entry.refused.find((row) => row.platform === 'instagram')?.message ?? null;
}

function stageText(stage: RenderStage | null, progress: number): string {
  const percent = Math.round(progress * 100);
  if (stage === 'engine') return 'Loading the video engine (32 MB, once)…';
  if (stage === 'preparing') return 'Preparing the Instagram cut…';
  if (stage === 'encoding') return `Cutting the Instagram copy… ${percent}%`;
  return 'Starting the Instagram cut…';
}

export function ClipPoolBoard({ autoSendOn, onSendBest, sending = false }: ClipPoolBoardProps) {
  const [pool, setPool] = useState<PoolStatus>(() => statusOf());
  const [entries, setEntries] = useState<PoolEntry[]>(() => readPool());
  const [cuttingId, setCuttingId] = useState<string | null>(null);
  const [cutProgress, setCutProgress] = useState(0);
  const [cutStage, setCutStage] = useState<RenderStage | null>(null);

  useEffect(() => {
    const refresh = () => {
      setPool(statusOf());
      setEntries(readPool());
    };
    window.addEventListener(POOL_EVENT, refresh);
    window.addEventListener('storage', refresh);
    return () => {
      window.removeEventListener(POOL_EVENT, refresh);
      window.removeEventListener('storage', refresh);
    };
  }, []);

  const word =
    entries.length === 0
      ? 'Pool is empty.'
      : pool.enough
        ? `Pool: ${pool.ready} of ${pool.threshold} ready — the best clip can go.`
        : `Pool: ${pool.ready} of ${pool.threshold} ready — nothing posts yet.`;

  const reelsReady = entries.filter((entry) => pool.reels.readyIds.includes(entry.id));
  const reelsRefused = entries.filter((entry) => pool.reels.refusedIds.includes(entry.id));

  /**
   * Cuts the last 59.0 s of one refused clip into a new vertical 9:16 file and
   * adds it to the pool for Instagram only. The original clip is not changed,
   * so it can still go to YouTube and Facebook.
   */
  async function makeInstagramCut(entry: PoolEntry) {
    if (cuttingId) return;
    if (!ffmpegSupported()) {
      toast.error(
        'This browser cannot run WebAssembly workers, so it cannot cut the Instagram copy. Use Chrome, Edge, Firefox or Opera on a computer.',
      );
      return;
    }
    setCuttingId(entry.id);
    setCutProgress(0);
    setCutStage(null);
    try {
      const source =
        entry.kind === 'live' ? await storedClipBlob(entry.id) : await readClip(entry.id);
      if (!source) {
        toast.error('The clip file is not on this device, so the Instagram copy cannot be cut.');
        return;
      }
      const shape = await probeClip(source);
      const durationMs = shape?.seconds
        ? Math.round(shape.seconds * 1_000)
        : Math.round(entry.seconds * 1_000);
      const window = instagramWindow(durationMs);
      if (window.durationMs < MIN_CLIP_SECONDS * 1_000) {
        toast.error(
          `This clip is under ${MIN_CLIP_SECONDS} seconds. Instagram Reels needs at least ${MIN_CLIP_SECONDS} seconds, and a cut cannot add time.`,
        );
        return;
      }

      const cut = await renderClip({
        file: source,
        startMs: window.startMs,
        endMs: window.endMs,
        aspect: 'vertical',
        brand: false,
        sound: null,
        framing: 'fit',
        // 720 x 1280: above Instagram's 720 px minimum and fast to encode.
        maxDimension: 1280,
        fps: 30,
        preset: 'ultrafast',
        onProgress: setCutProgress,
        onStage: setCutStage,
      });

      // Check the file that was really made, not only the numbers requested.
      const made = await probeClip(cut);
      const madeSeconds = made?.seconds ?? window.durationMs / 1_000;
      const madeWidth = made?.width ?? 720;
      const madeHeight = made?.height ?? 1280;
      if (madeSeconds > 60 || madeWidth < 720 || madeWidth > madeHeight) {
        toast.error(
          `The cut came out ${madeWidth}×${madeHeight}, ${madeSeconds.toFixed(1)} s. Instagram needs 9:16, at least 720 px wide, and 60 s at most. Try again.`,
        );
        return;
      }

      const id = instagramCutId(entry.id);
      const baseTitle = entry.title.replace(/ · Instagram 59 s$/, '');
      const caption =
        entry.kind === 'live' ? entry.clip?.caption ?? '' : entry.job?.caption ?? '';
      const note = window.trimmedStart
        ? `Instagram cut: last ${(window.durationMs / 1_000).toFixed(1)} s of the clip, 9:16.`
        : `Instagram cut: ${(window.durationMs / 1_000).toFixed(1)} s, 9:16.`;
      const clip: StoredLiveClip = {
        id,
        title: `${baseTitle} · Instagram 59 s`,
        caption,
        createdAt: Date.now(),
        seconds: Math.max(MIN_CLIP_SECONDS, Math.min(60, Math.round(madeSeconds))),
        ext: 'mp4',
        note,
        size: cut.size,
      };
      const saved = await saveStoredClip(clip, cut);
      if (!saved) {
        toast.error(
          'This browser would not store the Instagram cut, so it cannot join the pool. Free some storage and try again.',
        );
        return;
      }

      const decision = decide(
        {
          seconds: madeSeconds,
          width: madeWidth,
          height: madeHeight,
          bytes: cut.size,
          metadata: liveClipMetadata(clip, '', 'public'),
        },
        { platforms: ['instagram'], recent: readHistory() },
      );
      const row = entryFromDecision({
        id,
        title: clip.title,
        seconds: madeSeconds,
        kind: 'live',
        decision,
        clip,
        onlyPlatforms: ['instagram'],
      });
      addToPool(row);
      setPool(statusOf());
      setEntries(readPool());
      if (row.verdict === 'ready' && decision.destinations.includes('instagram')) {
        toast.success(
          `Instagram cut ready: ${madeWidth}×${madeHeight}, ${madeSeconds.toFixed(1)} s. It is in the Instagram Reels pool.`,
        );
      } else {
        toast.error(
          `The Instagram cut is not ready: ${decision.reasons[0] ?? decision.headline}`,
        );
      }
    } catch (error) {
      toast.error(
        error instanceof Error && error.message
          ? error.message
          : 'The Instagram cut failed. The original clip is unchanged.',
      );
    } finally {
      setCuttingId(null);
      setCutProgress(0);
      setCutStage(null);
    }
  }

  return (
    <section className="space-y-3 rounded-lg border p-3">
      <div className="space-y-1">
        <p className="flex items-center gap-2 text-sm font-medium">
          <Boxes className="h-4 w-4" />
          Clip pool
        </p>
        <p className="text-[11px] text-muted-foreground">
          Every clip is checked before it posts. The pool keeps them until enough are ready, so a
          run of posts cannot come all at once.
        </p>
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <p
          className={`text-xs ${pool.enough ? 'font-medium text-emerald-700' : 'text-muted-foreground'}`}
        >
          {word}
        </p>
        {!pool.enough && entries.length > 0 ? (
          <span className="text-[11px] text-muted-foreground">{heldMessage(pool)}</span>
        ) : null}
      </div>

      {/* Instagram Reels keeps its own count: only 3 to 60 second clips pass. */}
      <div className="space-y-2 rounded-md border px-2.5 py-2 text-[11px]">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <p className="flex items-center gap-1.5 font-medium text-foreground">
            <Film className="h-3.5 w-3.5" />
            Instagram Reels pool
          </p>
          <span className="text-muted-foreground">
            {pool.reels.ready} ready · {pool.reels.refused} refused
          </span>
        </div>
        <p className="text-muted-foreground">{reelsMessage(pool.reels)}</p>
        <p className="text-muted-foreground">
          Instagram takes 3 to 60 s, 9:16 and at least 720 px wide. The button cuts a separate{' '}
          {INSTAGRAM_CUT_MS / 1_000} s vertical copy for Instagram only. The original clip stays
          for YouTube and Facebook.
        </p>

        {reelsReady.length > 0 ? (
          <p className="text-emerald-700">
            Ready for Instagram:{' '}
            {reelsReady
              .slice(0, 4)
              .map((entry) => `${entry.title} (${entry.seconds} s)`)
              .join(' · ')}
            {reelsReady.length > 4 ? ` · +${reelsReady.length - 4} more` : ''}
          </p>
        ) : null}

        {reelsRefused.length > 0 ? (
          <ul className="space-y-1.5">
            {reelsRefused.slice(0, 6).map((entry) => {
              const refusal = reelsRefusal(entry);
              const busy = cuttingId === entry.id;
              const tooShort = entry.seconds < MIN_CLIP_SECONDS;
              const hasCopy = entries.some((row) => row.id === instagramCutId(entry.id));
              return (
                <li key={entry.id} className="rounded-md bg-muted/40 px-2 py-1.5">
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div className="min-w-0">
                      <p className="font-medium text-foreground">
                        {entry.title}{' '}
                        <span className="font-normal text-amber-700">({entry.seconds} s)</span>
                      </p>
                      {refusal ? <p className="text-amber-700">{refusal}</p> : null}
                      {tooShort ? (
                        <p className="text-muted-foreground">
                          A cut cannot add time. Make a new clip of at least {MIN_CLIP_SECONDS} s.
                        </p>
                      ) : null}
                    </div>
                    {!tooShort ? (
                      <Button
                        size="sm"
                        variant="outline"
                        className="h-7 px-2 text-[11px]"
                        onClick={() => void makeInstagramCut(entry)}
                        disabled={cuttingId !== null}
                      >
                        {busy ? (
                          <Loader2 className="h-3.5 w-3.5 animate-spin" />
                        ) : (
                          <Scissors className="h-3.5 w-3.5" />
                        )}
                        {busy
                          ? 'Cutting…'
                          : hasCopy
                            ? 'Remake 59 s Instagram cut'
                            : 'Cut 59 s for Instagram'}
                      </Button>
                    ) : null}
                  </div>
                  {busy ? (
                    <div className="mt-1.5 space-y-1">
                      <Progress value={cutProgress * 100} />
                      <p className="tabular-nums text-muted-foreground">
                        {stageText(cutStage, cutProgress)}
                      </p>
                    </div>
                  ) : null}
                </li>
              );
            })}
          </ul>
        ) : (
          <p className="text-muted-foreground">
            {reelsReady.length > 0
              ? 'No clip in the pool is refused by Instagram.'
              : 'No clip in the pool fits Instagram yet. Cut a clip, or use the button here when one is refused.'}
          </p>
        )}
        {reelsRefused.length > 6 ? (
          <p className="text-muted-foreground">
            {reelsRefused.length - 6} older refused clip{reelsRefused.length - 6 === 1 ? '' : 's'}.
          </p>
        ) : null}
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <span className="text-[11px] text-muted-foreground">Ready clips needed before a send</span>
        <div className="w-20">
          <Select
            value={String(pool.threshold)}
            onValueChange={(value) => {
              writeThreshold(Number(value));
              setPool(statusOf());
            }}
          >
            <SelectTrigger className="h-8 bg-background text-xs">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {Array.from({ length: MAX_POOL_MIN - MIN_POOL_MIN + 1 }, (_, index) => {
                const value = MIN_POOL_MIN + index;
                return (
                  <SelectItem key={value} value={String(value)}>
                    {value}
                  </SelectItem>
                );
              })}
            </SelectContent>
          </Select>
        </div>
        <Button
          size="sm"
          className="h-8"
          onClick={onSendBest}
          disabled={!pool.enough || !onSendBest || sending}
          title={
            pool.enough
              ? 'Send the best ready clips, one time slot each'
              : `The pool needs ${pool.threshold} ready clips first`
          }
        >
          <Send className="h-3.5 w-3.5" />
          Send the best now
        </Button>
        {entries.length > 0 ? (
          <Button
            size="sm"
            variant="ghost"
            className="h-8"
            onClick={() => {
              clearPool();
              setPool(statusOf());
              setEntries(readPool());
            }}
          >
            <Trash2 className="h-3.5 w-3.5" />
            Clear the pool
          </Button>
        ) : null}
      </div>

      {!autoSendOn ? (
        <p className="text-[11px] text-muted-foreground">
          Auto-send is off, so the pool waits for your press. Turn it on above to let the best clips
          go on their own once the pool is full.
        </p>
      ) : null}

      {entries.length === 0 ? (
        <p className="rounded-md border border-dashed px-2.5 py-2 text-[11px] text-muted-foreground">
          The pool is empty. Cut a clip, and its check puts it here.
        </p>
      ) : (
        <ul className="space-y-1.5">
          {entries.slice(0, 6).map((entry) => {
            const ready = entry.verdict === 'ready';
            return (
              <li
                key={entry.id}
                className="flex items-start gap-2 rounded-md border px-2 py-1.5 text-[11px]"
              >
                {ready ? (
                  <CheckCircle2 className="mt-0.5 h-3.5 w-3.5 shrink-0 text-emerald-600" />
                ) : (
                  <Clock className="mt-0.5 h-3.5 w-3.5 shrink-0 text-amber-600" />
                )}
                <div className="min-w-0">
                  <p className="flex flex-wrap items-center gap-2">
                    <span className="truncate font-medium text-foreground">{entry.title}</span>
                    <span className={ready ? 'text-emerald-700' : 'text-amber-700'}>
                      {ready ? 'ready' : 'held'}
                    </span>
                    <span className="text-muted-foreground">
                      {entry.score} of 100 · {entry.seconds} s
                      {entry.onlyPlatforms?.length ? ' · Instagram only' : ''}
                    </span>
                  </p>
                  <p className="text-muted-foreground">{firstReason(entry)}</p>
                  {reelsRefusal(entry) && reelsRefusal(entry) !== firstReason(entry) ? (
                    <p className="text-amber-700">Instagram Reels: {reelsRefusal(entry)}</p>
                  ) : null}
                </div>
              </li>
            );
          })}
        </ul>
      )}

      {entries.length > 6 ? (
        <p className="text-[11px] text-muted-foreground">
          {entries.length - 6} older clip{entries.length - 6 === 1 ? '' : 's'} in the pool.
        </p>
      ) : null}
    </section>
  );
}
