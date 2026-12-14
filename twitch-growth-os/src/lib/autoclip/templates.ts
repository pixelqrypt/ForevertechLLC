import type { Cue } from './types';
import { buildAss, type AssStyleOverrides } from './transcript';

/**
 * Caption looks. Each template is a real libass style — the in-app preview is a
 * CSS approximation, the render is the space.
 */
export type TemplateId = 'impact' | 'pill' | 'top-hook' | 'minimal' | 'neon' | 'brand';

export interface TemplatePreview {
  /** CSS background for the preview tile. */
  backdrop: string;
  color: string;
  textShadow: string;
  fontSize: string;
  box?: { background: string; color: string; padding: string; radius: string };
  textTransform?: 'uppercase';
  fontWeight: number;
  alignItems: 'flex-start' | 'center' | 'flex-end';
  justifyContent: 'flex-start' | 'center' | 'flex-end';
  letterSpacing?: string;
}

export interface ClipTemplate {
  id: TemplateId;
  name: string;
  description: string;
  /** Vertical placement as a fraction of the canvas height (0 = top). */
  vertical: 'top' | 'middle' | 'bottom';
  style: AssStyleOverrides & { fontSizeRatio: number };
  preview: TemplatePreview;
}

export const CLIP_TEMPLATES: ClipTemplate[] = [
  {
    id: 'impact',
    name: 'Impact',
    description: 'Big uppercase lines, two at most, heavy outline — the Shorts and Reels look.',
    vertical: 'bottom',
    style: {
      fontSizeRatio: 1 / 15,
      uppercase: true,
      bold: true,
      outlineWidth: 6,
      shadow: 2,
      maxCharsPerLine: 11,
      maxLines: 2,
      popIn: true,
      primaryColor: undefined,
    },
    preview: {
      backdrop: 'linear-gradient(140deg,#1f2937,#0b1220)',
      color: '#ffffff',
      textShadow: '0 3px 0 #000, 0 0 14px rgba(0,0,0,.85)',
      fontSize: '15px',
      textTransform: 'uppercase',
      fontWeight: 900,
      alignItems: 'flex-end',
      justifyContent: 'center',
    },
  },
  {
    id: 'pill',
    name: 'Pill',
    description: 'White text on a soft box — readable over busy gameplay.',
    vertical: 'bottom',
    style: {
      fontSizeRatio: 1 / 24,
      bold: true,
      borderStyle: 3,
      outlineWidth: 2,
      shadow: 0,
      maxCharsPerLine: 26,
      backColor: '&H50000000',
    },
    preview: {
      backdrop: 'linear-gradient(140deg,#3f2d63,#140b22)',
      color: '#0b0b0b',
      textShadow: 'none',
      fontSize: '11px',
      fontWeight: 700,
      alignItems: 'flex-end',
      justifyContent: 'center',
      box: {
        background: 'rgba(255,255,255,.92)',
        color: '#0b0b0b',
        padding: '4px 8px',
        radius: '999px',
      },
    },
  },
  {
    id: 'top-hook',
    name: 'Top hook',
    description: 'Accent-coloured hook at the top, leaving the subject clear.',
    vertical: 'top',
    style: {
      fontSizeRatio: 1 / 22,
      uppercase: true,
      bold: true,
      alignment: 8,
      outlineWidth: 4,
      shadow: 2,
      maxCharsPerLine: 24,
    },
    preview: {
      backdrop: 'linear-gradient(140deg,#0f172a,#111827)',
      color: '#facc15',
      textShadow: '0 2px 0 #000',
      fontSize: '12px',
      textTransform: 'uppercase',
      fontWeight: 800,
      alignItems: 'flex-start',
      justifyContent: 'center',
    },
  },
  {
    id: 'minimal',
    name: 'Minimal',
    description: 'Lower-third, lowercase, thin outline. For interviews and talking heads.',
    vertical: 'bottom',
    style: {
      fontSizeRatio: 1 / 27,
      bold: false,
      outlineWidth: 2,
      shadow: 0,
      spacing: 0.6,
      maxCharsPerLine: 34,
      marginV: undefined,
    },
    preview: {
      backdrop: 'linear-gradient(140deg,#243448,#0b1220)',
      color: '#f5f5f4',
      textShadow: '0 1px 2px rgba(0,0,0,.9)',
      fontSize: '10px',
      fontWeight: 400,
      letterSpacing: '0.04em',
      alignItems: 'flex-end',
      justifyContent: 'center',
    },
  },
  {
    id: 'neon',
    name: 'Neon',
    description: 'White text with a coloured glow. Loud, but still legible.',
    vertical: 'bottom',
    style: {
      fontSizeRatio: 1 / 20,
      uppercase: true,
      bold: true,
      outlineWidth: 3,
      shadow: 4,
      maxCharsPerLine: 22,
    },
    preview: {
      backdrop: 'linear-gradient(140deg,#052e2b,#07131a)',
      color: '#ffffff',
      textShadow: '0 0 12px #22d3ee, 0 0 26px #22d3ee',
      fontSize: '13px',
      textTransform: 'uppercase',
      fontWeight: 800,
      alignItems: 'flex-end',
      justifyContent: 'center',
    },
  },
  {
    id: 'brand',
    name: 'Brand',
    description: 'Uses your accent colour (or the one pulled from a screenshot) as the outline.',
    vertical: 'bottom',
    style: {
      fontSizeRatio: 1 / 19,
      uppercase: true,
      bold: true,
      outlineWidth: 4,
      shadow: 1,
      maxCharsPerLine: 24,
    },
    preview: {
      backdrop: 'linear-gradient(140deg,#2e1065,#0b1220)',
      color: '#ffffff',
      textShadow: '0 0 10px rgba(124,58,237,.9)',
      fontSize: '13px',
      textTransform: 'uppercase',
      fontWeight: 800,
      alignItems: 'flex-end',
      justifyContent: 'center',
    },
  },
];

export const DEFAULT_TEMPLATE_ID: TemplateId = 'impact';

export function getTemplate(id: TemplateId): ClipTemplate {
  return CLIP_TEMPLATES.find((template) => template.id === id) ?? CLIP_TEMPLATES[0];
}

/**
 * Every caption is drawn at this share of its template size.
 *
 * The template sizes were tuned for a full screen; on a phone the words sat too
 * large over the picture. One number here keeps all six looks smaller together,
 * and the preview reads the same number, so what is shown is what is burned.
 */
export const CAPTION_SCALE = 0.55;
/** No caption is drawn smaller than this: below it the words stop being text. */
export const MIN_CAPTION_PX = 20;

/** The pixel size of one caption line at this frame height. */
export function captionFontSize(height: number, templateId: TemplateId): number {
  const ratio = getTemplate(templateId).style.fontSizeRatio;
  return Math.max(MIN_CAPTION_PX, Math.round(height * ratio * CAPTION_SCALE));
}

/** #rrggbb → ASS `&H00BBGGRR` (alpha 00 = opaque). */
export function assColor(hex: string, alpha = 0): string {
  const clean = hex.replace('#', '').trim();
  const full =
    clean.length === 3
      ? clean
          .split('')
          .map((char) => char + char)
          .join('')
      : clean.padEnd(6, '0').slice(0, 6);
  const r = full.slice(0, 2);
  const g = full.slice(2, 4);
  const b = full.slice(4, 6);
  const a = Math.max(0, Math.min(255, Math.round(alpha))).toString(16).padStart(2, '0').toUpperCase();
  return `&H${a}${b}${g}${r}`.toUpperCase();
}

export interface TemplateAssOptions {
  width: number;
  height: number;
  clipStartMs: number;
  templateId: TemplateId;
  /** #rrggbb accent, used by the brand template. */
  accent?: string;
  fontName?: string;
  /** Extra bottom margin (px) so captions clear bottom-edge meme text. */
  reservedBottom?: number;
}

/** Build the ASS document for a clip using the chosen template. */
export function assFromTemplate(cues: Cue[], options: TemplateAssOptions): string {
  const template = getTemplate(options.templateId);
  // The ratio is turned into pixels below, so it is not passed on as a style.
  const style: AssStyleOverrides = { ...template.style };
  const accent = options.accent ?? '#7c3aed';
  const { height } = options;

  const placedMarginV =
    template.vertical === 'top'
      ? Math.round(height * 0.07)
      : template.vertical === 'middle'
        ? Math.round(height * 0.3)
        : Math.round(height * 0.15);
  const reserved = template.vertical === 'bottom' ? Math.max(0, options.reservedBottom ?? 0) : 0;
  const marginV = placedMarginV + reserved;

  const resolved: AssStyleOverrides = {
    ...style,
    fontSize: captionFontSize(height, options.templateId),
    marginV: style.marginV ?? marginV,
  };

  if (template.id === 'brand') {
    resolved.outlineColor = assColor(accent);
    resolved.shadow = 2;
  }
  if (template.id === 'neon') {
    resolved.outlineColor = assColor(accent);
    resolved.shadow = 5;
  }
  if (template.id === 'top-hook') {
    resolved.primaryColor = assColor('#facc15');
  }

  return buildAss(cues, {
    width: options.width,
    height: options.height,
    clipStartMs: options.clipStartMs,
    fontName: options.fontName ?? 'DejaVu Sans',
    style: resolved,
  });
}
