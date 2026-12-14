/**
 * The clip pool card.
 *
 * It shows the clips the app has checked but not posted, how many of them are
 * good enough, and what the pool waits for. Nothing here sends a clip itself:
 * the Studio tab owns the send, and this card asks it to release the best ones.
 */
import { useEffect, useState } from 'react';
import { Boxes, CheckCircle2, Clock, Send, Trash2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import {
  clearPool,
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

export function ClipPoolBoard({ autoSendOn, onSendBest, sending = false }: ClipPoolBoardProps) {
  const [pool, setPool] = useState<PoolStatus>(() => statusOf());
  const [entries, setEntries] = useState<PoolEntry[]>(() => readPool());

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
      <p className="text-[11px] text-muted-foreground">{reelsMessage(pool.reels)}</p>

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
