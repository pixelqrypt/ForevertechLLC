/**
 * Speech to text for a local video or audio file, on this device.
 *
 * The browser has no speech recogniser for files (the Web Speech API only hears
 * a microphone), so this runs Whisper — the small open model — through
 * transformers.js in a WebAssembly worker. It needs no account, no key and no
 * server: the model file is downloaded once from the public Hugging Face CDN and
 * kept in the browser cache. After that the audio never leaves the machine.
 *
 * The user picks Tiny, Base or Small; the clip sound can be cleaned before
 * listening, and the user's own word fixes are applied to the lines.
 *
 * The output is subtitle cues, the same shape the transcript box already parses,
 * so the rest of AutoClip (moments, burning, translation) works unchanged.
 */
import type { Cue } from './types';
import { cleanAudioSamples } from './audio-clean';
import { recordSubtitleRun } from './subtitle-stats';
import {
  applyWordFixes,
  DEFAULT_SUBTITLE_SETTINGS,
  SUBTITLE_MODELS,
  type WhisperModelChoice,
  type WordFix,
} from './subtitle-settings';

/** English-only models skip language detection; multilingual takes a hint. */
const MODEL_IDS: Record<WhisperModelChoice, { en: string; multi: string }> = {
  tiny: { en: 'Xenova/whisper-tiny.en', multi: 'Xenova/whisper-tiny' },
  base: { en: 'onnx-community/whisper-base.en', multi: 'onnx-community/whisper-base' },
  small: { en: 'onnx-community/whisper-small.en', multi: 'onnx-community/whisper-small' },
};

/**
 * A very long recording would need more memory than a tab can spare. The first
 * thirty minutes are heard, and the panel says so.
 */
export const MAX_TRANSCRIBE_SECONDS = 30 * 60;

export interface TranscribeResult {
  cues: Cue[];
  /** Seconds heard. Less than the file length when the cap cut it. */
  heardSeconds: number;
  /** True when the file was longer than the cap. */
  truncated: boolean;
}

function stamp(ms: number): string {
  const clamped = Math.max(0, Math.round(ms));
  const hours = Math.floor(clamped / 3_600_000);
  const minutes = Math.floor(clamped / 60_000) % 60;
  const seconds = Math.floor(clamped / 1000) % 60;
  const millis = clamped % 1000;
  const pad = (value: number, size = 2) => String(value).padStart(size, '0');
  return `${pad(hours)}:${pad(minutes)}:${pad(seconds)},${pad(millis, 3)}`;
}

/** Cues to the .srt text the transcript box already accepts. */
export function cuesToSrt(cues: Cue[]): string {
  return cues
    .map((cue, index) => `${index + 1}\n${stamp(cue.startMs)} --> ${stamp(cue.endMs)}\n${cue.text}`)
    .join('\n\n');
}

interface WhisperChunk {
  timestamp?: [number | null, number | null];
  text?: string;
}

/**
 * Whisper chunks to cues. A chunk without a time is placed after the previous
 * one, so a missing timestamp never collapses the whole transcript onto zero.
 */
export function cuesFromChunks(chunks: WhisperChunk[], fallbackSeconds = 0): Cue[] {
  const cues: Cue[] = [];
  let cursor = 0;
  for (const chunk of chunks) {
    const text = (chunk.text ?? '').replace(/\s+/g, ' ').trim();
    if (!text) continue;
    const start = chunk.timestamp?.[0];
    const end = chunk.timestamp?.[1];
    const startMs = typeof start === 'number' ? Math.round(start * 1000) : cursor;
    const endMs = typeof end === 'number' ? Math.round(end * 1000) : startMs + 2000;
    if (endMs <= startMs) continue;
    cues.push({ startMs, endMs, text });
    cursor = Math.max(cursor, endMs);
  }
  if (cues.length === 0 && fallbackSeconds > 0) return [];
  return cues;
}

async function decodeToMono16k(blob: Blob): Promise<Float32Array> {
  const scope = window as unknown as {
    AudioContext?: typeof AudioContext;
    webkitAudioContext?: typeof AudioContext;
  };
  const AudioCtor = scope.AudioContext ?? scope.webkitAudioContext;
  if (!AudioCtor) throw new Error('This browser cannot decode the audio in that file.');

  const bytes = await blob.arrayBuffer();
  const context = new AudioCtor({ sampleRate: 16_000 });
  try {
    const decoded = await context.decodeAudioData(bytes);
    const channels = Math.min(2, decoded.numberOfChannels);
    const frames = Math.min(decoded.length, MAX_TRANSCRIBE_SECONDS * 16_000);
    const mono = new Float32Array(frames);
    for (let channel = 0; channel < channels; channel += 1) {
      const data = decoded.getChannelData(channel);
      for (let index = 0; index < frames; index += 1) {
        mono[index] += data[index] / channels;
      }
    }
    return mono;
  } catch {
    throw new Error(
      'The browser could not read the sound in that file. Try an .mp4 or .mp3 with sound.',
    );
  } finally {
    void context.close().catch(() => undefined);
  }
}

export interface TranscribeOptions {
  /** The spoken language, e.g. `en-US`. Picks the model and the language hint. */
  language: string;
  /** Tiny, Base or Small. Defaults to Base. */
  model?: WhisperModelChoice;
  /** Remove rumble and even out quiet speech before listening. Defaults to true. */
  clean?: boolean;
  /** The user's word fixes, applied to every line. */
  fixes?: WordFix[];
  onNote?: (note: string) => void;
}

/**
 * Hear the file and return timed cues. Throws a plain sentence when the browser,
 * the model or the download cannot do it — the caller shows that sentence as it
 * is.
 */
export async function transcribeFile(
  blob: Blob,
  options: TranscribeOptions,
): Promise<TranscribeResult> {
  const startedAt = Date.now();
  const modelChoice = options.model ?? DEFAULT_SUBTITLE_SETTINGS.model;
  const fixes = options.fixes ?? [];
  const english = (options.language || 'en').toLowerCase().startsWith('en');
  const note = options.onNote ?? (() => undefined);

  try {
    note('Reading the sound from the file…');
    const rawAudio = await decodeToMono16k(blob);
    const heardSeconds = rawAudio.length / 16_000;
    const audio =
      options.clean === false ? rawAudio : cleanAudioSamples(rawAudio, 16_000);
    if (options.clean !== false) note('Cleaning the sound before listening…');

    const modelInfo = SUBTITLE_MODELS[modelChoice];
    note(
      `Loading the ${modelInfo.label} speech model. The first run downloads it once (${modelInfo.size}).`,
    );
    const transformers = await import('@huggingface/transformers');
    transformers.env.allowLocalModels = false;

    const ids = MODEL_IDS[modelChoice];
    const candidates = english ? [ids.en, ids.multi] : [ids.multi];
    let transcriber: unknown = null;
    let englishOnly = false;
    let lastError: unknown = null;
    for (let index = 0; index < candidates.length; index += 1) {
      const modelId = candidates[index];
      try {
        transcriber = await transformers.pipeline(
          'automatic-speech-recognition',
          modelId,
          {
            dtype: 'q8',
            progress_callback: (info: {
              status?: string;
              progress?: number;
              file?: string;
            }) => {
              if (info.status === 'progress' && typeof info.progress === 'number') {
                note(
                  `Downloading the ${modelInfo.label} model · ${Math.min(100, Math.round(info.progress))}%`,
                );
              }
            },
          } as never,
        );
        englishOnly = english && index === 0 && modelId.endsWith('.en');
        break;
      } catch (error) {
        lastError = error;
        // If the English-only file is missing, the multilingual file with the
        // same size is the fallback.
      }
    }
    if (!transcriber) {
      const detail =
        lastError instanceof Error ? lastError.message : String(lastError ?? 'Unknown error');
      throw new Error(
        `The ${modelInfo.label} speech model could not load. It needs an internet connection the first time. ${detail}`,
      );
    }

    note('Listening. A long file takes a few minutes.');
    const run = transcriber as (
      input: Float32Array,
      settings: Record<string, unknown>,
    ) => Promise<{ chunks?: WhisperChunk[]; text?: string }>;

    let output: { chunks?: WhisperChunk[]; text?: string };
    try {
      output = await run(audio, {
        chunk_length_s: 30,
        stride_length_s: 5,
        return_timestamps: true,
        // An English-only model refuses `task` and `language`; only the
        // multilingual one takes them.
        ...(englishOnly ? {} : { language: (options.language || 'en').split('-')[0], task: 'transcribe' }),
      });
    } catch (error) {
      const detail = error instanceof Error ? error.message : String(error);
      throw new Error(`The speech model stopped: ${detail}`);
    }

    let cues = cuesFromChunks(output.chunks ?? [], heardSeconds);
    if (cues.length === 0 && output.text?.trim()) {
      cues = [{ startMs: 0, endMs: Math.round(heardSeconds * 1000), text: output.text.trim() }];
    }
    if (cues.length === 0) {
      throw new Error('No speech was found in that file. Captions stay empty.');
    }

    if (fixes.length > 0) {
      cues = cues
        .map((cue) => ({ ...cue, text: applyWordFixes(cue.text, fixes) }))
        .filter((cue) => cue.text.trim());
      if (cues.length === 0) {
        throw new Error('No speech was found in that file after the word fixes. Captions stay empty.');
      }
    }

    const text = cues
      .map((cue) => cue.text.replace(/\s+/g, ' ').trim())
      .filter(Boolean)
      .join(' ');
    recordSubtitleRun({
      ok: true,
      model: modelChoice,
      seconds: (Date.now() - startedAt) / 1_000,
      cueCount: cues.length,
      text,
    });

    return {
      cues,
      heardSeconds: Math.round(heardSeconds),
      truncated: (blob.size > 0 && heardSeconds >= MAX_TRANSCRIBE_SECONDS - 1) || false,
    };
  } catch (error) {
    recordSubtitleRun({
      ok: false,
      model: modelChoice,
      seconds: (Date.now() - startedAt) / 1_000,
      cueCount: 0,
      text: '',
    });
    throw error;
  }
}
