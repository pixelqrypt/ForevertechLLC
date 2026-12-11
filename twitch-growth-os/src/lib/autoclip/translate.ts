/**
 * Translation between two languages, done by the browser itself.
 *
 * Chrome and Edge ship a built-in Translator API (the "Translator" global). It
 * runs a language model on the device, needs no account and no key, and the
 * model is downloaded once for a language pair. This module uses it when it is
 * there; when the browser has none, it says so instead of pretending to
 * translate.
 *
 * Only the lines the user already has are translated, one at a time, so the
 * result stays on the same line count as the subtitles. Nothing is sent to a
 * server by this code.
 */

import type { Cue } from './types';

type Availability = 'unavailable' | 'downloadable' | 'downloading' | 'available';

export interface TranslatorInstance {
  translate(text: string): Promise<string>;
  destroy?(): void;
}

interface TranslatorApi {
  availability(options: {
    sourceLanguage: string;
    targetLanguage: string;
  }): Promise<Availability>;
  create(options: {
    sourceLanguage: string;
    targetLanguage: string;
    monitor?: (monitor: EventTarget) => void;
  }): Promise<TranslatorInstance>;
}

function api(): TranslatorApi | null {
  if (typeof window === 'undefined') return null;
  const scope = window as unknown as { Translator?: TranslatorApi };
  return scope.Translator ?? null;
}

/** `en-US` and `en-GB` are one language for the model. */
export function baseLang(value: string): string {
  return (value || 'en').split('-')[0].toLowerCase();
}

/** True when this browser has the built-in translator at all. */
export function canTranslate(): boolean {
  return api() !== null;
}

export interface TranslateOptions {
  /** Plain progress line for the panel. */
  onNote?: (note: string) => void;
}

/**
 * One translator per language pair, kept open. A live cut makes several calls
 * in a row, and building a translator each time would download and reload the
 * model again.
 */
let cached: { key: string; instance: TranslatorInstance } | null = null;

/** Open (once) the translator for a pair and report its state. */
export async function openTranslator(
  from: string,
  to: string,
  onNote?: (note: string) => void,
): Promise<TranslatorInstance> {
  const translatorApi = api();
  if (!translatorApi) {
    throw new Error(
      'This browser has no built-in translator. Chrome and Edge 138 or newer have one; in another browser, paste your own translation instead.',
    );
  }
  const sourceLanguage = baseLang(from);
  const targetLanguage = baseLang(to);
  if (sourceLanguage === targetLanguage) {
    throw new Error('Pick two different languages: the stream language and the one you want.');
  }

  const key = `${sourceLanguage}:${targetLanguage}`;
  if (cached?.key === key) return cached.instance;

  const state = await translatorApi.availability({ sourceLanguage, targetLanguage });
  if (state === 'unavailable') {
    throw new Error(
      `This browser cannot translate ${sourceLanguage} to ${targetLanguage}. Try another pair, or paste your own translation.`,
    );
  }

  onNote?.(
    state === 'available'
      ? 'Translating with the browser…'
      : 'Downloading the language model once — this can take a minute.',
  );

  let translator: TranslatorInstance;
  try {
    translator = await translatorApi.create({
      sourceLanguage,
      targetLanguage,
      monitor: (monitor) => {
        monitor.addEventListener('downloadprogress', (event) => {
          const loaded = (event as ProgressEvent).loaded;
          if (typeof loaded === 'number') {
            onNote?.(
              `Downloading the language model · ${Math.min(100, Math.round(loaded * 100))}%`,
            );
          }
        });
      },
    });
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error);
    throw new Error(
      `The browser could not start its translator. It may be offline, or the language model download was blocked. ${detail}`,
    );
  }

  cached = { key, instance: translator };
  return translator;
}

/**
 * Translate every subtitle line, in order, and keep the times. The panel uses
 * this for live clips: the burned translation follows the spoken line.
 */
export async function translateCues(
  cues: Cue[],
  from: string,
  to: string,
  options: TranslateOptions = {},
): Promise<Cue[]> {
  if (cues.length === 0) return cues;
  const translator = await openTranslator(from, to, options.onNote);
  const out: Cue[] = [];
  for (let index = 0; index < cues.length; index += 1) {
    options.onNote?.(`Translating line ${index + 1} of ${cues.length}…`);
    try {
      const text = (await translator.translate(cues[index].text)).trim();
      out.push(text ? { ...cues[index], translation: text } : cues[index]);
    } catch {
      // One line that will not translate keeps the spoken words; the rest go on.
      out.push(cues[index]);
    }
  }
  return out;
}

/**
 * Translate every line, in order. The result has the same length as the input,
 * so it can be matched to subtitle lines one for one.
 */
export async function translateLines(
  lines: string[],
  from: string,
  to: string,
  options: TranslateOptions = {},
): Promise<string[]> {
  if (lines.length === 0) return [];
  const translator = await openTranslator(from, to, options.onNote);
  const out: string[] = [];
  for (let index = 0; index < lines.length; index += 1) {
    options.onNote?.(`Translating line ${index + 1} of ${lines.length}…`);
    out.push((await translator.translate(lines[index])).trim());
  }
  return out;
}
