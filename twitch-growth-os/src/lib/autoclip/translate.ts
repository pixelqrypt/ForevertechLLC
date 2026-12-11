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
 * Translate every line, in order. The result has the same length as the input,
 * so it can be matched to subtitle lines one for one.
 */
export async function translateLines(
  lines: string[],
  from: string,
  to: string,
  options: TranslateOptions = {},
): Promise<string[]> {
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
  if (lines.length === 0) return [];

  const state = await translatorApi.availability({ sourceLanguage, targetLanguage });
  if (state === 'unavailable') {
    throw new Error(
      `This browser cannot translate ${sourceLanguage} to ${targetLanguage}. Try another pair, or paste your own translation.`,
    );
  }

  options.onNote?.(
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
            options.onNote?.(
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

  const out: string[] = [];
  try {
    for (let index = 0; index < lines.length; index += 1) {
      options.onNote?.(`Translating line ${index + 1} of ${lines.length}…`);
      out.push((await translator.translate(lines[index])).trim());
    }
  } finally {
    translator.destroy?.();
  }
  return out;
}
