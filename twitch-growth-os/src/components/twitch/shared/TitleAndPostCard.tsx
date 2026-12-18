/**
 * The title and caption for one clip, in a card under the clip.
 *
 * Every clip card shows the same words that go in the platform's own boxes,
 * with one-press copy for the title and the caption. Under them it states
 * what the file itself carries: captions burned in, no captions, or lines
 * that will be burned when the clip renders. It never claims captions that
 * were not reported.
 *
 * The automatic title and caption stay as they are. The user can also type
 * their own title and caption in the text boxes. A manual title or caption
 * replaces the automatic text everywhere: in the card, on Copy and in a send.
 */
import { useEffect, useState } from 'react';
import { Captions, Check, Copy, Pencil, RotateCcw, Sparkles } from 'lucide-react';
import { toast } from 'sonner';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import {
  MANUAL_CAPTION_EVENT,
  clearManualCaption,
  clearManualTitle,
  readManualCaption,
  readManualTitle,
  saveManualCaption,
  saveManualTitle,
} from '@/lib/publish/manual-caption';

async function copyText(label: string, text: string): Promise<void> {
  const value = text.trim();
  if (!value) {
    toast.error(`There is no ${label.toLowerCase()} to copy yet.`);
    return;
  }
  try {
    await navigator.clipboard.writeText(value);
    toast.success(`${label} copied.`);
  } catch {
    toast.error('The browser would not copy. Select the words and copy them yourself.');
  }
}

export interface TitleAndPostCardProps {
  /** The automatic title, made from the clip. */
  title: string;
  /** The automatic caption, made from the clip. */
  text: string;
  /** What the render reported for the file; null when nothing was reported. */
  burned: { captions: boolean } | null;
  /** Caption lines inside this clip. */
  captionLines?: number;
  /** A caption problem to show in place of the status line, in amber. */
  captionNote?: string;
  /** Clip id, so the user can write their own title and caption for this clip. */
  captionId?: string;
}

export function TitleAndPostCard({
  title,
  text,
  burned,
  captionLines = 0,
  captionNote,
  captionId,
}: TitleAndPostCardProps) {
  const [open, setOpen] = useState(false);
  const [manualTitle, setManualTitle] = useState(() =>
    captionId ? readManualTitle(captionId) : '',
  );
  const [manualText, setManualText] = useState(() =>
    captionId ? readManualCaption(captionId) : '',
  );
  const [editing, setEditing] = useState(false);
  const [draftTitle, setDraftTitle] = useState('');
  const [draftText, setDraftText] = useState('');
  const hasManual = Boolean(manualTitle || manualText);
  const shownTitle = manualTitle || title.trim() || 'Untitled clip';
  const shownText = manualText || text;
  const lineCount = shownText.split('\n').length;
  const long = shownText.length > 220 || lineCount > 4;
  const burnedOn = burned?.captions === true;
  const burnedOff = burned?.captions === false;
  const lines = `${captionLines} line${captionLines === 1 ? '' : 's'}`;

  useEffect(() => {
    const sync = () => {
      setManualTitle(captionId ? readManualTitle(captionId) : '');
      setManualText(captionId ? readManualCaption(captionId) : '');
    };
    sync();
    setEditing(false);
    window.addEventListener(MANUAL_CAPTION_EVENT, sync);
    window.addEventListener('storage', sync);
    return () => {
      window.removeEventListener(MANUAL_CAPTION_EVENT, sync);
      window.removeEventListener('storage', sync);
    };
  }, [captionId]);

  function startEdit() {
    setDraftTitle(manualTitle || title);
    setDraftText(manualText || text);
    setEditing(true);
  }

  function save() {
    if (!captionId) return;
    // Saving the automatic text unchanged is not manual text: clear it instead.
    const nextTitle = draftTitle.replace(/\s+/g, ' ').trim();
    const autoTitle = title.replace(/\s+/g, ' ').trim();
    const nextText = draftText.trim();
    const savedTitle = saveManualTitle(captionId, nextTitle === autoTitle ? '' : nextTitle);
    const savedText = saveManualCaption(captionId, nextText === text.trim() ? '' : nextText);
    setManualTitle(savedTitle);
    setManualText(savedText);
    setEditing(false);
    if (savedTitle || savedText) {
      toast.success('Title and caption saved — Copy and sends use them.');
    } else {
      toast.success('Cleared — the clip uses its automatic title and caption again.');
    }
  }

  function reset() {
    if (!captionId) return;
    clearManualTitle(captionId);
    clearManualCaption(captionId);
    setManualTitle('');
    setManualText('');
    setEditing(false);
    setDraftTitle('');
    setDraftText('');
    toast.success('Cleared — the clip uses its automatic title and caption again.');
  }

  return (
    <div className="mt-2 rounded-lg border bg-background/80 p-2.5 shadow-sm">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">
          <Sparkles className="h-3 w-3" />
          Title and caption
        </p>
        <div className="flex items-center gap-1.5">
          {captionId && !editing ? (
            <button
              type="button"
              onClick={startEdit}
              className="inline-flex items-center gap-1 rounded-md border px-2 py-0.5 text-[11px] text-muted-foreground transition-colors hover:border-primary/50 hover:text-foreground"
            >
              <Pencil className="h-3 w-3" />
              {hasManual ? 'Edit title & caption' : 'Write title & caption'}
            </button>
          ) : null}
          <button
            type="button"
            onClick={() => void copyText('Caption', shownText)}
            className="inline-flex items-center gap-1 rounded-md border px-2 py-0.5 text-[11px] text-muted-foreground transition-colors hover:border-primary/50 hover:text-foreground"
          >
            <Copy className="h-3 w-3" />
            Copy caption
          </button>
        </div>
      </div>

      <div className="mt-2 space-y-2">
        <div>
          <div className="flex items-center justify-between gap-2">
            <p className="text-[10px] font-medium uppercase tracking-wide text-muted-foreground">
              Title
            </p>
            {manualTitle ? (
              <span className="rounded-full bg-primary/10 px-1.5 py-0.5 text-[10px] font-medium text-primary">
                Your title
              </span>
            ) : null}
          </div>
          <div className="flex items-start justify-between gap-2">
            <p className="min-w-0 break-words text-sm font-medium leading-snug text-foreground">
              {shownTitle}
            </p>
            <button
              type="button"
              aria-label="Copy title"
              title="Copy title"
              onClick={() => void copyText('Title', shownTitle)}
              className="mt-0.5 shrink-0 rounded p-1 text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
            >
              <Copy className="h-3 w-3" />
            </button>
          </div>
        </div>

        {editing ? (
          <div className="space-y-2 rounded-md border bg-muted/20 p-2">
            <div>
              <label
                htmlFor={`clip-title-${captionId}`}
                className="text-[10px] font-medium uppercase tracking-wide text-muted-foreground"
              >
                Title
              </label>
              <Input
                id={`clip-title-${captionId}`}
                value={draftTitle}
                onChange={(event) => setDraftTitle(event.target.value)}
                maxLength={100}
                placeholder="Write your own title for this clip…"
                className="mt-1 h-8 text-xs"
              />
              <p className="mt-0.5 text-right text-[10px] tabular-nums text-muted-foreground">
                {draftTitle.trim().length}/100
              </p>
            </div>
            <div>
              <label
                htmlFor={`clip-caption-${captionId}`}
                className="text-[10px] font-medium uppercase tracking-wide text-muted-foreground"
              >
                Caption
              </label>
              <Textarea
                id={`clip-caption-${captionId}`}
                value={draftText}
                onChange={(event) => setDraftText(event.target.value)}
                rows={4}
                maxLength={2200}
                placeholder="Write your own caption for this clip…"
                className="mt-1 min-h-[84px] resize-y text-xs leading-relaxed"
              />
            </div>
            <div className="flex flex-wrap items-center gap-1.5">
              <button
                type="button"
                onClick={save}
                className="inline-flex items-center gap-1 rounded-md bg-primary px-2.5 py-1 text-[11px] font-medium text-primary-foreground transition-opacity hover:opacity-90"
              >
                <Check className="h-3 w-3" />
                Save title & caption
              </button>
              <button
                type="button"
                onClick={() => setEditing(false)}
                className="rounded-md border px-2 py-1 text-[11px] text-muted-foreground transition-colors hover:text-foreground"
              >
                Cancel
              </button>
              {hasManual ? (
                <button
                  type="button"
                  onClick={reset}
                  className="inline-flex items-center gap-1 rounded-md px-2 py-1 text-[11px] text-muted-foreground transition-colors hover:text-foreground"
                >
                  <RotateCcw className="h-3 w-3" />
                  Use auto text
                </button>
              ) : null}
              <span className="ml-auto text-[10px] tabular-nums text-muted-foreground">
                {draftText.trim().length}/2200
              </span>
            </div>
            <p className="text-[10px] text-muted-foreground">
              Your title and caption replace the automatic text for this clip. Copy and sends use
              them. The subtitles burned into the video do not change.
            </p>
          </div>
        ) : (
          <div>
            <div className="flex items-center justify-between gap-2">
              <p className="text-[10px] font-medium uppercase tracking-wide text-muted-foreground">
                Caption
              </p>
              {manualText ? (
                <span className="rounded-full bg-primary/10 px-1.5 py-0.5 text-[10px] font-medium text-primary">
                  Your caption
                </span>
              ) : null}
            </div>
            <p
              className={`whitespace-pre-line break-words text-xs leading-relaxed text-foreground/90 ${
                long && !open ? 'max-h-[4.5rem] overflow-hidden' : ''
              }`}
            >
              {shownText.trim() || 'No caption yet.'}
            </p>
            {long ? (
              <button
                type="button"
                onClick={() => setOpen((value) => !value)}
                className="mt-1 text-[11px] font-medium text-primary hover:underline"
              >
                {open ? 'Show less' : 'Show full caption'}
              </button>
            ) : null}
          </div>
        )}
      </div>

      {captionNote ? (
        <p className="mt-2 rounded-md border border-amber-500/40 bg-amber-50 px-2 py-1 text-[11px] text-amber-800">
          {captionNote}
        </p>
      ) : null}

      {!captionNote && burned ? (
        <p
          className={`mt-2 flex items-center gap-1.5 text-[11px] ${
            burnedOn ? 'text-emerald-700' : burnedOff ? 'text-amber-700' : 'text-muted-foreground'
          }`}
        >
          <Captions className="h-3.5 w-3.5 shrink-0" />
          {burnedOn
            ? `Captions are burned into the file that uploads${captionLines > 0 ? ` · ${lines}` : ''}.`
            : burnedOff
              ? 'No captions in this file.'
              : 'This file carries its title; captions were not reported.'}
        </p>
      ) : null}

      {!captionNote && !burned && captionLines > 0 ? (
        <p className="mt-2 flex items-center gap-1.5 text-[11px] text-muted-foreground">
          <Captions className="h-3.5 w-3.5 shrink-0" />
          {lines} will be burned into the file when it renders.
        </p>
      ) : null}
    </div>
  );
}
