/**
 * Free local subtitle settings shared by Live, AutoClip and the clip pool:
 * which Whisper model to use, whether to clean the sound first, and the
 * user's own word fixes.
 */
export type WhisperModelChoice = 'tiny' | 'base' | 'small';

export interface WordFix {
  from: string;
  to: string;
}

export interface SubtitleSettings {
  model: WhisperModelChoice;
  clean: boolean;
  fixes: WordFix[];
}

export const SUBTITLE_SETTINGS_KEY = 'tgos.subtitles.settings.v1';

export const SUBTITLE_MODELS: Record<
  WhisperModelChoice,
  { label: string; size: string; note: string }
> = {
  tiny: { label: 'Tiny', size: 'about 40 MB', note: 'Fastest' },
  base: { label: 'Base', size: 'about 80 MB', note: 'Better words' },
  small: { label: 'Small', size: 'about 250 MB', note: 'Best words, slower' },
};

export const DEFAULT_SUBTITLE_SETTINGS: SubtitleSettings = {
  model: 'base',
  clean: true,
  fixes: [],
};

function isModel(value: unknown): value is WhisperModelChoice {
  return value === 'tiny' || value === 'base' || value === 'small';
}

function cleanFixes(value: unknown): WordFix[] {
  if (!Array.isArray(value)) return [];
  const fixes: WordFix[] = [];
  for (const row of value) {
    if (!row || typeof row !== 'object') continue;
    const item = row as Partial<WordFix>;
    if (typeof item.from !== 'string' || typeof item.to !== 'string') continue;
    const from = item.from.trim();
    const to = item.to.trim();
    if (from && to) fixes.push({ from, to });
  }
  return fixes;
}

export function readSubtitleSettings(): SubtitleSettings {
  try {
    const raw = window.localStorage.getItem(SUBTITLE_SETTINGS_KEY);
    if (!raw) return DEFAULT_SUBTITLE_SETTINGS;
    const parsed = JSON.parse(raw) as Partial<SubtitleSettings>;
    return {
      model: isModel(parsed?.model) ? parsed.model : DEFAULT_SUBTITLE_SETTINGS.model,
      clean: typeof parsed?.clean === 'boolean' ? parsed.clean : DEFAULT_SUBTITLE_SETTINGS.clean,
      fixes: cleanFixes(parsed?.fixes),
    };
  } catch {
    return DEFAULT_SUBTITLE_SETTINGS;
  }
}

export function writeSubtitleSettings(settings: SubtitleSettings): void {
  try {
    const value: SubtitleSettings = {
      model: isModel(settings.model) ? settings.model : DEFAULT_SUBTITLE_SETTINGS.model,
      clean: settings.clean,
      fixes: cleanFixes(settings.fixes),
    };
    window.localStorage.setItem(SUBTITLE_SETTINGS_KEY, JSON.stringify(value));
  } catch {
    // Private mode or a full quota: the current tab still uses what it has.
  }
}

/** Read `wrong = right` lines. Also accepts `->` and `=>` as the separator. */
export function parseWordFixes(text: string): WordFix[] {
  const fixes: WordFix[] = [];
  const seen = new Set<string>();
  for (const rawLine of text.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) continue;
    const match = line.match(/^(.*?)\s*(?:=>|->|=)\s*(.*)$/);
    if (!match) continue;
    const from = match[1].trim();
    const to = match[2].trim();
    if (!from || !to) continue;
    const key = from.toLocaleLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    fixes.push({ from, to });
  }
  return fixes;
}

export function formatWordFixes(fixes: WordFix[]): string {
  return fixes.map((fix) => `${fix.from} = ${fix.to}`).join('\n');
}

function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/** Replace each listed wrong word or phrase, whole-word, ignoring case. */
export function applyWordFixes(text: string, fixes: WordFix[]): string {
  if (!text || fixes.length === 0) return text;
  let result = text;
  const ordered = [...fixes].sort((left, right) => right.from.length - left.from.length);
  for (const fix of ordered) {
    const from = fix.from.trim();
    const to = fix.to.trim();
    if (!from) continue;
    const startsWord = /^[\p{L}\p{N}]/u.test(from);
    const endsWord = /[\p{L}\p{N}]$/u.test(from);
    const pattern = `${startsWord ? '(?<![\\p{L}\\p{N}])' : ''}${escapeRegExp(from)}${
      endsWord ? '(?![\\p{L}\\p{N}])' : ''
    }`;
    try {
      result = result.replace(new RegExp(pattern, 'giu'), () => to);
    } catch {
      // An exotic pattern must never break the subtitle result.
    }
  }
  return result;
}
