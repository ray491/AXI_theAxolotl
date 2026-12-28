import { getConfig, LOCALES, type Language, type RuntimeEnv } from '../server/config.js';
import { AppError } from '../server/errors.js';

const AZURE_TIMEOUT_MS = 45_000;

interface SttPayload {
  RecognitionStatus?: unknown;
  DisplayText?: unknown;
  NBest?: Array<{ Display?: unknown }>;
}

function describeError(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function isTimeoutError(error: unknown): boolean {
  const name = error instanceof Error ? error.name : '';
  return name === 'TimeoutError' || name === 'AbortError';
}

function requireAzure(env: RuntimeEnv) {
  const azure = getConfig(env).azure;
  if (!azure.key || !azure.region) {
    const missing = [
      !azure.key ? 'AZURE_SPEECH_KEY' : null,
      !azure.region ? 'AZURE_SPEECH_REGION' : null,
    ].filter((name): name is string => name !== null);
    throw new AppError(503, 'not_configured', missing);
  }
  return azure;
}

export async function recognizeSpeech(
  wav: Uint8Array,
  language: Language,
  env: RuntimeEnv,
): Promise<string> {
  const azure = requireAzure(env);
  const endpoint = new URL(
    `https://${azure.region}.stt.speech.microsoft.com/speech/recognition/conversation/cognitiveservices/v1`,
  );
  endpoint.searchParams.set('language', LOCALES[language]);
  endpoint.searchParams.set('format', 'detailed');

  let response: Response;
  try {
    response = await fetch(endpoint.toString(), {
      method: 'POST',
      headers: {
        'Ocp-Apim-Subscription-Key': azure.key,
        'Content-Type': 'audio/wav; codecs=audio/pcm; samplerate=16000',
        Accept: 'application/json',
      },
      body: wav,
      signal: AbortSignal.timeout(AZURE_TIMEOUT_MS),
    });
  } catch (error) {
    if (isTimeoutError(error)) {
      console.error('[azure:stt] request timed out');
      throw new AppError(504, 'timeout');
    }
    console.error('[azure:stt] network error:', describeError(error));
    throw new AppError(502, 'azure_stt_error');
  }

  if (!response.ok) {
    let details = '';
    try {
      details = (await response.text()).slice(0, 500);
    } catch {
      details = '';
    }
    console.error(`[azure:stt] HTTP ${response.status}: ${details}`);
    if (response.status === 401 || response.status === 403) {
      throw new AppError(502, 'azure_stt_auth');
    }
    if (response.status === 429) {
      throw new AppError(429, 'rate_limited');
    }
    throw new AppError(502, 'azure_stt_error');
  }

  let payload: SttPayload | null = null;
  try {
    payload = (await response.json()) as SttPayload;
  } catch {
    payload = null;
  }

  if (!payload) {
    console.error('[azure:stt] response was not valid JSON');
    throw new AppError(502, 'azure_stt_error');
  }

  const status =
    typeof payload.RecognitionStatus === 'string'
      ? payload.RecognitionStatus
      : '';
  const best =
    Array.isArray(payload.NBest) && typeof payload.NBest[0]?.Display === 'string'
      ? payload.NBest[0].Display
      : '';
  const text = (
    typeof payload.DisplayText === 'string' && payload.DisplayText.trim()
      ? payload.DisplayText
      : best
  ).trim();

  if (status.toLowerCase() === 'success') {
    if (text) return text;
    throw new AppError(422, 'no_speech');
  }

  if (
    status === 'NoMatch' ||
    status === 'InitialSilenceTimeout' ||
    status === 'BabbleTimeout'
  ) {
    throw new AppError(422, 'no_speech');
  }

  console.error(`[azure:stt] recognition failed: ${status || 'unknown'}`);
  throw new AppError(502, 'azure_stt_error');
}
