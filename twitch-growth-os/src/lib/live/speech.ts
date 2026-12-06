/**
 * Thin wrapper around the browser's SpeechRecognition.
 *
 * The Web Speech API is not in the TypeScript DOM library and its shape differs
 * between browsers, so the minimal surface used here is declared locally. Chrome
 * and Edge expose it; other Chromium builds (Opera, Brave) may not, in which case
 * `supported` is false and the UI says so instead of pretending to listen.
 */

export type SpeechState = 'unsupported' | 'idle' | 'listening' | 'blocked';

interface SpeechAlternative {
  transcript: string;
}

interface SpeechResult {
  readonly length: number;
  [index: number]: SpeechAlternative;
}

interface SpeechResultList {
  readonly length: number;
  [index: number]: SpeechResult;
}

interface SpeechResultEvent {
  resultIndex: number;
  results: SpeechResultList;
}

interface SpeechErrorEvent {
  error: string;
  message?: string;
}

interface RecognitionLike {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  maxAlternatives: number;
  start(): void;
  stop(): void;
  abort(): void;
  onstart: (() => void) | null;
  onresult: ((event: SpeechResultEvent) => void) | null;
  onerror: ((event: SpeechErrorEvent) => void) | null;
  onend: (() => void) | null;
}

type RecognitionCtor = new () => RecognitionLike;

function recognitionCtor(): RecognitionCtor | null {
  if (typeof window === 'undefined') return null;
  const scope = window as unknown as {
    SpeechRecognition?: RecognitionCtor;
    webkitSpeechRecognition?: RecognitionCtor;
  };
  return scope.SpeechRecognition ?? scope.webkitSpeechRecognition ?? null;
}

export function speechSupported(): boolean {
  return recognitionCtor() !== null;
}

export interface KeywordListenerOptions {
  lang: string;
  onTranscript: (text: string) => void;
  onState: (state: SpeechState) => void;
  /** Gap before re-opening the recogniser after it decides to stop. */
  restartMs?: number;
}

/**
 * Keeps one recogniser open while `running`, re-opening it after the browser's
 * own timeout. Recognition ends on its own after a few seconds of silence, so a
 * listener that did not restart would silently stop hearing anything.
 */
export class KeywordListener {
  private recognition: RecognitionLike | null = null;
  private running = false;
  private restartTimer: number | null = null;
  private restartDueAt = 0;
  private lastStartAt = 0;
  private startedOk = false;

  constructor(private readonly options: KeywordListenerOptions) {}

  get supported(): boolean {
    return recognitionCtor() !== null;
  }

  start(): boolean {
    const Ctor = recognitionCtor();
    if (!Ctor) {
      this.options.onState('unsupported');
      return false;
    }
    this.running = true;
    this.open(Ctor);
    return true;
  }

  stop(): void {
    this.running = false;
    this.clearRestart();
    const recognition = this.recognition;
    this.recognition = null;
    if (!recognition) return;
    recognition.onend = null;
    recognition.onerror = null;
    recognition.onresult = null;
    try {
      recognition.abort();
    } catch {
      // already closed
    }
    this.options.onState('idle');
  }

  /** Point the recogniser at another language; it re-opens on its own. */
  setLang(lang: string): void {
    if (this.options.lang === lang) return;
    this.options.lang = lang;
    if (!this.running) return;
    const recognition = this.recognition;
    if (!recognition) return;
    try {
      recognition.abort();
    } catch {
      // onend will restart it with the new language
    }
  }

  /**
   * Re-open the recogniser if the browser dropped it, or flush a restart that
   * a hidden tab was delaying. Called from the clipper's own heartbeat.
   */
  ensureRunning(): void {
    if (!this.running) return;
    const now = Date.now();
    if (this.restartTimer !== null) {
      // Flush a restart the browser's throttled timer is holding back, but
      // keep the backoff so a failing recogniser cannot spin.
      if (now < this.restartDueAt) return;
      this.clearRestart();
      const Ctor = recognitionCtor();
      if (Ctor) this.open(Ctor);
      return;
    }
    if (this.recognition || now - this.lastStartAt < 750) return;
    const Ctor = recognitionCtor();
    if (Ctor) this.open(Ctor);
  }

  private clearRestart(): void {
    if (this.restartTimer !== null) {
      window.clearTimeout(this.restartTimer);
      this.restartTimer = null;
    }
  }

  private scheduleRestart(): void {
    if (!this.running) return;
    this.clearRestart();
    // A recogniser that fails immediately must not spin: back off a little.
    const delay = Date.now() - this.lastStartAt < 1_000 ? 2_500 : (this.options.restartMs ?? 600);
    this.restartDueAt = Date.now() + delay;
    this.restartTimer = window.setTimeout(() => {
      this.restartTimer = null;
      const Ctor = recognitionCtor();
      if (!this.running || !Ctor) return;
      this.open(Ctor);
    }, delay);
  }

  private open(Ctor: RecognitionCtor): void {
    const recognition = new Ctor();
    recognition.lang = this.options.lang;
    recognition.continuous = true;
    recognition.interimResults = true;
    recognition.maxAlternatives = 1;

    recognition.onstart = () => {
      this.startedOk = true;
      this.options.onState('listening');
    };

    recognition.onresult = (event) => {
      let text = '';
      for (let index = event.resultIndex; index < event.results.length; index += 1) {
        text += `${event.results[index][0]?.transcript ?? ''} `;
      }
      const transcript = text.trim();
      if (transcript) this.options.onTranscript(transcript);
    };

    recognition.onerror = (event) => {
      if (event.error === 'not-allowed' || event.error === 'service-not-allowed') {
        this.running = false;
        this.clearRestart();
        this.options.onState('blocked');
        return;
      }
      // "no-speech" and "aborted" are routine; onend re-opens the recogniser.
    };

    recognition.onend = () => {
      if (this.recognition === recognition) this.recognition = null;
      if (this.running && this.startedOk) this.scheduleRestart();
    };

    this.recognition = recognition;
    this.lastStartAt = Date.now();
    try {
      recognition.start();
    } catch {
      this.scheduleRestart();
    }
  }
}
