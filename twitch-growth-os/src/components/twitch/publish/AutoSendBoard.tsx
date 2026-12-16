/**
 * The AutoClip & Publish tab's own view of auto-send.
 *
 * Auto-send runs while the page is open, so its state is real, not a mock: this
 * card reads the same rows the senders write. The video shows only for a clip
 * this page still holds; after a reload the card says so instead of pretending
 * to have one.
 */
import { useEffect, useState } from 'react';
import { AlertTriangle, CheckCircle2, Clock, Film, Loader2, MonitorPlay, RotateCcw } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { EmptyState } from '@/components/ui/empty-state';
import { Progress } from '@/components/ui/progress';
import { platformLabel } from '@/lib/publish/platforms';
import { readAutoPublish, type AutoPublishConfig } from '@/lib/publish/auto';
import { learnedSequence, learnSummary, type LearnSummary } from '@/lib/publish/learn';
import { formatSlotTime, PACE_EVENT, paceSummary, resetPace } from '@/lib/publish/spacing';
import { capLines } from '@/lib/publish/limits';
import { formatBytes } from '@/lib/sources/url';
import { toast } from 'sonner';
import {
  previewOf,
  readSendActivity,
  SEND_ACTIVITY_EVENT,
  type SendActivity,
  type SendDestination,
  type SendDestinationState,
  type SendStage,
} from '@/lib/publish/activity';

const STAGE_WORD: Record<SendStage, string> = {
  processing: 'Cutting',
  waiting: 'Queued',
  sending: 'Sending',
  done: 'Posted',
  failed: 'Not sent',
};

const DESTINATION_WORD: Record<SendDestinationState, string> = {
  waiting: 'waiting',
  sending: 'in progress',
  done: 'posted',
  failed: 'refused',
};

const ACTIVE: SendStage[] = ['processing', 'waiting', 'sending'];

function clockOf(at: number): string {
  return new Date(at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
}

function statusLine(row: SendActivity): string {
  const percent = Math.round(row.progress * 100);
  if (row.stage === 'processing') return `Cutting the clip · ${percent}%`;
  if (row.stage === 'waiting') {
    return row.at
      ? `Waits for ${formatSlotTime(row.at)}. Keep this tab open.`
      : 'Waiting its turn. Keep this tab open.';
  }
  if (row.stage === 'sending') {
    return percent > 0 ? `Sending the clip · ${percent}%` : 'Sending the clip…';
  }
  if (row.stage === 'done') return `Finished at ${clockOf(row.updatedAt)}.`;
  return 'This clip did not go out.';
}

function DestinationLine({ row }: { row: SendDestination }) {
  const done = row.state === 'done';
  const failed = row.state === 'failed';
  return (
    <li className="flex items-start gap-1.5 text-xs">
      {done ? (
        <CheckCircle2 className="mt-0.5 h-3.5 w-3.5 shrink-0 text-emerald-600" />
      ) : failed ? (
        <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-amber-600" />
      ) : row.state === 'sending' ? (
        <Loader2 className="mt-0.5 h-3.5 w-3.5 shrink-0 animate-spin text-muted-foreground" />
      ) : (
        <Clock className="mt-0.5 h-3.5 w-3.5 shrink-0 text-muted-foreground" />
      )}
      <span className={failed ? 'text-amber-700' : 'text-muted-foreground'}>
        <span className="font-medium text-foreground">{platformLabel(row.platform)}</span>{' '}
        {DESTINATION_WORD[row.state]}
        {row.state === 'failed' && row.message ? ` — ${row.message}` : ''}
      </span>
    </li>
  );
}

export function AutoSendBoard({
  enabled,
  config,
}: {
  enabled: boolean;
  config?: AutoPublishConfig;
}) {
  const [sends, setSends] = useState<SendActivity[]>(() => readSendActivity());
  const [learn, setLearn] = useState<LearnSummary>(() => learnSummary());
  const [now, setNow] = useState(() => Date.now());

  useEffect(() => {
    const refresh = () => {
      setSends(readSendActivity());
      setLearn(learnSummary());
    };
    window.addEventListener(SEND_ACTIVITY_EVENT, refresh);
    window.addEventListener(PACE_EVENT, refresh);
    window.addEventListener('storage', refresh);
    // The clock keeps "sending for 34 s" true while a send runs.
    const timer = window.setInterval(() => {
      setNow(Date.now());
      refresh();
    }, 1000);
    return () => {
      window.removeEventListener(SEND_ACTIVITY_EVENT, refresh);
      window.removeEventListener(PACE_EVENT, refresh);
      window.removeEventListener('storage', refresh);
      window.clearInterval(timer);
    };
  }, []);

  const active = sends.find((row) => ACTIVE.includes(row.stage)) ?? null;
  const shown = active ?? sends[0] ?? null;
  const earlier = sends.filter((row) => row.id !== shown?.id).slice(0, 3);
  const preview = shown ? previewOf(shown.id) : undefined;
  const elapsed = shown ? Math.max(0, Math.round((now - shown.startedAt) / 1000)) : 0;
  const showBar = shown ? shown.stage === 'processing' || shown.stage === 'sending' : false;
  const auto = config ?? readAutoPublish();
  const learnedOrder = learnedSequence(auto.platforms, learn);
  const pace = paceSummary(auto, now);
  const caps = capLines(auto.platforms);
  const limitHit = pace.used >= pace.limit;
  const waitingGap = pace.nextAt > now;

  function resetToday() {
    resetPace(Date.now());
    setNow(Date.now());
    toast.success("Today's count is reset. The next clip can go now.");
  }

  // With auto-send off and nothing to show, the card stays out of the way.
  if (!enabled && sends.length === 0) return null;

  return (
    <section className="space-y-3 rounded-lg border p-3">
      <div className="space-y-1">
        <p className="flex items-center gap-2 text-sm font-medium">
          <MonitorPlay className="h-4 w-4" />
          Auto-send progress
        </p>
        <p className="text-[11px] text-muted-foreground">
          The clip that is being cut, queued or sent now — with its video, its progress and
          what each destination answered.
        </p>
      </div>

      <div className="space-y-1 rounded-md border border-dashed px-2.5 py-2 text-[11px] leading-relaxed text-muted-foreground">
        <p className="font-medium text-foreground">Smart auto-send</p>
        <p>{learn.note}</p>
        {learn.learned ? (
          <>
            {learnedOrder.length > 0 ? (
              <p>Order now: {learnedOrder.map(platformLabel).join(' → ')}</p>
            ) : null}
            {learn.platforms.length > 0 ? (
              <ul className="space-y-0.5">
                {learn.platforms.map((row) => (
                  <li key={row.platform}>
                    {platformLabel(row.platform)}: {row.accepted} of {row.answers} accepted
                    {row.answers > 0
                      ? ` · last ${row.lastOk ? 'took the clip' : 'refused it'}`
                      : ''}
                  </li>
                ))}
              </ul>
            ) : null}
            <p>
              {learn.bestHour === null
                ? 'Best hour so far: not known yet.'
                : `Best hour so far: ${String(learn.bestHour).padStart(2, '0')}:00.`}
              {learn.bestSeconds === null
                ? ''
                : ` Accepted clips are about ${learn.bestSeconds} s.`}
            </p>
            <p>
              {learn.pauseMinutes > 0
                ? `Pause: +${learn.pauseMinutes} min, because a platform refused a clip in the last 6 hours.`
                : 'Pause: none — no refusal in the last 6 hours.'}
            </p>
          </>
        ) : (
          <p>The app keeps your own order and gap until a platform answers.</p>
        )}
      </div>

      <div className="space-y-1 rounded-md bg-muted/40 px-2.5 py-2 text-[11px] leading-relaxed text-muted-foreground">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <p className="font-medium text-foreground">Long run</p>
          <Button
            size="sm"
            variant={limitHit ? 'default' : 'outline'}
            className="h-7 px-2 text-[11px]"
            onClick={resetToday}
            disabled={pace.used === 0 && !waitingGap}
          >
            <RotateCcw className="h-3.5 w-3.5" />
            Reset today
          </Button>
        </div>
        <p>
          {`Up to ${pace.limit} clip${pace.limit === 1 ? '' : 's'} a day — ${pace.limit * 60} over 60 days. Today: ${pace.used} of ${pace.limit} used.`}
        </p>
        {limitHit ? (
          <p className="font-medium text-amber-700">
            Today's limit is used. Press Reset today to send again now.
          </p>
        ) : null}
        {caps.map((line) => (
          <p key={line}>{line}</p>
        ))}
        <p>
          Keep this tab open: the clipper runs in this page, and a closed tab clips and posts
          nothing.
        </p>
      </div>
        {!shown ? (
          <EmptyState
            icon={<MonitorPlay className="h-8 w-8" />}
            title="Nothing is sending now"
            description="Switch auto-send on above, then cut a clip in this tab or in Live. The clip appears here while it is cut and sent."
          />
        ) : (
          <div className="space-y-3">
            <div className="flex gap-3">
              {preview ? (
                <video
                  key={preview}
                  src={preview}
                  className="h-40 w-24 shrink-0 rounded-md border bg-black object-contain"
                  controls
                  playsInline
                  muted
                />
              ) : (
                <div className="flex h-40 w-24 shrink-0 flex-col items-center justify-center gap-1 rounded-md border border-dashed bg-muted/40 p-1 text-center">
                  <Film className="h-6 w-6 text-muted-foreground" />
                  <span className="text-[10px] leading-tight text-muted-foreground">
                    no video preview
                  </span>
                </div>
              )}

              <div className="min-w-0 flex-1 space-y-1.5">
                <div className="flex flex-wrap items-center gap-2">
                  <p className="min-w-0 truncate text-sm font-medium">{shown.title}</p>
                  <Badge
                    variant={shown.stage === 'failed' ? 'destructive' : 'secondary'}
                    className="h-6 gap-1"
                  >
                    {shown.stage === 'sending' || shown.stage === 'processing' ? (
                      <Loader2 className="h-3 w-3 animate-spin" />
                    ) : shown.stage === 'done' ? (
                      <CheckCircle2 className="h-3 w-3" />
                    ) : (
                      <Clock className="h-3 w-3" />
                    )}
                    {STAGE_WORD[shown.stage]}
                  </Badge>
                </div>
                <p className="truncate text-[11px] text-muted-foreground">
                  {shown.fileName || 'Clip'} ·{' '}
                  {shown.size > 0 ? formatBytes(shown.size) : 'size not read yet'} ·{' '}
                  {shown.seconds > 0 ? `${shown.seconds}s` : 'length not read yet'}
                </p>
                <p className="text-xs">{statusLine(shown)}</p>
                {ACTIVE.includes(shown.stage) ? (
                  <p className="text-[11px] text-muted-foreground">
                    This clip started {elapsed < 60 ? `${elapsed} s` : `${Math.round(elapsed / 60)} min`} ago.
                  </p>
                ) : null}
                {showBar ? (
                  <Progress
                    value={shown.stage === 'processing' || shown.progress > 0 ? shown.progress * 100 : 0}
                  />
                ) : null}
              </div>
            </div>

            {shown.destinations.length > 0 ? (
              <ul className="space-y-1">
                {shown.destinations.map((row) => (
                  <DestinationLine key={row.platform} row={row} />
                ))}
              </ul>
            ) : (
              <p className="text-xs text-muted-foreground">
                No destination was picked for this clip.
              </p>
            )}

            {shown.message ? (
              <p
                className={`rounded-md border px-2 py-1.5 text-xs ${
                  shown.stage === 'failed'
                    ? 'border-amber-500/40 bg-amber-50 text-amber-800'
                    : 'text-muted-foreground'
                }`}
              >
                {shown.message}
              </p>
            ) : null}

            {!preview && ACTIVE.includes(shown.stage) ? (
              <p className="text-[11px] text-muted-foreground">
                The video shows here when this tab cut the clip. A clip cut in the Live tab
                or before a reload still sends; its preview stays there.
              </p>
            ) : null}
          </div>
        )}

        {earlier.length > 0 ? (
          <div className="space-y-1.5 border-t pt-3">
            <p className="text-xs font-medium">Earlier sends</p>
            <ul className="space-y-1.5">
              {earlier.map((row) => (
                <li key={row.id} className="rounded-md border px-2 py-1.5">
                  <div className="flex flex-wrap items-center justify-between gap-1">
                    <p className="min-w-0 truncate text-xs font-medium">{row.title}</p>
                    <span
                      className={`text-[11px] ${
                        row.stage === 'done'
                          ? 'text-emerald-700'
                          : row.stage === 'failed'
                            ? 'text-amber-700'
                            : 'text-muted-foreground'
                      }`}
                    >
                      {STAGE_WORD[row.stage]} · {clockOf(row.updatedAt)}
                    </span>
                  </div>
                  {row.destinations.length > 0 ? (
                    <p className="text-[11px] text-muted-foreground">
                      {row.destinations
                        .map((item) => `${platformLabel(item.platform)} ${DESTINATION_WORD[item.state]}`)
                        .join(' · ')}
                    </p>
                  ) : null}
                  {row.stage === 'failed' && row.message ? (
                    <p className="text-[11px] text-amber-700">{row.message}</p>
                  ) : null}
                </li>
              ))}
            </ul>
          </div>
        ) : null}
    </section>
  );
}
