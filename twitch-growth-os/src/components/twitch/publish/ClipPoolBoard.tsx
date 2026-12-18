/**
 * The clip pool card.
 *
 * It shows the clips the app has checked but not posted, how many of them are
 * good enough, and what the pool waits for. Nothing here sends a clip itself:
 * the Studio tab owns the send, and this card asks it to release the best ones.
 *
 * The Instagram Reels pool is shown on its own because Reels has its own
 * window: 3 to 60 seconds, 9:16, at least 720 pixels wide. A long or wide clip
 * is replaced in the pool by one 59 second vertical cut that every chosen
 * platform accepts, so auto-send sends the same file to all of them.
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
import { memeBottomReserve } from '@/lib/autoclip/meme';
import { MIN_CLIP_SECONDS, type BurnedInfo, type Cue } from '@/lib/autoclip/types';
import { buildMetadata } from '@/lib/autoclip/plan';
import { readClip } from '@/lib/autoclip/session';
import { transcribeFile } from '@/lib/autoclip/transcribe';
import { applyWordFixes, readSubtitleSettings } from '@/lib/autoclip/subtitle-settings';
import { assFromTemplate, DEFAULT_TEMPLATE_ID, type TemplateId } from '@/lib/autoclip/templates';
import { captionFromCues, clipCues, cuesFromText } from '@/lib/live/subtitles';
import { saveStoredClip, storedClipBlob, type StoredLiveClip } from '@/lib/live/clip-store';
import { liveClipMetadata, readAutoPublish } from '@/lib/publish/auto';
import { decide, probeClip, readHistory } from '@/lib/publish/brain';
import {
  clearPool,
  entryFromDecision,
  heldMessage,
  MAX_POOL_MIN,
  MIN_POOL_MIN,
  POOL_EVENT,
  poolStatus,
  readPool,
  reelsMessage,
  replaceInPool,
  writeThreshold,
  type PoolEntry,
  type PoolStatus,
} from '@/lib/publish/pool';
import { platformLabel } from '@/lib/publish/platforms';
import {
  INSTAGRAM_CUT_MS,
  instagramCutId,
  instagramWindow,
} from '@/lib/publish/instagram';
import {
  MANUAL_CAPTION_EVENT,
  readManualCaption,
  readManualTitle,
  saveManualCaption,
  saveManualTitle,
} from '@/lib/publish/manual-caption';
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

function readSetting<T>(key: string, fallback: T): T {
  try {
    const raw = window.localStorage.getItem(key);
    if (raw === null) return fallback;
    const value = JSON.parse(raw) as T;
    return value === null || value === undefined ? fallback : value;
  } catch {
    return fallback;
  }
}

function firstReason(entry: PoolEntry): string {
  if (entry.verdict === 'hold' && entry.reasons.length === 0) {
    return 'The check did not pass this clip.';
  }
  return entry.reasons[0] ?? 'The check passed this clip.';
}

/** The words that go under the post, for a clip waiting in the pool. */
function postTextFor(entry: PoolEntry): string {
  // A caption the user typed wins over the text saved when the clip joined.
  const manual = readManualCaption(entry.id);
  if (manual) return manual;
  if (entry.kind === 'live' && entry.clip) {
    return liveClipMetadata(entry.clip, '', 'public').description;
  }
  if (entry.job) return buildMetadata(entry.job, { sourceTitle: 'this recording' }).description;
  return entry.description?.trim() ?? '';
}

/** Why Instagram Reels refuses this clip, or null when it takes it. */
function reelsRefusal(entry: PoolEntry): string | null {
  return entry.refused.find((row) => row.platform === 'instagram')?.message ?? null;
}

function stageText(stage: RenderStage | null, progress: number): string {
  const percent = Math.round(progress * 100);
  if (stage === 'engine') return 'Loading the video engine (32 MB, once)…';
  if (stage === 'preparing') return 'Preparing the 59 s clip…';
  if (stage === 'encoding') return `Cutting the 59 s clip… ${percent}%`;
  return 'Starting the 59 s cut…';
}

export function ClipPoolBoard({ autoSendOn, onSendBest, sending = false }: ClipPoolBoardProps) {
  const [pool, setPool] = useState<PoolStatus>(() => statusOf());
  const [entries, setEntries] = useState<PoolEntry[]>(() => readPool());
  const [cuttingId, setCuttingId] = useState<string | null>(null);
  const [cutProgress, setCutProgress] = useState(0);
  const [cutStage, setCutStage] = useState<RenderStage | null>(null);
  const [cutDetail, setCutDetail] = useState('');

  useEffect(() => {
    const refresh = () => {
      setPool(statusOf());
      setEntries(readPool());
    };
    window.addEventListener(POOL_EVENT, refresh);
    window.addEventListener(MANUAL_CAPTION_EVENT, refresh);
    window.addEventListener('storage', refresh);
    return () => {
      window.removeEventListener(POOL_EVENT, refresh);
      window.removeEventListener(MANUAL_CAPTION_EVENT, refresh);
      window.removeEventListener('storage', refresh);
    };
  }, []);

  // An older build made a 59 s copy for Instagram only and kept the long clip
  // beside it. Promote that copy to every chosen platform and drop the long
  // clip, so the first auto-send after this update uses the right file.
  useEffect(() => {
    if (cuttingId) return;
    const config = readAutoPublish();
    if (config.platforms.length === 0) return;
    const current = readPool();
    for (const entry of current) {
      const instagramOnly =
        entry.onlyPlatforms?.length === 1 && entry.onlyPlatforms[0] === 'instagram';
      if (!instagramOnly || !entry.clip || entry.verdict !== 'ready' || entry.seconds > 60) continue;
      if (!entry.id.endsWith('-ig59')) continue;
      const sourceId = entry.id.slice(0, -5);
      if (!current.some((row) => row.id === sourceId)) continue;
      const title = entry.clip.title.replace(/ · Instagram 59 s$/, ' · 59 s');
      const clip = { ...entry.clip, title };
      const decision = decide(
        {
          seconds: entry.seconds,
          width: 720,
          height: 1280,
          bytes: clip.size,
          metadata: liveClipMetadata(clip, '', config.privacy),
        },
        { platforms: config.platforms, recent: readHistory() },
      );
      if (
        decision.verdict !== 'send' ||
        config.platforms.some((platform) => !decision.destinations.includes(platform))
      ) {
        continue;
      }
      const row = entryFromDecision({
        id: entry.id,
        title,
        seconds: entry.seconds,
        kind: 'live',
        decision,
        clip,
      });
      const manualTitle = readManualTitle(sourceId);
      const manualCaption = readManualCaption(sourceId);
      if (manualTitle) saveManualTitle(entry.id, manualTitle);
      if (manualCaption) saveManualCaption(entry.id, manualCaption);
      replaceInPool(sourceId, row);
      setPool(statusOf());
      setEntries(readPool());
      return;
    }
  }, [entries, cuttingId]);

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
   * replaces the long clip in the pool with it. The new file is checked for
   * every chosen platform, so auto-send sends the same file to all of them.
   */
  async function makeUniversalCut(entry: PoolEntry) {
    if (cuttingId) return;
    if (!ffmpegSupported()) {
      toast.error(
        'This browser cannot run WebAssembly workers, so it cannot cut the 59 s clip. Use Chrome, Edge, Firefox or Opera on a computer.',
      );
      return;
    }
    setCuttingId(entry.id);
    setCutProgress(0);
    setCutStage(null);
    setCutDetail('');
    try {
      const source =
        entry.kind === 'live' ? await storedClipBlob(entry.id) : await readClip(entry.id);
      if (!source) {
        toast.error('The clip file is not on this device, so the 59 s clip cannot be cut.');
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

      const caption =
        entry.kind === 'live' ? entry.clip?.caption ?? '' : entry.job?.caption ?? '';
      // Cues stored with the clip are already on its own clock. Older clips
      // have none, so read their sound with the speech model; plain caption
      // text is the last fallback so the cut never silently loses subtitles.
      let sourceCues: Cue[] = entry.clip?.cues ?? [];
      const sourceMs = Math.max(0, Math.round((shape?.seconds ?? entry.seconds) * 1_000));
      const subtitleSettings = readSubtitleSettings();
      if (sourceCues.length === 0 && sourceMs > 0) {
        setCutDetail('Listening to the clip to write subtitles…');
        try {
          const heard = await transcribeFile(source, {
            language: readSetting('tgos.live.speech-lang.v1', 'en-US'),
            model: subtitleSettings.model,
            clean: subtitleSettings.clean,
            fixes: subtitleSettings.fixes,
            onNote: setCutDetail,
          });
          sourceCues = heard.cues;
        } catch {
          // The plain caption text below is the fallback.
        }
        if (sourceCues.length === 0 && caption) {
          sourceCues = cuesFromText(applyWordFixes(caption, subtitleSettings.fixes), sourceMs);
        }
        setCutDetail('');
      }
      const cutCues = clipCues(sourceCues, window.startMs, window.endMs);
      const templateId = readSetting<TemplateId>(
        'tgos.autoclip.template.v1',
        DEFAULT_TEMPLATE_ID,
      );
      const accent = readSetting('tgos.autoclip.accent.v1', '#7c3aed');
      // The same optional top and bottom lines the user typed in step 5.
      const manualMeme = {
        top: String(readSetting('tgos.autoclip.meme-top.v1', '')).trim(),
        bottom: String(readSetting('tgos.autoclip.meme-bottom.v1', '')).trim(),
      };
      let burnedCaptions = false;
      let captionNotice = '';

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
        cues: cutCues,
        meme: manualMeme.top || manualMeme.bottom ? manualMeme : null,
        buildCaptions:
          cutCues.length > 0
            ? (width, height) =>
                assFromTemplate(cutCues, {
                  width,
                  height,
                  clipStartMs: 0,
                  templateId,
                  accent,
                  reservedBottom: memeBottomReserve(manualMeme, width, height),
                })
            : undefined,
        onBurned: (info: BurnedInfo) => {
          burnedCaptions = info.captions;
        },
        onNotice: (message) => {
          captionNotice = message;
        },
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
      const manualTitle = readManualTitle(entry.id);
      const manualCaption = readManualCaption(entry.id);
      const baseTitle = (manualTitle || entry.title).replace(/ · (?:Instagram )?59 s$/, '');
      const baseNote = window.trimmedStart
        ? `59 s cut for every platform: last ${(window.durationMs / 1_000).toFixed(1)} s, 9:16.`
        : `59 s cut for every platform: ${(window.durationMs / 1_000).toFixed(1)} s, 9:16.`;
      const captionsSkipped = cutCues.length > 0 && !burnedCaptions;
      const note = captionsSkipped
        ? `${baseNote} Captions were skipped, so this cut has no subtitles.`
        : baseNote;
      const clip: StoredLiveClip = {
        id,
        title: `${baseTitle} · 59 s`,
        caption: caption || captionFromCues(cutCues),
        createdAt: Date.now(),
        seconds: Math.max(MIN_CLIP_SECONDS, Math.min(60, Math.round(madeSeconds))),
        ext: 'mp4',
        note,
        size: cut.size,
        ...(burnedCaptions && cutCues.length > 0 ? { cues: cutCues } : {}),
      };
      const saved = await saveStoredClip(clip, cut);
      if (!saved) {
        toast.error(
          'This browser would not store the 59 s clip, so it cannot join the pool. Free some storage and try again.',
        );
        return;
      }
      // The user's own title and caption follow the clip into its 59 s copy.
      if (manualTitle) saveManualTitle(id, manualTitle);
      if (manualCaption) saveManualCaption(id, manualCaption);

      const config = readAutoPublish();
      const targetPlatforms =
        config.platforms.length > 0
          ? config.platforms
          : [...new Set([...entry.destinations, ...entry.refused.map((row) => row.platform)])];
      const decision = decide(
        {
          seconds: madeSeconds,
          width: madeWidth,
          height: madeHeight,
          bytes: cut.size,
          metadata: liveClipMetadata(clip, '', config.privacy),
        },
        { platforms: targetPlatforms, recent: readHistory() },
      );
      const missed = targetPlatforms.filter(
        (platform) => !decision.destinations.includes(platform),
      );
      if (decision.verdict !== 'send' || missed.length > 0) {
        toast.error(
          `The 59 s clip is not ready for ${missed.map(platformLabel).join(', ') || 'the chosen platforms'}: ${decision.reasons[0] ?? decision.headline}`,
        );
        return;
      }
      const row = entryFromDecision({
        id,
        title: clip.title,
        seconds: madeSeconds,
        kind: 'live',
        decision,
        clip,
      });
      // Replace the long clip in one write, so auto-send can never pick the
      // old 81 s file or send the copy to Instagram alone.
      replaceInPool(entry.id, row);
      setPool(statusOf());
      setEntries(readPool());
      const subtitleMessage =
        cutCues.length === 0
          ? 'No speech was found, so this cut has no subtitles.'
          : burnedCaptions
            ? `Subtitles burned: ${cutCues.length} line${cutCues.length === 1 ? '' : 's'}.`
            : `Subtitles were skipped: the words were found, but the caption layer did not draw, so this cut has no subtitles.${captionNotice ? ` ${captionNotice}` : ''}`;
      toast.success(
        `59 s clip ready: ${madeWidth}×${madeHeight}, ${madeSeconds.toFixed(1)} s. ${subtitleMessage} It replaces the long clip in the pool for ${decision.destinations.map(platformLabel).join(', ')}. Auto-send sends it to them together.`,
      );
    } catch (error) {
      toast.error(
        error instanceof Error && error.message
          ? error.message
          : 'The 59 s cut failed. The original clip is unchanged.',
      );
    } finally {
      setCuttingId(null);
      setCutProgress(0);
      setCutStage(null);
      setCutDetail('');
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
          Instagram takes 3 to 60 s, 9:16 and at least 720 px wide. The button cuts a{' '}
          {INSTAGRAM_CUT_MS / 1_000} s vertical file for every platform you chose and replaces the
          long clip in the pool. Auto-send then sends that one file to all of them together.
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
                        onClick={() => void makeUniversalCut(entry)}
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
                            ? 'Remake 59 s clip for all platforms'
                            : 'Make 59 s clip for all platforms'}
                      </Button>
                    ) : null}
                  </div>
                  {busy ? (
                    <div className="mt-1.5 space-y-1">
                      <Progress value={cutProgress * 100} />
                      <p className="tabular-nums text-muted-foreground">
                        {stageText(cutStage, cutProgress)}
                      </p>
                      {cutDetail ? (
                        <p className="text-muted-foreground">{cutDetail}</p>
                      ) : null}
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

      <p className="text-[11px] text-muted-foreground">
        {pool.threshold === 1
          ? 'Pool wait is 1 ready clip: each clip sends as soon as it passes the check.'
          : `Pool wait is ${pool.threshold} ready clips: nothing sends until that many pass the check.`}
      </p>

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
                    <span className="truncate font-medium text-foreground">
                      {readManualTitle(entry.id) || entry.title}
                    </span>
                    <span className={ready ? 'text-emerald-700' : 'text-amber-700'}>
                      {ready ? 'ready' : 'held'}
                    </span>
                    <span className="text-muted-foreground">
                      {entry.score} of 100 · {entry.seconds} s
                      {entry.onlyPlatforms?.length ? ' · Instagram only' : ''}
                    </span>
                  </p>
                  {postTextFor(entry) ? (
                    <p className="mt-0.5 line-clamp-2 whitespace-pre-line text-muted-foreground">
                      <span className="font-medium text-foreground">Caption: </span>
                      {postTextFor(entry)}
                    </p>
                  ) : null}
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
