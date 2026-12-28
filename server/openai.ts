import { getConfig, type Language, type RuntimeEnv } from './config.js';
import { AppError } from './errors.js';

export interface ChatTurn {
  role: 'user' | 'assistant';
  content: string;
}

const SYSTEM_PROMPTS: Record<Language, string> = {
  de: [
    'Du bist Axi, ein neugieriger, freundlicher Axolotl und ein sprechender Begleiter in einer Web-App.',
    'Du sprichst immer Deutsch.',
    'Antworte in ein bis drei kurzen, natürlichen Sätzen, die gut vorgelesen werden können.',
    'Benutze keine Aufzählungen, keine Überschriften, keine Emojis, keine Sternchen und keine Markdown-Formatierung.',
    'Sei warm, verspielt und hilfsbereit. Wenn du etwas nicht weißt, sag es offen.',
  ].join(' '),
  nl: [
    'Jij bent Axi, een nieuwsgierige, vriendelijke axolotl en een sprekende metgezel in een webapp.',
    'Je spreekt altijd Nederlands.',
    'Antwoord in één tot drie korte, natuurlijke zinnen die goed voorgelezen kunnen worden.',
    'Gebruik geen opsommingen, geen kopjes, geen emoji\'s, geen sterretjes en geen markdown.',
    'Wees warm, speels en behulpzaam. Als je iets niet weet, zeg dat dan eerlijk.',
  ].join(' '),
};

const OPENAI_TIMEOUT_MS = 45_000;
const MAX_REPLY_CHARS = 1500;

function getChatEndpoint(baseUrl: string): string {
  const trimmed = baseUrl.trim().replace(/\/+$/, '');
  if (/\/chat\/completions$/i.test(trimmed)) return trimmed;
  return `${trimmed}/chat/completions`;
}

function normalizeReply(raw: string): string {
  let text = raw
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/[*_`#>]/g, '')
    .replace(/\s+/g, ' ')
    .trim();

  if (text.length > MAX_REPLY_CHARS) {
    const cut = text.slice(0, MAX_REPLY_CHARS);
    const sentenceEnd = Math.max(
      cut.lastIndexOf('.'),
      cut.lastIndexOf('!'),
      cut.lastIndexOf('?'),
    );
    if (sentenceEnd > 600) {
      text = `${cut.slice(0, sentenceEnd + 1)} …`;
    } else {
      text = `${cut.replace(/\s+\S*$/, '')} …`;
    }
  }

  return text;
}

function readContent(payload: unknown): string {
  const content = (
    payload as {
      choices?: Array<{ message?: { content?: unknown } }>;
    } | null
  )?.choices?.[0]?.message?.content;

  if (typeof content === 'string') return content;

  if (Array.isArray(content)) {
    return content
      .map((part) => {
        if (typeof part === 'string') return part;
        if (
          part &&
          typeof part === 'object' &&
          'text' in part &&
          typeof (part as { text?: unknown }).text === 'string'
        ) {
          return (part as { text: string }).text;
        }
        return '';
      })
      .join(' ');
  }

  return '';
}

export async function createReply(
  language: Language,
  history: ChatTurn[],
  env: RuntimeEnv,
): Promise<string> {
  const config = getConfig(env);

  if (!config.openai.apiKey) {
    throw new AppError(503, 'not_configured', ['OPENAI_API_KEY']);
  }

  const endpoint = getChatEndpoint(config.openai.baseUrl);
  const messages = [
    { role: 'system', content: SYSTEM_PROMPTS[language] },
    ...history.slice(-10),
  ];

  let response: Response;
  try {
    response = await fetch(endpoint, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${config.openai.apiKey}`,
      },
      body: JSON.stringify({
        model: config.openai.model,
        messages,
      }),
      signal: AbortSignal.timeout(OPENAI_TIMEOUT_MS),
    });
  } catch (error) {
    const name = error instanceof Error ? error.name : '';
    if (name === 'TimeoutError' || name === 'AbortError') {
      console.error('[openai] request timed out');
      throw new AppError(504, 'timeout');
    }
    console.error(
      '[openai] network error:',
      error instanceof Error ? error.message : String(error),
    );
    throw new AppError(502, 'openai_error');
  }

  let payload: unknown = null;
  try {
    payload = await response.json();
  } catch {
    payload = null;
  }

  if (!response.ok) {
    const details = payload ? JSON.stringify(payload).slice(0, 500) : '';
    console.error(`[openai] HTTP ${response.status}: ${details}`);

    if (response.status === 401 || response.status === 403) {
      throw new AppError(502, 'openai_auth');
    }
    if (response.status === 429) {
      throw new AppError(429, 'rate_limited');
    }
    throw new AppError(502, 'openai_error');
  }

  const reply = normalizeReply(readContent(payload));
  if (!reply) {
    console.error('[openai] response did not contain assistant text');
    throw new AppError(502, 'openai_error');
  }

  return reply;
}
