export type RecorderErrorCode =
  | 'mic_denied'
  | 'mic_missing'
  | 'mic_busy'
  | 'mic_unsupported'
  | 'too_short';

export class RecorderError extends Error {
  readonly code: RecorderErrorCode;

  constructor(code: RecorderErrorCode) {
    super(code);
    this.name = 'RecorderError';
    this.code = code;
  }
}

export interface RecordingResult {
  wav: Blob;
  durationMs: number;
  peak: number;
}

interface RecorderOptions {
  onLevel?: (level: number) => void;
  onAutoStop?: () => void;
}

const TARGET_SAMPLE_RATE = 16_000;
const MAX_RECORDING_MS = 30_000;

function concatenate(chunks: Float32Array[]): Float32Array {
  const total = chunks.reduce((sum, chunk) => sum + chunk.length, 0);
  const out = new Float32Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    out.set(chunk, offset);
    offset += chunk.length;
  }
  return out;
}

function resampleLinear(
  input: Float32Array,
  fromRate: number,
  toRate: number,
): Float32Array {
  if (fromRate === toRate) return input;

  const ratio = fromRate / toRate;
  const length = Math.max(1, Math.round(input.length / ratio));
  const output = new Float32Array(length);

  for (let index = 0; index < length; index += 1) {
    const position = index * ratio;
    const lower = Math.min(Math.floor(position), input.length - 1);
    const upper = Math.min(lower + 1, input.length - 1);
    const fraction = position - lower;
    output[index] = input[lower] * (1 - fraction) + input[upper] * fraction;
  }

  return output;
}

function encodeWav(samples: Float32Array, sampleRate: number): Blob {
  const buffer = new ArrayBuffer(44 + samples.length * 2);
  const view = new DataView(buffer);

  const writeText = (offset: number, text: string) => {
    for (let index = 0; index < text.length; index += 1) {
      view.setUint8(offset + index, text.charCodeAt(index));
    }
  };

  writeText(0, 'RIFF');
  view.setUint32(4, 36 + samples.length * 2, true);
  writeText(8, 'WAVE');
  writeText(12, 'fmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 1, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  writeText(36, 'data');
  view.setUint32(40, samples.length * 2, true);

  let offset = 44;
  for (let index = 0; index < samples.length; index += 1) {
    const sample = Math.max(-1, Math.min(1, samples[index]));
    view.setInt16(offset, sample < 0 ? sample * 0x8000 : sample * 0x7fff, true);
    offset += 2;
  }

  return new Blob([buffer], { type: 'audio/wav' });
}

export class MicRecorder {
  private readonly options: RecorderOptions;
  private stream: MediaStream | null = null;
  private context: AudioContext | null = null;
  private source: MediaStreamAudioSourceNode | null = null;
  private node: AudioWorkletNode | null = null;
  private sink: GainNode | null = null;
  private chunks: Float32Array[] = [];
  private recording = false;
  private stopResolver: (() => void) | null = null;
  private maxTimer: number | null = null;

  constructor(options: RecorderOptions = {}) {
    this.options = options;
  }

  async start(): Promise<void> {
    if (this.recording) return;

    if (
      typeof navigator === 'undefined' ||
      !navigator.mediaDevices?.getUserMedia ||
      typeof AudioWorkletNode === 'undefined' ||
      typeof AudioContext === 'undefined'
    ) {
      throw new RecorderError('mic_unsupported');
    }

    let stream: MediaStream;
    try {
      stream = await navigator.mediaDevices.getUserMedia({
        audio: {
          channelCount: { ideal: 1 },
          echoCancellation: true,
          noiseSuppression: true,
          autoGainControl: true,
        },
        video: false,
      });
    } catch (error) {
      const name = (error as { name?: string } | null)?.name;
      if (name === 'NotAllowedError' || name === 'SecurityError') {
        throw new RecorderError('mic_denied');
      }
      if (name === 'NotFoundError' || name === 'OverconstrainedError') {
        throw new RecorderError('mic_missing');
      }
      throw new RecorderError('mic_busy');
    }

    this.stream = stream;

    try {
      const context = new AudioContext({ latencyHint: 'interactive' });
      this.context = context;
      if (context.state === 'suspended') {
        await context.resume();
      }

      await context.audioWorklet.addModule('/worklets/recorder.worklet.js');

      const source = context.createMediaStreamSource(stream);
      const node = new AudioWorkletNode(context, 'axi-pcm-recorder');
      const sink = context.createGain();
      sink.gain.value = 0;

      this.chunks = [];
      node.port.onmessage = (event: MessageEvent) => {
        const data = event.data as
          | { type: 'chunk'; samples: Float32Array; rms: number }
          | { type: 'stopped' };

        if (data.type === 'chunk') {
          this.chunks.push(data.samples);
          const level = Math.max(
            0,
            Math.min(1, Math.pow(Math.max(0, data.rms) * 9, 0.6)),
          );
          this.options.onLevel?.(level);
        } else if (data.type === 'stopped') {
          const resolve = this.stopResolver;
          this.stopResolver = null;
          resolve?.();
        }
      };

      source.connect(node);
      node.connect(sink);
      sink.connect(context.destination);

      this.source = source;
      this.node = node;
      this.sink = sink;
      this.recording = true;

      this.maxTimer = window.setTimeout(() => {
        if (this.recording) {
          this.options.onAutoStop?.();
        }
      }, MAX_RECORDING_MS);
    } catch (error) {
      await this.cleanup();
      if (error instanceof RecorderError) throw error;
      throw new RecorderError('mic_unsupported');
    }
  }

  async stop(): Promise<RecordingResult> {
    if (!this.recording || !this.node || !this.context) {
      await this.cleanup();
      throw new RecorderError('too_short');
    }

    this.recording = false;
    if (this.maxTimer !== null) {
      window.clearTimeout(this.maxTimer);
      this.maxTimer = null;
    }

    const sampleRate = this.context.sampleRate;
    const stopped = new Promise<void>((resolve) => {
      this.stopResolver = resolve;
    });

    this.node.port.postMessage('stop');
    await Promise.race([
      stopped,
      new Promise<void>((resolve) => {
        window.setTimeout(resolve, 500);
      }),
    ]);

    const raw = concatenate(this.chunks);
    this.chunks = [];
    await this.cleanup();

    if (raw.length === 0) {
      throw new RecorderError('too_short');
    }

    let peak = 0;
    for (let index = 0; index < raw.length; index += 1) {
      const absolute = Math.abs(raw[index]);
      if (absolute > peak) peak = absolute;
    }

    const durationMs = Math.round((raw.length / sampleRate) * 1000);
    if (durationMs < 250 || peak < 0.008) {
      throw new RecorderError('too_short');
    }

    const resampled = resampleLinear(raw, sampleRate, TARGET_SAMPLE_RATE);
    return {
      wav: encodeWav(resampled, TARGET_SAMPLE_RATE),
      durationMs,
      peak,
    };
  }

  async cancel(): Promise<void> {
    this.chunks = [];
    this.stopResolver = null;
    await this.cleanup();
  }

  private async cleanup(): Promise<void> {
    if (this.maxTimer !== null) {
      window.clearTimeout(this.maxTimer);
      this.maxTimer = null;
    }
    this.recording = false;

    try {
      this.source?.disconnect();
    } catch {
      // Already disconnected.
    }
    try {
      this.node?.disconnect();
    } catch {
      // Already disconnected.
    }
    try {
      this.sink?.disconnect();
    } catch {
      // Already disconnected.
    }

    this.stream?.getTracks().forEach((track) => track.stop());

    const context = this.context;
    this.stream = null;
    this.context = null;
    this.source = null;
    this.node = null;
    this.sink = null;

    if (context && context.state !== 'closed') {
      try {
        await context.close();
      } catch {
        // The context is already closed.
      }
    }
  }
}
