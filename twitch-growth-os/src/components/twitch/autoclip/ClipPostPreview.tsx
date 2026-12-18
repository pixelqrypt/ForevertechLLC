/**
 * The post preview for one finished clip, before it is sent.
 *
 * The frame plays the real file, so the burned captions, the title line, the
 * address line and the logo are the ones in the clip. The words drawn
 * over the picture here are the same words at the same place: they stay on the
 * frame while the sample is on, and they step with the caption times, so the
 * whole clip can be checked in a few seconds instead of by watching all of it.
 *
 * Under the frame are the two things that never go inside the picture: the post
 * title and the text under the post. Below those is the auto-send combination —
 * where the clip goes, how far apart the posts are, and how many clips the pool
 * wants before anything leaves.
 */
import { useEffect, useRef, useState } from 'react';
import { Captions, Send, X } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { ASPECTS, type AspectChoice, type BurnedInfo } from '@/lib/autoclip/types';
import { captionFontSize, getTemplate } from '@/lib/autoclip/templates';
import { titleFontSize } from '@/lib/autoclip/meme';
import { brandFontSize } from '@/lib/autoclip/brand';
import { formatDuration } from '@/lib/sources/url';
import { platformLabel } from '@/lib/publish/platforms';
import type { PublishPlatform } from '@/lib/publish/types';

/** One transcript line, in seconds from the start of the clip. */
export interface PreviewCue {
  at: number;
  until: number;
  text: string;
  translation?: string;
}

export interface PreviewAutosend {
  enabled: boolean;
  platforms: PublishPlatform[];
  gapMinutes: number;
  perDay: number;
  privacy: string;
  /** Ready clips in the pool, and the number it waits for. */
  poolReady: number;
  poolThreshold: number;
}

export interface ClipPostPreviewProps {
  clip: Blob | null;
  /** The post title: the platform's own title box. */
  title: string;
  /** The text under the post. */
  text: string;
  /** The words burned at the top of the picture. */
  titleLine: string;
  /** Words the user typed for the bottom of the picture, when any. */
  bottomLine?: string;
  /** The transcript lines inside the clip, timed from its start. */
  captions: PreviewCue[];
  /** What the render actually put in the file. */
  burned: BurnedInfo | null;
  /** The owner's own address on the banner. */
  brandText: string;
  /** The owner's own logo, or null for the site's. */
  logoUrl: string | null;
  seconds: number;
  aspect: AspectChoice;
  templateId: Parameters<typeof getTemplate>[0];
  accent: string;
  autosend: PreviewAutosend;
  onEnableAutosend?: () => void;
  onClose: () => void;
}

export function ClipPostPreview({
  clip,
  title,
  text,
  titleLine,
  bottomLine = '',
  captions,
  burned,
  brandText,
  logoUrl,
  seconds,
  aspect,
  templateId,
  accent,
  autosend,
  onEnableAutosend,
  onClose,
}: ClipPostPreviewProps) {
  const [url, setUrl] = useState<string | null>(null);
  const [words, setWords] = useState(true);
  const [width, setWidth] = useState(0);
  const [time, setTime] = useState(0);
  const frameRef = useRef<HTMLDivElement>(null);
  const videoRef = useRef<HTMLVideoElement>(null);

  useEffect(() => {
    if (!clip) {
      setUrl(null);
      return;
    }
    const made = URL.createObjectURL(clip);
    setUrl(made);
    return () => URL.revokeObjectURL(made);
  }, [clip]);

  // The words are sized from the frame, like the ASS file is sized from the
  // output height. Measuring the frame keeps the two in step.
  useEffect(() => {
    const node = frameRef.current;
    if (!node) return;
    const measure = () => setWidth(node.clientWidth);
    measure();
    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(measure);
    observer.observe(node);
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  const shape = ASPECTS[aspect];
  const template = getTemplate(templateId);
  const height = width > 0 ? (width * shape.height) / shape.width : 0;
  // The same sizes the render burns in, measured on this smaller frame.
  const fontPx = height > 0 ? captionFontSize(height, templateId) : 12;
  const titlePx = height > 0 ? titleFontSize(height) : 12;
  const bannerPx = height > 0 ? brandFontSize(height) : 9;
  const marginV =
    height > 0 ? Math.round(height * (template.vertical === 'top' ? 0.07 : 0.15)) : 12;
  // The burned title sits at 4% from the top, whatever the caption template.
  const titleTop = height > 0 ? Math.round(height * 0.04) : 6;
  const accentOutline =
    template.id === 'brand' || template.id === 'neon' ? `0 0 8px ${accent}` : template.preview.textShadow;

  const active =
    captions.find((cue) => time >= cue.at && time < cue.until) ?? captions[0] ?? null;
  const wordsOn = words && Boolean(url);

  const destinations =
    autosend.platforms.length > 0
      ? autosend.platforms.map(platformLabel).join(', ')
      : 'No destination picked yet.';

  return (
    <div
      className="fixed inset-0 z-50 flex items-start justify-center overflow-y-auto bg-black/70 p-4 sm:items-center"
      role="dialog"
      aria-modal="true"
      aria-label="Post preview"
    >
      <div className="w-full max-w-md rounded-xl border bg-background p-3 shadow-xl">
        <div className="flex items-center justify-between gap-2 pb-2">
          <p className="text-sm font-medium">Post preview — before it sends</p>
          <Button size="sm" variant="ghost" className="h-7 px-2" onClick={onClose}>
            <X className="h-4 w-4" />
            Close
          </Button>
        </div>

        <div
          ref={frameRef}
          className="relative mx-auto w-full max-w-[320px] overflow-hidden rounded-lg bg-black"
          style={{ aspectRatio: `${shape.width} / ${shape.height}` }}
        >
          {url ? (
            <video
              key={url}
              ref={videoRef}
              src={url}
              className="h-full w-full object-cover"
              controls
              loop
              muted
              playsInline
              autoPlay
              onTimeUpdate={(event) => setTime(event.currentTarget.currentTime)}
            />
          ) : (
            <p className="p-3 text-xs text-white/70">This clip is still rendering.</p>
          )}

          {wordsOn ? (
            <>
              {titleLine ? (
                <p
                  className="pointer-events-none absolute left-0 right-0 px-2 text-center leading-tight"
                  style={{
                    top: `${titleTop}px`,
                    color: '#ffffff',
                    fontWeight: 900,
                    textTransform: 'uppercase',
                    textShadow: '0 2px 0 #000, 0 0 10px rgba(0,0,0,.85)',
                    fontSize: `${titlePx}px`,
                  }}
                >
                  {titleLine}
                </p>
              ) : null}
              {bottomLine ? (
                <p
                  className="pointer-events-none absolute left-0 right-0 px-2 text-center leading-tight"
                  style={{
                    bottom: `${Math.round(height * 0.055)}px`,
                    color: '#ffffff',
                    fontWeight: 900,
                    textTransform: 'uppercase',
                    textShadow: '0 2px 0 #000, 0 0 10px rgba(0,0,0,.85)',
                    fontSize: `${titlePx}px`,
                  }}
                >
                  {bottomLine}
                </p>
              ) : null}
              {active ? (
                <p
                  className="pointer-events-none absolute left-0 right-0 px-2 text-center leading-tight"
                  style={
                    template.vertical === 'top'
                      ? {
                          top: `${marginV + Math.round(fontPx * 1.6)}px`,
                          color: template.preview.color,
                          fontWeight: template.preview.fontWeight,
                          textTransform: template.preview.textTransform,
                          letterSpacing: template.preview.letterSpacing,
                          textShadow: accentOutline,
                          fontSize: `${fontPx}px`,
                        }
                      : {
                          bottom: `${marginV}px`,
                          color: template.preview.color,
                          fontWeight: template.preview.fontWeight,
                          textTransform: template.preview.textTransform,
                          letterSpacing: template.preview.letterSpacing,
                          textShadow: accentOutline,
                          fontSize: `${fontPx}px`,
                        }
                  }
                >
                  {active.text}
                  {active.translation ? (
                    <span className="mt-1 block" style={{ fontSize: `${Math.round(fontPx * 0.66)}px` }}>
                      {active.translation}
                    </span>
                  ) : null}
                </p>
              ) : null}

              {/* The address line and the logo sit together at the top of the picture. */}
              <div className="pointer-events-none absolute left-[3%] top-[3%] flex items-center gap-1">
                <img
                  src={logoUrl ?? `${import.meta.env.BASE_URL}icon-512.png`}
                  alt="Your logo"
                  className="h-auto w-auto max-h-[2.2%] max-w-[22%] rounded-sm"
                  style={{ maxHeight: `${Math.round(bannerPx * 1.8)}px` }}
                />
                <span
                  className="whitespace-nowrap rounded-sm px-1 leading-none"
                  style={{
                    fontFamily: 'Orbitron, ui-monospace, monospace',
                    color: '#22d3ee',
                    letterSpacing: '0.08em',
                    background: 'rgba(0,0,0,.53)',
                    fontSize: `${bannerPx}px`,
                  }}
                >
                  {brandText.toUpperCase()}
                </span>
              </div>
            </>
          ) : null}
        </div>

        <div className="mt-2 flex flex-wrap items-center gap-2">
          <Button
            size="sm"
            variant={words ? 'default' : 'outline'}
            className="h-7 px-2 text-[11px]"
            aria-pressed={words}
            onClick={() => setWords((value) => !value)}
          >
            <Captions className="h-3.5 w-3.5" />
            {words ? 'Words on the picture: on' : 'Show the words on the picture'}
          </Button>
          <p className="text-[11px] text-muted-foreground">
            {seconds > 0 ? formatDuration(seconds) : '—'} · {shape.label.split(' · ')[0]} ·{' '}
            {template.name}
          </p>
        </div>

        {/* The file is the truth: say what the render put in it. */}
        <div className="mt-2 rounded-md border bg-muted/40 px-2.5 py-1.5 text-[11px]">
          <p className="font-medium">In the clip file</p>
          {burned ? (
            <ul className="mt-0.5 space-y-0.5 text-muted-foreground">
              <li className={burned.captions ? '' : 'text-amber-700'}>
                {burned.captions
                  ? `Captions burned in: ${captions.length} line${captions.length === 1 ? '' : 's'}.`
                  : 'No captions in this file.'}
              </li>
              <li className={burned.title ? '' : 'text-amber-700'}>
                {burned.title ? 'Title line burned at the top.' : 'No title line in this file.'}
              </li>
              <li>
                {burned.brand ? 'Site address at the top of the picture.' : 'No site address.'}
                {burned.logo ? ' Logo beside it.' : ''}
              </li>
            </ul>
          ) : (
            <p className="mt-0.5 text-amber-700">
              This clip was rendered before the page kept this note. Cut it again to check its words.
            </p>
          )}
        </div>

        <div className="mt-2 space-y-1 text-[11px]">
          <p>
            <span className="font-medium">Post title: </span>
            {title || 'No title yet.'}
          </p>
          <p className="whitespace-pre-line">
            <span className="font-medium">Text under the post: </span>
            {text || 'No text yet.'}
          </p>
        </div>

        <div className="mt-2 rounded-md border px-2.5 py-1.5 text-[11px]">
          <p className="flex items-center gap-1.5 font-medium">
            <Send className="h-3 w-3" />
            Auto-send: {autosend.enabled ? 'on' : 'off'}
          </p>
          <p className="mt-0.5 text-muted-foreground">Goes to: {destinations}</p>
          {autosend.enabled ? (
            <>
              <p className="text-muted-foreground">
                One post every {autosend.gapMinutes} min · {autosend.perDay} a day ·{' '}
                {autosend.privacy}
              </p>
              <p
                className={
                  autosend.poolReady >= autosend.poolThreshold
                    ? 'text-emerald-700'
                    : 'text-muted-foreground'
                }
              >
                Pool: {autosend.poolReady} of {autosend.poolThreshold} ready clips.{' '}
                {autosend.poolReady >= autosend.poolThreshold
                  ? 'This clip may go out now.'
                  : 'Nothing posts until the pool holds that many.'}
              </p>
            </>
          ) : (
            <p className="mt-0.5 text-muted-foreground">
              Nothing sends by itself. Press Post on the clip, or turn auto-send on.
            </p>
          )}
          {!autosend.enabled && onEnableAutosend ? (
            <Button
              size="sm"
              variant="outline"
              className="mt-1 h-7 px-2 text-[11px]"
              onClick={onEnableAutosend}
            >
              <Send className="h-3 w-3" />
              Turn auto-send on
            </Button>
          ) : null}
        </div>

        <p className="mt-1 text-[11px] text-muted-foreground">
          The title and the text go in the platform's own boxes. The words on the picture are the
          burned ones. The address moves a little here; the exact path is in the file.
        </p>
      </div>
    </div>
  );
}
