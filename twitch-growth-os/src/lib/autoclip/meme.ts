/**
 * Classic meme text for a rendered clip: one line at the top, one at the
 * bottom, white bold uppercase with a heavy black outline.
 *
 * The approach follows meme-maker (ISC, https://github.com/SudoDEMON/meme-maker):
 * captions are drawn before the crop so text and picture scale together, and
 * each line has its own position and size. Here the drawing is a second ASS
 * document rendered by libass in the same ffmpeg pass, so it works in the
 * browser with no extra dependency and stays sharp at any resolution.
 *
 * Nothing is invented: empty fields simply produce no overlay.
 */
import { assTimestamp, escapeAssText } from './transcript';

export interface MemeText {
  top: string;
  bottom: string;
}

export const EMPTY_MEME: MemeText = { top: '', bottom: '' };

/** A meme of three lines already fills most of a vertical frame. */
const MAX_MEME_LINES = 3;
/**
 * The title line starts at a twentieth of the frame height, which is small
 * enough to sit over the picture without hiding it. The preview uses it too.
 */
export const TITLE_FONT_RATIO = 1 / 20;
const MIN_FONT_SIZE = 16;

/** The pixel size the title line starts at for this frame height. */
export function titleFontSize(height: number): number {
  return Math.max(MIN_FONT_SIZE, Math.round(height * TITLE_FONT_RATIO));
}
/** DejaVu Sans Bold averages about 0.62 em per uppercase character. */
const CHAR_WIDTH_EM = 0.62;

export function memeIsEmpty(text: MemeText | null | undefined): boolean {
  return !text || `${text.top}${text.bottom}`.trim() === '';
}

/** Split into lines no wider than `maxChars`, hard-splitting words that cannot fit. */
export function wrapMemeText(text: string, maxChars: number): string[] {
  const limit = Math.max(4, Math.round(maxChars));
  const words: string[] = [];

  for (const word of text.split(/\s+/).filter(Boolean)) {
    if (word.length <= limit) {
      words.push(word);
      continue;
    }
    for (let index = 0; index < word.length; index += limit) {
      words.push(word.slice(index, index + limit));
    }
  }

  const lines: string[] = [];
  let current = '';
  for (const word of words) {
    const candidate = current ? `${current} ${word}` : word;
    if (candidate.length <= limit || !current) {
      current = candidate;
      continue;
    }
    lines.push(current);
    current = word;
  }
  if (current) lines.push(current);
  return lines;
}

export interface MemeFit {
  fontSize: number;
  maxChars: number;
  lines: string[];
  /** True when the text could not fit at a readable size and was cut with an ellipsis. */
  truncated: boolean;
}

/**
 * Pick the largest readable font size whose lines stay inside the frame.
 *
 * Deterministic and pure: the same text and canvas always produce the same
 * size, which is what makes it testable and what makes the preview honest.
 */
export function fitMemeText(text: string, width: number, height: number): MemeFit {
  const clean = text.trim().replace(/\s+/g, ' ');
  if (!clean) {
    return { fontSize: titleFontSize(height), maxChars: 1, lines: [], truncated: false };
  }

  let fontSize = titleFontSize(height);
  for (let attempt = 0; attempt < 12; attempt += 1) {
    const maxChars = Math.max(6, Math.floor(width / (fontSize * CHAR_WIDTH_EM)));
    const lines = wrapMemeText(clean, maxChars);
    const fitsFrame = lines.length * fontSize * 1.22 <= height * 0.34;
    if (lines.length <= MAX_MEME_LINES && fitsFrame) {
      return { fontSize, maxChars, lines, truncated: false };
    }
    const next = Math.floor(fontSize * 0.88);
    if (next < MIN_FONT_SIZE) break;
    fontSize = next;
  }

  fontSize = Math.max(MIN_FONT_SIZE, fontSize);
  const maxChars = Math.max(6, Math.floor(width / (fontSize * CHAR_WIDTH_EM)));
  const wrapped = wrapMemeText(clean, maxChars);
  if (wrapped.length <= MAX_MEME_LINES) {
    return { fontSize, maxChars, lines: wrapped, truncated: false };
  }

  const kept = wrapped.slice(0, MAX_MEME_LINES);
  const last = kept[kept.length - 1];
  kept[kept.length - 1] = `${last.slice(0, Math.max(1, maxChars - 1)).trimEnd()}…`;
  return { fontSize, maxChars, lines: kept, truncated: true };
}

export interface MemeAssOptions {
  width: number;
  height: number;
  /** How long the text stays on screen; normally the whole clip. */
  durationMs: number;
  fontName?: string;
}

function styleLine(
  name: string,
  fontSize: number,
  alignment: number,
  marginV: number,
  options: MemeAssOptions,
): string {
  const outline = Math.max(3, Math.round(fontSize * 0.09));
  const marginX = Math.round(options.width * 0.04);
  const fontName = options.fontName ?? 'DejaVu Sans';
  // Alignment 8 = top centre, 2 = bottom centre. BorderStyle 1 = outline + shadow.
  return `Style: ${name},${fontName},${fontSize},&H00FFFFFF,&H00FFFFFF,&H00000000,&H00000000,-1,0,0,0,100,100,0,0,1,${outline},2,${alignment},${marginX},${marginX},${marginV},1`;
}

function dialogue(style: string, lines: string[], durationMs: number): string {
  const body = lines.map(escapeAssText).join('\\N');
  return `Dialogue: 0,${assTimestamp(0)},${assTimestamp(durationMs)},${style},,0,0,0,,${body}`;
}

/**
 * Build the ASS document for the overlay, or null when both fields are blank.
 * Text is uppercased because that is the meme convention, not a user setting.
 */
export function buildMemeAss(text: MemeText, options: MemeAssOptions): string | null {
  const top = text.top.trim();
  const bottom = text.bottom.trim();
  if (!top && !bottom) return null;

  const durationMs = Math.max(1, Math.round(options.durationMs));
  const { width, height } = options;
  const styles: string[] = [];
  const events: string[] = [];

  if (top) {
    const fit = fitMemeText(top.toUpperCase(), width, height);
    styles.push(styleLine('MemeTop', fit.fontSize, 8, Math.round(height * 0.04), options));
    events.push(dialogue('MemeTop', fit.lines, durationMs));
  }
  if (bottom) {
    const fit = fitMemeText(bottom.toUpperCase(), width, height);
    styles.push(styleLine('MemeBottom', fit.fontSize, 2, Math.round(height * 0.055), options));
    events.push(dialogue('MemeBottom', fit.lines, durationMs));
  }

  return [
    '[Script Info]',
    '; Generated by PixelClip AutoClip — meme text',
    'ScriptType: v4.00+',
    'WrapStyle: 2',
    'ScaledBorderAndShadow: yes',
    `PlayResX: ${width}`,
    `PlayResY: ${height}`,
    '',
    '[V4+ Styles]',
    'Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding',
    ...styles,
    '',
    '[Events]',
    'Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text',
    ...events,
    '',
  ].join('\n');
}

/**
 * How much room the bottom line needs, so burned-in captions can move above it
 * instead of sitting on top of it.
 */
export function memeBottomReserve(text: MemeText, width: number, height: number): number {
  const bottom = text.bottom.trim();
  if (!bottom) return 0;
  const fit = fitMemeText(bottom.toUpperCase(), width, height);
  const block = fit.lines.length * fit.fontSize * 1.22 + height * 0.055;
  return Math.min(Math.round(height * 0.4), Math.round(block));
}
