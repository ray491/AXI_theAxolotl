import {
  ZERO_MOUTH,
  type MouthWeights,
  type SpeechClip,
  type VisemeCue,
} from '../types';

interface ActiveClip {
  token: number;
  visemes: VisemeCue[];
  hasVisemes: boolean;
  startAt: number;
  durationSec: number;
  analyser: AnalyserNode;
  stopSource: () => void;
}

function decodeBase64(base64: string): ArrayBuffer {
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let index = 0; index < binary.length; index += 1) {
    bytes[index] = binary.charCodeAt(index);
  }
  return bytes.buffer;
}

export class SpeechPlayer {
  private context: AudioContext | null = null;
  private active: ActiveClip | null = null;
  private token = 0;
  private samples = new Float32Array(0);

  async unlock(): Promise<void> {
    const context = this.getContext();
    if (context.state === 'suspended') {
      await context.resume();
    }
  }

  stop(): void {
    this.token += 1;
    const active = this.active;
    this.active = null;
    active?.stopSource();
  }

  dispose(): void {
    this.stop();
    const context = this.context;
    this.context = null;
    if (context && context.state !== 'closed') {
      void context.close().catch(() => undefined);
    }
  }

  getMouthWeights(): Readonly<MouthWeights> | null {
    const context = this.context;
    const active = this.active;

    if (!context || !active || context.state !== 'running') return null;

    const timeMs = (context.currentTime - active.startAt) * 1000;
    if (timeMs < -30) return ZERO_MOUTH;
    if (timeMs > active.durationSec * 1000 + 60) return ZERO_MOUTH;

    if (active.hasVisemes) {
      const visemes = active.visemes;
      let low = 0;
      let high = visemes.length - 1;
      let found = -1;

      while (low <= high) {
        const middle = (low + high) >> 1;
        if (visemes[middle].timeMs <= timeMs) {
          found = middle;
          low = middle + 1;
        } else {
          high = middle - 1;
        }
      }

      if (found === -1) return ZERO_MOUTH;

      const cue = visemes[found];
      if (timeMs > cue.timeMs + cue.durationMs + 40) return ZERO_MOUTH;
      return cue.weights;
    }

    // Fallback when the speech service returns no mouth timing: open the mouth from volume.
    const analyser = active.analyser;
    if (this.samples.length !== analyser.fftSize) {
      this.samples = new Float32Array(analyser.fftSize);
    }
    analyser.getFloatTimeDomainData(this.samples);

    let sum = 0;
    for (let index = 0; index < this.samples.length; index += 1) {
      sum += this.samples[index] * this.samples[index];
    }
    const rms = Math.sqrt(sum / this.samples.length);
    const open = Math.max(0, Math.min(1, Math.pow(rms * 5.2, 0.75)));

    return {
      a: open * 0.95,
      i: 0,
      u: open * 0.15,
      e: open * 0.4,
      o: open * 0.2,
    };
  }

  async playClip(clip: SpeechClip, signal?: AbortSignal): Promise<void> {
    if (signal?.aborted) return;

    const context = this.getContext();
    if (context.state === 'suspended') {
      try {
        await context.resume();
      } catch {
        // Playback will fail below if audio is still blocked.
      }
    }

    const audioBytes = decodeBase64(clip.audioBase64);
    let buffer: AudioBuffer;
    try {
      buffer = await context.decodeAudioData(audioBytes);
    } catch {
      throw new Error('audio_decode_failed');
    }

    if (signal?.aborted) return;

    const myToken = ++this.token;

    await new Promise<void>((resolve) => {
      const source = context.createBufferSource();
      source.buffer = buffer;

      const analyser = context.createAnalyser();
      analyser.fftSize = 256;
      analyser.smoothingTimeConstant = 0.35;

      source.connect(analyser);
      analyser.connect(context.destination);

      const startAt = context.currentTime + 0.05;
      const visemes = [...clip.visemes].sort((a, b) => a.timeMs - b.timeMs);
      let finished = false;

      const finish = () => {
        if (finished) return;
        finished = true;
        if (this.active?.token === myToken) this.active = null;
        source.onended = null;
        signal?.removeEventListener('abort', onAbort);
        try {
          source.disconnect();
        } catch {
          // Already disconnected.
        }
        try {
          analyser.disconnect();
        } catch {
          // Already disconnected.
        }
        resolve();
      };

      const stopSource = () => {
        source.onended = null;
        try {
          source.stop();
        } catch {
          // The source has not started or has already ended.
        }
        finish();
      };

      const onAbort = () => {
        if (this.active?.token === myToken) {
          this.active = null;
          stopSource();
        }
      };

      this.active = {
        token: myToken,
        visemes,
        hasVisemes: visemes.length > 0,
        startAt,
        durationSec: buffer.duration,
        analyser,
        stopSource,
      };

      signal?.addEventListener('abort', onAbort, { once: true });

      if (signal?.aborted) {
        this.active = null;
        stopSource();
        return;
      }

      source.onended = finish;
      try {
        source.start(startAt);
      } catch {
        this.active = null;
        stopSource();
      }
    });
  }

  private getContext(): AudioContext {
    if (!this.context) {
      this.context = new AudioContext({ latencyHint: 'interactive' });
    }
    return this.context;
  }
}
