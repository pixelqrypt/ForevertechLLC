/**
 * Spoken keyword triggers for the live clipper.
 *
 * Cutting on a phrase depends on the browser's own speech recognition, not on a
 * model this app ships: some Chromium browsers have it, some do not, and it
 * listens through the microphone. Everything in this file is pure, so the
 * matching rules are testable without a browser.
 */

/** Phrases that trigger a clip out of the box, in the languages people stream in. */
export const DEFAULT_KEYWORDS: string[] = [
  // English
  'clip this',
  'clip it',
  'clip that',
  'clip this moment',
  'start clipping',
  'start clip',
  'clip the moment',
  'make a clip',
  'save that clip',
  'cut a clip',
  'clipping',
  'clippers',
  'clipers',
  // Spanish
  'clipea esto',
  'clipea eso',
  'clipear',
  'cliperos',
  'corta el clip',
  'recorta el clip',
  'haz un clip',
  'guarda el clip',
  'clip esto',
  // Portuguese
  'clipe isso',
  'clipe isto',
  'clipear',
  'clipes',
  'corta o clipe',
  'cortar o clipe',
  'faz um clipe',
  'cliperos',
  // Chinese
  '剪这段',
  '剪这个',
  '剪一下',
  '切片',
  '剪辑',
  '剪辑这个',
];

/**
 * Languages the recogniser can be pointed at, and the same list the subtitles
 * are labelled with. One value is stored, so the Live tab and AutoClip always
 * burn the same language.
 */
export const SPEECH_LANGUAGES: { value: string; label: string }[] = [
  { value: 'en-US', label: 'English (US)' },
  { value: 'en-GB', label: 'English (UK)' },
  { value: 'es-ES', label: 'Español' },
  { value: 'es-419', label: 'Español (LatAm)' },
  { value: 'pt-BR', label: 'Português (Brasil)' },
  { value: 'pt-PT', label: 'Português (Portugal)' },
  { value: 'fr-FR', label: 'Français' },
  { value: 'de-DE', label: 'Deutsch' },
  { value: 'it-IT', label: 'Italiano' },
  { value: 'nl-NL', label: 'Nederlands' },
  { value: 'pl-PL', label: 'Polski' },
  { value: 'sv-SE', label: 'Svenska' },
  { value: 'tr-TR', label: 'Türkçe' },
  { value: 'ru-RU', label: 'Русский' },
  { value: 'uk-UA', label: 'Українська' },
  { value: 'zh-CN', label: '中文 (普通话)' },
  { value: 'zh-TW', label: '中文 (台灣)' },
  { value: 'ja-JP', label: '日本語' },
  { value: 'ko-KR', label: '한국어' },
  { value: 'hi-IN', label: 'हिन्दी' },
  { value: 'ar-SA', label: 'العربية' },
  { value: 'id-ID', label: 'Bahasa Indonesia' },
  { value: 'vi-VN', label: 'Tiếng Việt' },
  { value: 'th-TH', label: 'ไทย' },
];

const CJK = /[\u3040-\u30ff\u3400-\u4dbf\u4e00-\u9fff\uf900-\ufaff]/;

/**
 * Lowercase, strip accents and punctuation so "Clip this!" and "clípeá esto"
 * compare equal. Chinese and Japanese have no spaces, so they survive as-is.
 */
export function normalizeSpeech(text: string): string {
  return text
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^\p{L}\p{N}\s]/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/** Whole-word match for spaced languages, plain substring for CJK. */
function containsPhrase(haystack: string, needle: string): boolean {
  if (!needle) return false;
  if (CJK.test(needle)) return haystack.replace(/\s+/g, '').includes(needle.replace(/\s+/g, ''));
  let from = 0;
  while (from <= haystack.length - needle.length) {
    const at = haystack.indexOf(needle, from);
    if (at < 0) return false;
    const beforeOk = at === 0 || haystack[at - 1] === ' ';
    const afterEnd = at + needle.length;
    const afterOk = afterEnd >= haystack.length || haystack[afterEnd] === ' ';
    if (beforeOk && afterOk) return true;
    from = at + 1;
  }
  return false;
}

/**
 * The longest configured phrase the transcript contains, or null.
 * Interim transcripts are searched too, so a hit lands while it is spoken.
 */
export function findSpokenKeyword(transcript: string, keywords: string[]): string | null {
  const text = normalizeSpeech(transcript);
  if (!text) return null;
  const candidates = keywords
    .map((keyword) => normalizeSpeech(keyword))
    .filter(Boolean)
    .sort((a, b) => b.length - a.length);
  for (const candidate of candidates) {
    if (containsPhrase(text, candidate)) return candidate;
  }
  return null;
}

/** Split the textarea into clean phrases: commas, semicolons and new lines. */
export function parseKeywordInput(input: string): string[] {
  const seen = new Set<string>();
  const keywords: string[] = [];
  for (const raw of input.split(/[,;\n]+/)) {
    const keyword = raw.trim().replace(/\s+/g, ' ').toLowerCase();
    if (!keyword || seen.has(keyword)) continue;
    seen.add(keyword);
    keywords.push(keyword);
  }
  return keywords;
}

export function formatKeywordInput(keywords: string[]): string {
  return keywords.join(', ');
}

/** Human-readable list for the empty state: "clip this, clip it, 剪这段". */
export function describeKeywords(keywords: string[], limit = 6): string {
  if (keywords.length === 0) return 'No words yet';
  const shown = keywords.slice(0, limit).join(', ');
  return keywords.length > limit ? `${shown} +${keywords.length - limit} more` : shown;
}
