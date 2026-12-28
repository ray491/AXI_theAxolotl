import type {
  ConversationMessage,
  HealthResponse,
  Language,
  SpeechClip,
} from '../types';

const ACCESS_STORAGE_KEY = 'axi.access-code.v1';

function readStoredAccessCode(): string {
  try {
    return window.localStorage.getItem(ACCESS_STORAGE_KEY)?.trim() ?? '';
  } catch {
    return '';
  }
}

let accessCode = typeof window === 'undefined' ? '' : readStoredAccessCode();

export function getAccessCode(): string {
  return accessCode;
}

export function storeAccessCode(value: string): void {
  accessCode = value.trim();
  try {
    window.localStorage.setItem(ACCESS_STORAGE_KEY, accessCode);
  } catch {
    // Storage can be blocked (for example in strict private mode). The code
    // still works for this page load.
  }
}

export function clearAccessCode(): void {
  accessCode = '';
  try {
    window.localStorage.removeItem(ACCESS_STORAGE_KEY);
  } catch {
    // Nothing to clear when storage is unavailable.
  }
}

export class ApiError extends Error {
  readonly code: string;
  readonly status: number;
  readonly missing?: string[];

  constructor(code: string, status: number, missing?: string[]) {
    super(code);
    this.name = 'ApiError';
    this.code = code;
    this.status = status;
    this.missing = missing;
  }
}

export function isAbortError(error: unknown): boolean {
  return (
    typeof error === 'object' &&
    error !== null &&
    'name' in error &&
    (error as { name?: string }).name === 'AbortError'
  );
}

function withAccessHeader(
  headers: HeadersInit | undefined,
  code: string,
): HeadersInit | undefined {
  if (!code) return headers;

  const next: Record<string, string> = {};
  if (headers instanceof Headers) {
    headers.forEach((value, key) => {
      next[key] = value;
    });
  } else if (Array.isArray(headers)) {
    for (const [key, value] of headers) next[key] = value;
  } else if (headers) {
    Object.assign(next, headers);
  }
  next['X-Axi-Access-Code'] = code;
  return next;
}

async function request<T>(
  url: string,
  init: RequestInit,
  accessOverride?: string,
): Promise<T> {
  let response: Response;
  const code = accessOverride ?? accessCode;

  try {
    response = await fetch(url, {
      ...init,
      headers: withAccessHeader(init.headers, code),
    });
  } catch (error) {
    if (isAbortError(error)) throw error;
    throw new ApiError('network', 0);
  }

  let payload: unknown = null;
  try {
    payload = await response.json();
  } catch {
    payload = null;
  }

  if (!response.ok) {
    const data = payload as { error?: unknown; missing?: unknown } | null;
    const errorCode =
      typeof data?.error === 'string' ? data.error : 'server_error';
    const missing = Array.isArray(data?.missing)
      ? data.missing.filter((item): item is string => typeof item === 'string')
      : undefined;
    throw new ApiError(errorCode, response.status, missing);
  }

  if (payload === null) {
    throw new ApiError('server_error', response.status);
  }

  return payload as T;
}

export const api = {
  health(signal?: AbortSignal): Promise<HealthResponse> {
    return request<HealthResponse>('/api/health', {
      method: 'GET',
      cache: 'no-store',
      signal,
    });
  },

  checkAccess(code: string, signal?: AbortSignal): Promise<{ ok: true }> {
    return request<{ ok: true }>(
      '/api/access',
      {
        method: 'GET',
        cache: 'no-store',
        signal,
      },
      code,
    );
  },

  transcribe(
    wav: Blob,
    language: Language,
    signal: AbortSignal,
  ): Promise<{ text: string }> {
    return request<{ text: string }>('/api/transcribe', {
      method: 'POST',
      headers: {
        'Content-Type': 'audio/wav',
        'X-Axi-Language': language,
      },
      body: wav,
      signal,
    });
  },

  chat(
    messages: ConversationMessage[],
    language: Language,
    signal: AbortSignal,
  ): Promise<{ reply: string }> {
    return request<{ reply: string }>('/api/chat', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        language,
        messages: messages.map(({ role, content }) => ({ role, content })),
      }),
      signal,
    });
  },

  speak(
    text: string,
    language: Language,
    signal: AbortSignal,
  ): Promise<SpeechClip> {
    return request<SpeechClip>('/api/speak', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ language, text }),
      signal,
    });
  },
};
