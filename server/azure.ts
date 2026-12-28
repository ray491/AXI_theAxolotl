import * as speechSdk from 'microsoft-cognitiveservices-speech-sdk';
import { getConfig, LOCALES, type Language } from './config.js';
import { AppError } from './errors.js';

const AZURE_TIMEOUT_MS = 45_000;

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
  const config = getConfig(process.env);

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
