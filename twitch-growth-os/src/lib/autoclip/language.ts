/**
 * The spoken language of the subtitles, and the user's own translation.
 *
 * One language value is stored for the whole app, so the Live tab (Twitch) and
 * AutoClip burn the same words. The translation is never generated: it is only
 * the lines the user pastes, matched to the subtitle lines they translate.
 */
import { parseSubtitles } from './transcript';
import type { Cue } from './types';
import { SPEECH_LANGUAGES } from '@/lib/live/keywords';

/** The same key the Live tab writes, so both tabs read one language. */
export const SPOKEN_LANGUAGE_KEY = 'tgos.live.speech-lang.v1';
export const DEFAULT_SPOKEN_LANGUAGE = 'en-US';
export const TRANSLATION_KEY = 'tgos.autoclip.translation.v1';

/** XCT-style value (`pt-BR`) to the name shown in the picker. */
export function languageLabel(value: string): string {
  return SPEECH_LANGUAGES.find((language) => language.value === value)?.label ?? value;
}

export type TranslationMatch = 'none' | 'timed' | 'lines';

export interface TranslatedCues {
  /** The spoken cues, each with `translation` set when one was found. */
  cues: Cue[];
  /** How the pasted translation was matched, so the UI can say what happened. */
  match: TranslationMatch;
  filled: number;
  total: number;
}

function plainLines(text: string): string[] {
  return text
    .replace(/\r\n?/g, '\n')
    .split('\n')
    .map((line) => line.replace(/\s+/g, ' ').trim())
    .filter(Boolean);
}

/**
 * Attach the user's translation to the subtitle cues.
 *
 * Two shapes are accepted, in this order:
 * - a full .srt / .vtt in the other language, matched by the cue times;
 * - one translated line per subtitle line, in the same order.
 *
 * A line count that does not match is refused rather than guessed: showing the
 * wrong translation under a line is worse than showing none.
 */
export function withTranslations(spoken: Cue[], translationText: string): TranslatedCues {
  const total = spoken.length;
  const raw = translationText.trim();
  if (total === 0 || !raw) return { cues: spoken, match: 'none', filled: 0, total };

  const timed = parseSubtitles(raw);
  if (timed.length > 0) {
    let filled = 0;
    const cues = spoken.map((cue) => {
      let best: Cue | null = null;
      let bestOverlap = 0;
      for (const line of timed) {
        const overlap = Math.min(cue.endMs, line.endMs) - Math.max(cue.startMs, line.startMs);
        if (overlap > bestOverlap) {
          bestOverlap = overlap;
          best = line;
        }
      }
      if (!best) return cue;
      filled += 1;
      return { ...cue, translation: best.text };
    });
    return { cues, match: 'timed', filled, total };
  }

  const lines = plainLines(raw);
  if (lines.length === total) {
    return {
      cues: spoken.map((cue, index) => ({ ...cue, translation: lines[index] })),
      match: 'lines',
      filled: total,
      total,
    };
  }

  return { cues: spoken, match: 'none', filled: 0, total };
}
