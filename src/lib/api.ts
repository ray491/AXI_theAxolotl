import type {
  ConversationMessage,
  HealthResponse,
  Language,
  SpeechClip,
} from '../types';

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

async function request<T>(url: string, init: RequestInit): Promise<T> {
  let response: Response;

  try {
    response = await fetch(url, init);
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
    const code = typeof data?.error === 'string' ? data.error : 'server_error';
    const missing = Array.isArray(data?.missing)
      ? data.missing.filter((item): item is string => typeof item === 'string')
      : undefined;
    throw new ApiError(code, response.status, missing);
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
