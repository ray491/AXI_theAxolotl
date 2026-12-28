import type { Language } from '../types';

export type SpeechErrorCode =
  | 'mic_denied'
  | 'mic_missing'
  | 'stt_unsupported'
  | 'stt_network'
  | 'stt_failed'
  | 'no_speech'
  | 'too_short';

export class SpeechError extends Error {
  readonly code: SpeechErrorCode;

  constructor(code: SpeechErrorCode) {
    super(code);
    this.name = 'SpeechError';
    this.code = code;
  }
}

interface BrowserSpeechAlternative {
  readonly transcript: string;
}

interface BrowserSpeechResult {
  readonly isFinal: boolean;
  readonly length: number;
  readonly [index: number]: BrowserSpeechAlternative;
}

interface BrowserSpeechResultList {
  readonly length: number;
  readonly [index: number]: BrowserSpeechResult;
}

interface BrowserSpeechResultEvent {
  readonly resultIndex: number;
  readonly results: BrowserSpeechResultList;
}

interface BrowserSpeechErrorEvent {
  readonly error: string;
}

interface BrowserSpeechRecognition {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  maxAlternatives: number;
  onstart: (() => void) | null;
  onaudiostart: (() => void) | null;
  onresult: ((event: BrowserSpeechResultEvent) => void) | null;
  onerror: ((event: BrowserSpeechErrorEvent) => void) | null;
  onend: (() => void) | null;
  start(): void;
  stop(): void;
  abort(): void;
}

type SpeechRecognitionConstructor = new () => BrowserSpeechRecognition;

interface SpeechRecognizerOptions {
  onInterim?: (text: string) => void;
  onAutoStop?: () => void;
  onError?: (error: SpeechError) => void;
}

const SPEECH_LOCALES: Record<Language, string> = {
  de: 'de-DE',
  nl: 'nl-NL',
};

const START_TIMEOUT_MS = 30_000;
const STOP_TIMEOUT_MS = 4_000;
const MIN_SPEECH_MS = 250;

function getRecognitionConstructor(): SpeechRecognitionConstructor | null {
  if (typeof window === 'undefined') return null;
  const scope = window as unknown as {
    SpeechRecognition?: SpeechRecognitionConstructor;
    webkitSpeechRecognition?: SpeechRecognitionConstructor;
  };
  return scope.SpeechRecognition ?? scope.webkitSpeechRecognition ?? null;
}

export function isSpeechRecognitionSupported(): boolean {
  return getRecognitionConstructor() !== null;
}

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => {
    window.setTimeout(resolve, ms);
  });
}

function cleanTranscript(value: string): string {
  return value.replace(/\s+/g, ' ').trim();
}

function readTranscript(event: BrowserSpeechResultEvent): string {
  const parts: string[] = [];
  const results = event.results;

  for (let index = 0; index < results.length; index += 1) {
    const alternative = results[index]?.[0];
    if (!alternative || typeof alternative.transcript !== 'string') continue;
    const part = cleanTranscript(alternative.transcript);
    if (part) parts.push(part);
  }

  return cleanTranscript(parts.join(' '));
}

function mapRecognitionError(name: string): SpeechErrorCode {
  switch (name) {
    case 'not-allowed':
      return 'mic_denied';
    case 'audio-capture':
      return 'mic_missing';
    case 'network':
      return 'stt_network';
    case 'language-not-supported':
    case 'service-not-allowed':
      return 'stt_unsupported';
    case 'no-speech':
    case 'nomatch':
      return 'no_speech';
    default:
      return 'stt_failed';
  }
}

// Push-to-talk wrapper around the browser's built-in Speech Recognition API.
// It needs no server key. Chrome and Edge use their online speech service,
// and Safari uses Apple's speech recognition.
export class SpeechRecognizer {
  private readonly options: SpeechRecognizerOptions;
  private recognition: BrowserSpeechRecognition | null = null;
  private transcript = '';
  private started = false;
  private ended = false;
  private stopping = false;
  private cancelled = false;
  private error: SpeechError | null = null;
  private autoStopSent = false;
  private startedAt = 0;
  private startTimer: number | null = null;
  private endWaiters: Array<() => void> = [];
  private startWaiter: {
    resolve: () => void;
    reject: (error: SpeechError) => void;
  } | null = null;

  constructor(options: SpeechRecognizerOptions = {}) {
    this.options = options;
  }

  start(language: Language): Promise<void> {
    this.cancel();

    const Recognition = getRecognitionConstructor();
    if (!Recognition) {
      return Promise.reject(new SpeechError('stt_unsupported'));
    }

    this.transcript = '';
    this.started = false;
    this.ended = false;
    this.stopping = false;
    this.cancelled = false;
    this.error = null;
    this.autoStopSent = false;
    this.startedAt = 0;

    let recognition: BrowserSpeechRecognition;
    try {
      recognition = new Recognition();
    } catch {
      return Promise.reject(new SpeechError('stt_failed'));
    }

    recognition.lang = SPEECH_LOCALES[language];
    recognition.continuous = true;
    recognition.interimResults = true;
    recognition.maxAlternatives = 1;
    this.recognition = recognition;

    return new Promise<void>((resolve, reject) => {
      this.startWaiter = { resolve, reject };

      const isCurrent = () =>
        this.recognition === recognition && !this.cancelled;
      const isCurrentInstance = () => this.recognition === recognition;

      const markStarted = () => {
        if (!isCurrent() || this.started) return;
        this.started = true;
        this.startedAt = Date.now();
        this.clearStartTimer();
        const waiter = this.startWaiter;
        this.startWaiter = null;
        waiter?.resolve();
      };

      const failDuringStart = (error: SpeechError) => {
        if (!isCurrentInstance() || this.error) return;
        this.error = error;
        this.clearStartTimer();
        const waiter = this.startWaiter;
        if (waiter) {
          this.startWaiter = null;
          waiter.reject(error);
        }
      };

      recognition.onstart = markStarted;
      recognition.onaudiostart = markStarted;

      recognition.onresult = (event) => {
        if (!isCurrent() || this.error) return;
        markStarted();
        const text = readTranscript(event);
        if (text === this.transcript) return;
        this.transcript = text;
        if (!this.stopping) {
          this.options.onInterim?.(text);
        }
      };

      recognition.onerror = (event) => {
        if (!isCurrentInstance()) return;
        const name = typeof event.error === 'string' ? event.error : '';
        if (name === 'aborted' && (this.stopping || this.cancelled)) return;

        const error = new SpeechError(mapRecognitionError(name));
        if (!this.started) {
          failDuringStart(error);
          return;
        }
        if (this.error) return;

        this.error = error;
        this.clearStartTimer();
        this.options.onError?.(error);
      };

      recognition.onend = () => {
        if (!isCurrentInstance()) return;
        this.ended = true;
        this.clearStartTimer();

        if (this.startWaiter) {
          const waiter = this.startWaiter;
          this.startWaiter = null;
          waiter.reject(this.error ?? new SpeechError('stt_failed'));
        }

        this.resolveEndWaiters();

        if (!this.stopping && !this.cancelled && !this.error && !this.autoStopSent) {
          this.autoStopSent = true;
          this.options.onAutoStop?.();
        }
      };

      this.startTimer = window.setTimeout(() => {
        if (!isCurrentInstance() || this.started) return;
        failDuringStart(new SpeechError('stt_failed'));
        try {
          recognition.abort();
        } catch {
          // The recognition service has already stopped.
        }
      }, START_TIMEOUT_MS);

      try {
        recognition.start();
      } catch {
        failDuringStart(new SpeechError('stt_failed'));
      }
    });
  }

  async stop(): Promise<string> {
    const recognition = this.recognition;
    if (!recognition) {
      throw new SpeechError('too_short');
    }

    if (this.error) {
      const error = this.error;
      this.detach();
      throw error;
    }

    this.stopping = true;

    if (!this.ended) {
      const ended = new Promise<void>((resolve) => {
        this.endWaiters.push(resolve);
      });

      try {
        recognition.stop();
      } catch {
        try {
          recognition.abort();
        } catch {
          // The recognition service has already stopped.
        }
      }

      await Promise.race([ended, delay(STOP_TIMEOUT_MS)]);

      if (!this.ended) {
        this.cancelled = true;
        try {
          recognition.abort();
        } catch {
          // The recognition service has already stopped.
        }
      }
    }

    const transcript = cleanTranscript(this.transcript);
    const error = this.error;
    const started = this.started;
    const durationMs = started ? Date.now() - this.startedAt : 0;

    this.detach();

    if (error) throw error;
    if (!transcript) {
      throw new SpeechError(
        started && durationMs < MIN_SPEECH_MS ? 'too_short' : 'no_speech',
      );
    }
    return transcript;
  }

  cancel(): void {
    this.cancelled = true;
    this.stopping = true;
    this.clearStartTimer();

    const waiter = this.startWaiter;
    this.startWaiter = null;
    waiter?.reject(new SpeechError('too_short'));

    const recognition = this.recognition;
    this.recognition = null;

    if (recognition) {
      recognition.onstart = null;
      recognition.onaudiostart = null;
      recognition.onresult = null;
      recognition.onerror = null;
      recognition.onend = null;
      try {
        recognition.abort();
      } catch {
        // The recognition service has already stopped.
      }
    }

    this.resolveEndWaiters();
  }

  private detach(): void {
    this.cancelled = true;
    this.clearStartTimer();

    const waiter = this.startWaiter;
    this.startWaiter = null;
    waiter?.reject(new SpeechError('too_short'));

    const recognition = this.recognition;
    this.recognition = null;

    if (recognition) {
      recognition.onstart = null;
      recognition.onaudiostart = null;
      recognition.onresult = null;
      recognition.onerror = null;
      recognition.onend = null;
      try {
        recognition.abort();
      } catch {
        // The recognition service has already stopped.
      }
    }

    this.resolveEndWaiters();
  }

  private clearStartTimer(): void {
    if (this.startTimer !== null) {
      window.clearTimeout(this.startTimer);
      this.startTimer = null;
    }
  }

  private resolveEndWaiters(): void {
    const waiters = this.endWaiters;
    this.endWaiters = [];
    for (const resolve of waiters) resolve();
  }
}
