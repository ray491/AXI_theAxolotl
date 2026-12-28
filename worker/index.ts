import {
  getConfigStatus,
  type Language,
  type RuntimeEnv,
} from '../server/config.js';
import { AppError } from '../server/errors.js';
import { createReply, type ChatTurn } from '../server/openai.js';
import { recognizeSpeech } from './azure.js';
import { synthesizeSpeech } from './edge.js';
import { getAccessError, takeRateLimitToken } from './security.js';

interface AssetsBinding {
  fetch(request: Request): Promise<Response>;
}

interface WorkerEnv {
  ASSETS?: AssetsBinding;
  [key: string]: unknown;
}

const JSON_MAX_BYTES = 64 * 1024;
const AUDIO_MAX_BYTES = 8 * 1024 * 1024;
const AUDIO_CONTENT_TYPES = new Set([
  'audio/wav',
  'audio/x-wav',
  'application/octet-stream',
]);

function runtimeEnv(env: WorkerEnv): RuntimeEnv {
  return env as unknown as RuntimeEnv;
}

function json(
  status: number,
  body: unknown,
  extraHeaders: Record<string, string> = {},
): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
      ...extraHeaders,
    },
  });
}

function addHeaders(
  response: Response,
  extraHeaders: Record<string, string>,
): Response {
  if (Object.keys(extraHeaders).length === 0) return response;

  const headers = new Headers(response.headers);
  for (const [name, value] of Object.entries(extraHeaders)) {
    headers.set(name, value);
  }
  return new Response(response.body, {
    status: response.status,
    statusText: response.statusText,
    headers,
  });
}

function parseLanguage(value: unknown): Language {
  if (value === 'de' || value === 'nl') return value;
  throw new AppError(400, 'invalid_language');
}

function normalizeHistory(value: unknown): ChatTurn[] {
  if (!Array.isArray(value)) {
    throw new AppError(400, 'invalid_request');
  }

  const turns: ChatTurn[] = [];
  let totalChars = 0;

  for (const item of value.slice(-12)) {
    if (!item || typeof item !== 'object') {
      throw new AppError(400, 'invalid_request');
    }

    const role = (item as { role?: unknown }).role;
    const content = (item as { content?: unknown }).content;

    if (role !== 'user' && role !== 'assistant') {
      throw new AppError(400, 'invalid_request');
    }
    if (typeof content !== 'string') {
      throw new AppError(400, 'invalid_request');
    }

    const trimmed = content.trim();
    if (!trimmed || trimmed.length > 3000) {
      throw new AppError(400, 'invalid_request');
    }

    totalChars += trimmed.length;
    turns.push({ role, content: trimmed });
  }

  if (turns.length === 0 || totalChars > 12_000) {
    throw new AppError(400, 'invalid_request');
  }
  if (turns[turns.length - 1].role !== 'user') {
    throw new AppError(400, 'invalid_request');
  }

  return turns;
}

async function readLimitedBytes(
  request: Request,
  limitBytes: number,
): Promise<Uint8Array> {
  const declared = Number(request.headers.get('content-length') ?? '');
  if (Number.isFinite(declared) && declared > limitBytes) {
    throw new AppError(413, 'payload_too_large');
  }

  const buffer = await request.arrayBuffer();
  if (buffer.byteLength > limitBytes) {
    throw new AppError(413, 'payload_too_large');
  }
  return new Uint8Array(buffer);
}

async function readJsonBody(request: Request): Promise<unknown> {
  const bytes = await readLimitedBytes(request, JSON_MAX_BYTES);
  if (bytes.byteLength === 0) return {};

  try {
    return JSON.parse(new TextDecoder().decode(bytes));
  } catch {
    throw new AppError(400, 'invalid_request');
  }
}

function toErrorResponse(error: unknown, request: Request, path: string): Response {
  if (error instanceof AppError) {
    if (error.status >= 500) {
      console.error(
        `[api] ${request.method} ${path} -> ${error.status} ${error.code}`,
      );
    }
    return json(error.status, {
      error: error.code,
      ...(error.missing ? { missing: error.missing } : {}),
    });
  }

  const known = error as { message?: string };
  console.error(
    `[api] ${request.method} ${path} failed:`,
    known?.message ?? String(error),
  );
  return json(500, { error: 'server_error' });
}

async function withAccess(
  request: Request,
  env: WorkerEnv,
  path: string,
  handler: () => Promise<Response>,
): Promise<Response> {
  const rate = takeRateLimitToken(request, runtimeEnv(env));

  if (!rate.allowed) {
    return json(
      429,
      { error: 'rate_limited', retryAfterSeconds: rate.retryAfterSeconds },
      rate.headers,
    );
  }

  let response: Response;
  try {
    const accessError = await getAccessError(request, runtimeEnv(env));
    if (accessError) {
      response = toErrorResponse(accessError, request, path);
    } else {
      response = await handler();
    }
  } catch (error) {
    response = toErrorResponse(error, request, path);
  }

  return addHeaders(response, rate.headers);
}

async function handleTranscribe(
  request: Request,
  env: WorkerEnv,
): Promise<Response> {
  const language = parseLanguage(request.headers.get('x-axi-language'));
  const contentType = (request.headers.get('content-type') ?? '')
    .split(';')[0]
    .trim()
    .toLowerCase();

  if (!AUDIO_CONTENT_TYPES.has(contentType)) {
    throw new AppError(400, 'invalid_audio');
  }

  const audio = await readLimitedBytes(request, AUDIO_MAX_BYTES);
  if (
    audio.byteLength < 200 ||
    String.fromCharCode(...audio.subarray(0, 4)) !== 'RIFF' ||
    String.fromCharCode(...audio.subarray(8, 12)) !== 'WAVE'
  ) {
    throw new AppError(400, 'invalid_audio');
  }

  const text = await recognizeSpeech(audio, language, runtimeEnv(env));
  return json(200, { text });
}

async function handleChat(request: Request, env: WorkerEnv): Promise<Response> {
  const body = ((await readJsonBody(request)) ?? {}) as {
    language?: unknown;
    messages?: unknown;
  };
  const language = parseLanguage(body.language);
  const messages = normalizeHistory(body.messages);
  const reply = await createReply(language, messages, runtimeEnv(env));
  return json(200, { reply });
}

async function handleSpeak(request: Request, env: WorkerEnv): Promise<Response> {
  const body = ((await readJsonBody(request)) ?? {}) as {
    language?: unknown;
    text?: unknown;
  };
  const language = parseLanguage(body.language);

  if (typeof body.text !== 'string') {
    throw new AppError(400, 'invalid_request');
  }

  const text = body.text.trim();
  if (!text || text.length > 1200) {
    throw new AppError(400, 'invalid_request');
  }

  const speech = await synthesizeSpeech(text, language, runtimeEnv(env));
  return json(200, speech);
}

async function routeApi(request: Request, env: WorkerEnv): Promise<Response> {
  const { pathname } = new URL(request.url);
  const method = request.method.toUpperCase();

  if (pathname === '/api/health' && method === 'GET') {
    return json(200, { ok: true, ...getConfigStatus(runtimeEnv(env)) });
  }

  if (pathname === '/api/access' && method === 'GET') {
    return withAccess(request, env, pathname, async () => json(200, { ok: true }));
  }

  if (pathname === '/api/transcribe' && method === 'POST') {
    return withAccess(request, env, pathname, () => handleTranscribe(request, env));
  }

  if (pathname === '/api/chat' && method === 'POST') {
    return withAccess(request, env, pathname, () => handleChat(request, env));
  }

  if (pathname === '/api/speak' && method === 'POST') {
    return withAccess(request, env, pathname, () => handleSpeak(request, env));
  }

  return json(404, { error: 'not_found' });
}

export default {
  async fetch(request: Request, env: WorkerEnv): Promise<Response> {
    const { pathname } = new URL(request.url);

    if (pathname === '/api' || pathname.startsWith('/api/')) {
      try {
        return await routeApi(request, env);
      } catch (error) {
        return toErrorResponse(error, request, pathname);
      }
    }

    if (!env.ASSETS) {
      return new Response('Asset handler is not available.', { status: 503 });
    }

    const response = await env.ASSETS.fetch(request);
    const contentType = response.headers.get('content-type') ?? '';
    if (contentType.toLowerCase().includes('text/html')) {
      // Always revalidate the page shell so a deploy is picked up at once.
      const headers = new Headers(response.headers);
      headers.set('Cache-Control', 'no-store');
      return new Response(response.body, {
        status: response.status,
        statusText: response.statusText,
        headers,
      });
    }

    return response;
  },
};
