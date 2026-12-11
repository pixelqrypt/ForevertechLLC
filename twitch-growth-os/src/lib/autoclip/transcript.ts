import type { Cue } from './types';

/**
 * Subtitle parsing and ASS generation for burned-in clip captions.
 *
 * Accepts SRT, WebVTT and (as a last resort) plain "[mm:ss] text" lines, and
 * emits a self-contained ASS document that libass renders inside ffmpeg.wasm.
 */

const TIMING_SEPARATOR = /-->/;
const MAX_LINE_CHARS = 32;
const MAX_LINES = 3;

/** Seconds-of-day timestamps: `HH:MM:SS,mmm` (SRT) or `HH:MM:SS.mmm` (VTT). */
function parseTimestamp(raw: string): number | null {
  const match = /^(?:(\d{1,3}):)?(\d{1,2}):(\d{2})[,.](\d{1,3})$/.exec(raw.trim());
  if (!match) return null;

  const hours = Number(match[1] ?? 0);
  const minutes = Number(match[2]);
  const seconds = Number(match[3]);
  const fraction = match[4];
  const millis =
    fraction.length === 1
      ? Number(fraction) * 100
      : fraction.length === 2
        ? Number(fraction) * 10
        : Number(fraction);

  return ((hours * 60 + minutes) * 60 + seconds) * 1000 + millis;
}

/** Strip WebVTT/SRT markup, ASS override blocks and HTML entities. */
function cleanText(input: string): string {
  return input
    .replace(/<br\s*\/?>/gi, ' ')
    .replace(/<[^>]*>/g, '')
    // `{\an8}`-style override blocks only; literal `{braces}` survive.
    .replace(/\{\\[^}]*\}/g, '')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/\s+/g, ' ')
    .trim();
}

function splitTimingLine(line: string): [string, string] | null {
  if (!TIMING_SEPARATOR.test(line)) return null;
  const [left, right] = line.split(TIMING_SEPARATOR);
  const start = left.trim().split(/\s+/).pop() ?? '';
  const end = right.trim().split(/\s+/)[0] ?? '';
  return [start, end];
}

function parseBlocks(raw: string): Cue[] {
  const normalised = raw.replace(/\r\n?/g, '\n').replace(/^\uFEFF/, '');
  const blocks = normalised.split(/\n\s*\n/);
  const cues: Cue[] = [];

  for (const block of blocks) {
    const lines = block.split('\n');
    const timingIndex = lines.findIndex((line) => TIMING_SEPARATOR.test(line));
    if (timingIndex === -1) continue;

    const timing = splitTimingLine(lines[timingIndex]);
    if (!timing) continue;

    const startMs = parseTimestamp(timing[0]);
    const endMs = parseTimestamp(timing[1]);
    if (startMs === null || endMs === null || endMs <= startMs) continue;

    const text = cleanText(lines.slice(timingIndex + 1).join(' '));
    if (!text) continue;

    cues.push({ startMs, endMs, text });
  }

  return cues;
}

/** Fallback for pasted transcripts shaped like `[12:34] something said`. */
function parsePlainLines(raw: string): Cue[] {
  const lines = raw
    .replace(/\r\n?/g, '\n')
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean);
  if (lines.length === 0) return [];

  const parsed: { startMs: number; text: string }[] = [];
  for (const line of lines) {
    const match = /^\[?(\d{1,2}):(\d{2})(?::(\d{2}))?\]?\s*[-–—:]?\s*(.+)$/.exec(line);
    if (!match) return [];

    const hasHours = Boolean(match[3]);
    const hours = hasHours ? Number(match[1]) : 0;
    const minutes = hasHours ? Number(match[2]) : Number(match[1]);
    const seconds = hasHours ? Number(match[3]) : Number(match[2]);
    const text = cleanText(match[4]);
    if (!text) return [];

    parsed.push({ startMs: ((hours * 60 + minutes) * 60 + seconds) * 1000, text });
  }

  return parsed.map((entry, index) => {
    const next = parsed[index + 1];
    const startMs = entry.startMs;
    const endMs = next && next.startMs > startMs ? next.startMs : startMs + 4000;
    return { startMs, endMs, text: entry.text };
  });
}

export function parseSubtitles(raw: string): Cue[] {
  if (!raw || !raw.trim()) return [];

  const cues = parseBlocks(raw);
  if (cues.length > 0) {
    return cues.sort((a, b) => a.startMs - b.startMs);
  }

  return parsePlainLines(raw).sort((a, b) => a.startMs - b.startMs);
}

export function cuesInWindow(cues: Cue[], startMs: number, endMs: number): Cue[] {
  return cues.filter((cue) => cue.endMs > startMs && cue.startMs < endMs);
}

function dedupeConsecutiveWords(words: string[]): string[] {
  const result: string[] = [];
  for (const word of words) {
    const previous = result[result.length - 1];
    if (previous && previous.toLowerCase() === word.toLowerCase()) continue;
    result.push(word);
  }
  return result;
}

export function captionTextFor(
  cues: Cue[],
  startMs: number,
  endMs: number,
  maxChars = 140,
): string {
  const window = cuesInWindow(cues, startMs, endMs);
  if (window.length === 0) return '';

  const words = dedupeConsecutiveWords(
    window
      .map((cue) => cue.text)
      .join(' ')
      .split(/\s+/)
      .filter(Boolean),
  );

  let text = '';
  for (const word of words) {
    const candidate = text ? `${text} ${word}` : word;
    if (candidate.length <= maxChars) {
      text = candidate;
      continue;
    }
    if (!text) {
      // A single word longer than the budget: keep it, cut at the limit.
      return word.slice(0, Math.max(1, maxChars));
    }
    break;
  }

  return text.trim();
}

export function assTimestamp(ms: number): string {
  const clamped = Math.max(0, Math.round(ms));
  const centiseconds = Math.floor((clamped % 1000) / 10);
  const totalSeconds = Math.floor(clamped / 1000);
  const seconds = totalSeconds % 60;
  const minutes = Math.floor(totalSeconds / 60) % 60;
  const hours = Math.floor(totalSeconds / 3600);
  const pad = (value: number) => String(value).padStart(2, '0');
  return `${hours}:${pad(minutes)}:${pad(seconds)}.${pad(centiseconds)}`;
}

/** Wrap at word boundaries into lines no longer than `maxChars`. */
function wrapLines(text: string, maxChars = MAX_LINE_CHARS): string[] {
  const limit = Math.max(8, Math.round(maxChars));
  const words = text.split(/\s+/).filter(Boolean);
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

export function escapeAssText(text: string): string {
  return text.replace(/\\/g, '\\\\').replace(/\{/g, '\\{').replace(/\}/g, '\\}');
}

/** Style overrides used by the clip templates. Colours are ASS `&HAABBGGRR`. */
export interface AssStyleOverrides {
  fontSize?: number;
  primaryColor?: string;
  outlineColor?: string;
  backColor?: string;
  bold?: boolean;
  borderStyle?: 1 | 3;
  outlineWidth?: number;
  shadow?: number;
  alignment?: number;
  marginV?: number;
  marginL?: number;
  marginR?: number;
  spacing?: number;
  uppercase?: boolean;
  maxCharsPerLine?: number;
  /** Lines one caption may show at once. Default 3. */
  maxLines?: number;
  /** A short scale-up as each caption appears, like the Shorts caption pop. */
  popIn?: boolean;
}

export interface BuildAssOptions {
  width: number;
  height: number;
  clipStartMs: number;
  fontName?: string;
  style?: AssStyleOverrides;
}

export function buildAss(cues: Cue[], options: BuildAssOptions): string {
  const { width, height, clipStartMs } = options;
  const style = options.style ?? {};
  const fontName = options.fontName ?? 'DejaVu Sans';
  const fontSize = Math.max(24, Math.round(style.fontSize ?? height / 22));
  const marginV = Math.round(style.marginV ?? height * 0.12);
  const marginL = Math.round(style.marginL ?? width * 0.055);
  const marginR = Math.round(style.marginR ?? width * 0.055);
  const primary = style.primaryColor ?? '&H00FFFFFF';
  const outline = style.outlineColor ?? '&H00000000';
  const back = style.backColor ?? '&H64000000';
  const bold = style.bold === false ? 0 : -1;
  const borderStyle = style.borderStyle ?? 1;
  const outlineWidth = style.outlineWidth ?? 3;
  const shadow = style.shadow ?? 1;
  const alignment = style.alignment ?? 2;
  const spacing = style.spacing ?? 0;
  const maxChars = style.maxCharsPerLine ?? MAX_LINE_CHARS;
  const maxLines = Math.max(1, Math.min(MAX_LINES, Math.round(style.maxLines ?? MAX_LINES)));
  // One short scale-up when a caption appears. libass runs it on the event only.
  const popIn = style.popIn ? '{\\fscx92\\fscy92\\t(0,120,\\fscx100\\fscy100)}' : '';
  // A translation sits under the spoken line and is never the main read.
  const translationSize = Math.max(18, Math.round(fontSize * 0.66));

  const header = [
    '[Script Info]',
    '; Generated by PixelClip AutoClip',
    'ScriptType: v4.00+',
    'WrapStyle: 2',
    'ScaledBorderAndShadow: yes',
    `PlayResX: ${width}`,
    `PlayResY: ${height}`,
    '',
    '[V4+ Styles]',
    'Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding',
    `Style: AutoClip,${fontName},${fontSize},${primary},${primary},${outline},${back},${bold},0,0,0,100,100,${spacing},0,${borderStyle},${outlineWidth},${shadow},${alignment},${marginL},${marginR},${marginV},1`,
    '',
    '[Events]',
    'Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text',
  ];

  const events: string[] = [];
  for (const cue of cues) {
    if (cue.endMs <= clipStartMs) continue;

    let text = cleanText(cue.text);
    if (!text) continue;
    let translation = cue.translation ? cleanText(cue.translation) : '';
    if (style.uppercase) {
      text = text.toUpperCase();
      translation = translation.toUpperCase();
    }

    // One cue can need more than MAX_LINES lines. Splitting it into chained
    // dialogue events keeps every word on screen at a readable width instead of
    // letting the last line run off the frame.
    const lines = wrapLines(text, maxChars);
    const groups: string[][] = [];
    for (let index = 0; index < lines.length; index += maxLines) {
      groups.push(lines.slice(index, index + maxLines));
    }

    const startMs = Math.max(clipStartMs, cue.startMs);
    const span = Math.max(0, cue.endMs - startMs);
    const totalChars = groups.reduce((sum, group) => sum + group.join(' ').length, 0) || 1;
    let cursor = startMs;

    groups.forEach((group, index) => {
      const isLast = index === groups.length - 1;
      const share = group.join(' ').length / totalChars;
      const endMs = isLast
        ? cue.endMs
        : Math.min(cue.endMs, cursor + Math.max(300, span * share));
      if (endMs <= cursor) return;

      // Escape each line on its own: `\N` is libass's hard line break and must
      // survive unescaped, or the captions show a literal backslash-N.
      const spokenBody = group.map(escapeAssText).join('\\N');
      // The translation belongs to the whole cue, so every timed part of a long
      // cue shows it. Two lines at a smaller size, under the spoken words.
      const translationBody = translation
        ? `{\\fs${translationSize}}${wrapLines(translation, Math.round(maxChars * 1.15))
            .slice(0, 2)
            .map(escapeAssText)
            .join('\\N')}`
        : '';
      const body = `${popIn}${translationBody ? `${spokenBody}\\N${translationBody}` : spokenBody}`;
      events.push(
        `Dialogue: 0,${assTimestamp(cursor - clipStartMs)},${assTimestamp(endMs - clipStartMs)},AutoClip,,0,0,0,,${body}`,
      );
      cursor = endMs;
    });
  }

  return [...header, ...events, ''].join('\n');
}
