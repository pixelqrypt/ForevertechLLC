/**
 * The post preview for one finished clip.
 *
 * The file already holds its own title and captions, burned in by the render,
 * so the frame plays that file: what a viewer sees is what is shown here. The
 * words under the frame are the post's title and text.
 *
 * The caption sample is a CSS copy of the chosen template, drawn where the
 * burned captions sit. It is off by default, because the file already shows its
 * own captions; switch it on to compare a line with the layout before a recut.
 */
import { useEffect, useRef, useState } from 'react';
import { Captions, X } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { ASPECTS, type AspectChoice } from '@/lib/autoclip/types';
import { getTemplate, type TemplateId } from '@/lib/autoclip/templates';
import { formatDuration } from '@/lib/sources/url';
import { platformLabel } from '@/lib/publish/platforms';
import type { PublishPlatform } from '@/lib/publish/types';

export interface ClipPostPreviewProps {
  clip: Blob | null;
  title: string;
  /** The text under the post, as it will go out. */
  text: string;
  /** The transcript lines inside the clip. */
  lines: string[];
  /** The short title the render draws on the clip. */
  hook: string;
  seconds: number;
  aspect: AspectChoice;
  templateId: TemplateId;
  accent: string;
  platforms: PublishPlatform[];
  onClose: () => void;
}

export function ClipPostPreview({
  clip,
  title,
  text,
  lines,
  hook,
  seconds,
  aspect,
  templateId,
  accent,
  platforms,
  onClose,
}: ClipPostPreviewProps) {
  const [url, setUrl] = useState<string | null>(null);
  const [sample, setSample] = useState(false);
  const [width, setWidth] = useState(0);
  const frameRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!clip) {
      setUrl(null);
      return;
    }
    const made = URL.createObjectURL(clip);
    setUrl(made);
    return () => URL.revokeObjectURL(made);
  }, [clip]);

  // The caption sample is sized from the frame, like the ASS file is sized
  // from the output height. Measuring the frame keeps the two in step.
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
  const fontPx = height > 0 ? Math.max(10, Math.round(height * template.style.fontSizeRatio)) : 14;
  const marginV =
    height > 0 ? Math.round(height * (template.vertical === 'top' ? 0.07 : 0.15)) : 12;
  const accentOutline =
    template.id === 'brand' || template.id === 'neon' ? `0 0 8px ${accent}` : template.preview.textShadow;
  const line = lines[0] ?? '';

  return (
    <div
      className="fixed inset-0 z-50 flex items-start justify-center overflow-y-auto bg-black/70 p-4 sm:items-center"
      role="dialog"
      aria-modal="true"
      aria-label="Post preview"
    >
      <div className="w-full max-w-md rounded-xl border bg-background p-3 shadow-xl">
        <div className="flex items-center justify-between gap-2 pb-2">
          <p className="text-sm font-medium">Post preview</p>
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
              src={url}
              className="h-full w-full object-cover"
              controls
              loop
              muted
              playsInline
              autoPlay
            />
          ) : (
            <p className="p-3 text-xs text-white/70">This clip is still rendering.</p>
          )}

          {sample || !url ? (
            <>
              {hook ? (
                <p
                  className="pointer-events-none absolute left-0 right-0 px-2 text-center leading-tight"
                  style={{
                    top: `${marginV}px`,
                    color: '#ffffff',
                    fontWeight: 900,
                    textTransform: 'uppercase',
                    textShadow: '0 2px 0 #000, 0 0 10px rgba(0,0,0,.85)',
                    fontSize: `${Math.round(fontPx * 0.9)}px`,
                  }}
                >
                  {hook}
                </p>
              ) : null}
              {line ? (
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
                  {line}
                </p>
              ) : null}
            </>
          ) : null}
        </div>

        <div className="mt-2 flex flex-wrap items-center gap-2">
          <Button
            size="sm"
            variant={sample ? 'default' : 'outline'}
            className="h-7 px-2 text-[11px]"
            aria-pressed={sample}
            onClick={() => setSample((value) => !value)}
          >
            <Captions className="h-3.5 w-3.5" />
            {sample ? 'Caption sample on' : 'Show a caption sample'}
          </Button>
          <p className="text-[11px] text-muted-foreground">
            {seconds > 0 ? formatDuration(seconds) : '—'} · {shape.label.split(' · ')[0]}
          </p>
        </div>

        <p className="mt-1 text-[11px] text-muted-foreground">
          The file already has its own title and captions drawn into the picture. The sample shows
          where they sit in the {template.name} template.
        </p>

        <div className="mt-3 space-y-1.5 text-[11px]">
          <p>
            <span className="font-medium">Title: </span>
            {title || 'No title yet.'}
          </p>
          <p className="whitespace-pre-line">
            <span className="font-medium">Text under the clip: </span>
            {text || 'No text yet.'}
          </p>
          <p>
            <span className="font-medium">Goes to: </span>
            {platforms.length > 0 ? platforms.map(platformLabel).join(', ') : 'No destination picked.'}
          </p>
          {lines.length === 0 ? (
            <p className="text-amber-700">
              No transcript lines fall inside this clip, so it renders without captions.
            </p>
          ) : (
            <p className="text-muted-foreground">
              {lines.length} transcript line{lines.length === 1 ? '' : 's'} inside this clip.
            </p>
          )}
        </div>
      </div>
    </div>
  );
}
