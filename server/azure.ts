import * as speechSdk from 'microsoft-cognitiveservices-speech-sdk';
import { getConfig, LOCALES, type Language } from './config.js';
import { AppError } from './errors.js';
import {
  buildVisemeTimeline,
  type AzureVisemeEvent,
  type VisemeCue,
} from './visemes.js';

const AZURE_TIMEOUT_MS = 45_000;

export interface SpeakResult {
  audioBase64: string;
  mimeType: 'audio/wav';
  durationMs: number;
  visemes: VisemeCue[];
  engine: 'azure-visemes' | 'amplitude-fallback';
}

function withTimeout<T>(promise: Promise<T>, ms: number): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => {
      reject(new AppError(504, 'timeout'));
    }, ms);

    promise.then(
      (value) => {
        clearTimeout(timer);
        resolve(value);
      },
      (error) => {
        clearTimeout(timer);
        reject(error);
      },
    );
  });
}

function describeError(error: unknown): string {
  if (error instanceof Error) return error.message;
  return String(error);
}

export async function recognizeSpeech(
  wav: Buffer,
  language: Language,
): Promise<string> {
  const config = getConfig();

  if (!config.azure.key || !config.azure.region) {
    const missing = [
      !config.azure.key ? 'AZURE_SPEECH_KEY' : null,
      !config.azure.region ? 'AZURE_SPEECH_REGION' : null,
    ].filter((name): name is string => name !== null);
    throw new AppError(503, 'not_configured', missing);
  }

  const speechConfig = speechSdk.SpeechConfig.fromSubscription(
    config.azure.key,
    config.azure.region,
  );
  speechConfig.speechRecognitionLanguage = LOCALES[language];

  const audioConfig = speechSdk.AudioConfig.fromWavFileInput(wav, 'axi-ptt.wav');
  const recognizer = new speechSdk.SpeechRecognizer(speechConfig, audioConfig);

  try {
    const result = await withTimeout(
      new Promise<speechSdk.SpeechRecognitionResult>((resolve, reject) => {
        recognizer.recognizeOnceAsync(resolve, (error) => {
          reject(new Error(String(error)));
        });
      }),
      AZURE_TIMEOUT_MS,
    );

    if (
      result.reason === speechSdk.ResultReason.RecognizedSpeech &&
      result.text.trim()
    ) {
      return result.text.trim();
    }

    if (result.reason === speechSdk.ResultReason.NoMatch) {
      throw new AppError(422, 'no_speech');
    }

    if (result.reason === speechSdk.ResultReason.Canceled) {
      const details = speechSdk.CancellationDetails.fromResult(result);
      console.error(
        '[azure:stt] canceled:',
        details.reason,
        details.ErrorCode,
        details.errorDetails,
      );
      throw new AppError(502, 'azure_stt_error');
    }

    throw new AppError(422, 'no_speech');
  } catch (error) {
    if (error instanceof AppError) throw error;
    console.error('[azure:stt] failed:', describeError(error));
    throw new AppError(502, 'azure_stt_error');
  } finally {
    try {
      recognizer.close();
    } catch {
      // The recognizer is already closed or was never started.
    }
  }
}

export async function synthesizeSpeech(
  text: string,
  language: Language,
): Promise<SpeakResult> {
  const config = getConfig();

  if (!config.azure.key || !config.azure.region) {
    const missing = [
      !config.azure.key ? 'AZURE_SPEECH_KEY' : null,
      !config.azure.region ? 'AZURE_SPEECH_REGION' : null,
    ].filter((name): name is string => name !== null);
    throw new AppError(503, 'not_configured', missing);
  }

  const locale = LOCALES[language];
  const voice = language === 'de' ? config.azure.voiceDe : config.azure.voiceNl;

  const speechConfig = speechSdk.SpeechConfig.fromSubscription(
    config.azure.key,
    config.azure.region,
  );
  speechConfig.speechSynthesisLanguage = locale;
  speechConfig.speechSynthesisVoiceName = voice;
  speechConfig.speechSynthesisOutputFormat =
    speechSdk.SpeechSynthesisOutputFormat.Riff24Khz16BitMonoPcm;

  const synthesizer = new speechSdk.SpeechSynthesizer(speechConfig, null);
  const rawVisemes: AzureVisemeEvent[] = [];

  synthesizer.visemeReceived = (_sender, event) => {
    rawVisemes.push({
      timeMs: event.audioOffset / 10_000,
      id: event.visemeId,
    });
  };

  try {
    const result = await withTimeout(
      new Promise<speechSdk.SpeechSynthesisResult>((resolve, reject) => {
        synthesizer.speakTextAsync(text, resolve, (error) => {
          reject(new Error(String(error)));
        });
      }),
      AZURE_TIMEOUT_MS,
    );

    if (result.reason !== speechSdk.ResultReason.SynthesizingAudioCompleted) {
      const details = speechSdk.CancellationDetails.fromResult(result);
      console.error(
        '[azure:tts] canceled:',
        details.reason,
        details.ErrorCode,
        details.errorDetails,
      );
      throw new AppError(502, 'azure_tts_error');
    }

    const audio = Buffer.from(result.audioData);
    if (audio.byteLength < 100) {
      throw new AppError(502, 'azure_tts_error');
    }

    // Riff24Khz16BitMonoPcm: 24,000 samples/s * 2 bytes = 48 bytes per ms.
    const durationMs =
      result.audioDuration > 0
        ? Math.round(result.audioDuration / 10_000)
        : Math.round((audio.byteLength - 44) / 48);

    const visemes = buildVisemeTimeline(rawVisemes, durationMs);
    if (visemes.length === 0) {
      console.warn(
        '[azure:tts] No viseme events returned; the browser will use volume-based mouth movement.',
      );
    }

    return {
      audioBase64: audio.toString('base64'),
      mimeType: 'audio/wav',
      durationMs,
      visemes,
      engine: visemes.length > 0 ? 'azure-visemes' : 'amplitude-fallback',
    };
  } catch (error) {
    if (error instanceof AppError) throw error;
    console.error('[azure:tts] failed:', describeError(error));
    throw new AppError(502, 'azure_tts_error');
  } finally {
    try {
      synthesizer.close();
    } catch {
      // The synthesizer is already closed or was never started.
    }
  }
}
