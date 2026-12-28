import 'dotenv/config';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import express, {
  type NextFunction,
  type Request,
  type Response,
} from 'express';
import { recognizeSpeech } from './azure.js';
import { synthesizeSpeech } from './tts.js';
import type { Language } from './config.js';
import {
  getConfig,
  getConfigStatus,
  getRateLimitSettings,
  getTrustProxy,
} from './config.js';
import { AppError } from './errors.js';
import { createReply, type ChatTurn } from './openai.js';
import { createRateLimiter, requireAccess } from './security.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const distDir = path.resolve(__dirname, '..', 'dist');
const isProduction =
  process.env.NODE_ENV === 'production' || process.argv.includes('--prod');
const port = Number.parseInt(process.env.PORT ?? '3000', 10) || 3000;

const app = express();
app.disable('x-powered-by');

const trustProxy = getTrustProxy(process.env);
if (trustProxy !== undefined) {
  app.set('trust proxy', trustProxy);
}

const rateLimitSettings = getRateLimitSettings(process.env);
const rateLimit = createRateLimiter(rateLimitSettings);
const jsonBody = express.json({ limit: '64kb' });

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

function getHeader(req: Request, name: string): string | undefined {
  const value = req.headers[name.toLowerCase()];
  return Array.isArray(value) ? value[0] : value;
}

// Health and setup status are public. Every route that can spend credits
// is rate-limited first, then requires the shared access code.
app.get('/api/health', (_req: Request, res: Response) => {
  res.setHeader('Cache-Control', 'no-store');
  res.json({ ok: true, ...getConfigStatus(process.env) });
});

app.get('/api/access', rateLimit, requireAccess, (_req: Request, res: Response) => {
  res.setHeader('Cache-Control', 'no-store');
  res.json({ ok: true });
});

app.post(
  '/api/transcribe',
  rateLimit,
  requireAccess,
  express.raw({
    type: ['audio/wav', 'audio/x-wav', 'application/octet-stream'],
    limit: '8mb',
  }),
  async (req: Request, res: Response) => {
    const language = parseLanguage(getHeader(req, 'x-axi-language'));
    const audio = Buffer.isBuffer(req.body) ? req.body : null;

    if (
      !audio ||
      audio.byteLength < 200 ||
      audio.subarray(0, 4).toString('ascii') !== 'RIFF' ||
      audio.subarray(8, 12).toString('ascii') !== 'WAVE'
    ) {
      throw new AppError(400, 'invalid_audio');
    }

    const text = await recognizeSpeech(audio, language);
    res.json({ text });
  },
);

app.post(
  '/api/chat',
  rateLimit,
  requireAccess,
  jsonBody,
  async (req: Request, res: Response) => {
    const body = (req.body ?? {}) as { language?: unknown; messages?: unknown };
    const language = parseLanguage(body.language);
    const messages = normalizeHistory(body.messages);
    const reply = await createReply(language, messages, process.env);
    res.json({ reply });
  },
);

app.post(
  '/api/speak',
  rateLimit,
  requireAccess,
  jsonBody,
  async (req: Request, res: Response) => {
    const body = (req.body ?? {}) as { language?: unknown; text?: unknown };
    const language = parseLanguage(body.language);

    if (typeof body.text !== 'string') {
      throw new AppError(400, 'invalid_request');
    }

    const text = body.text.trim();
    if (!text || text.length > 1200) {
      throw new AppError(400, 'invalid_request');
    }

    const speech = await synthesizeSpeech(text, language, process.env);
    res.json(speech);
  },
);

app.use('/api', (_req: Request, res: Response) => {
  res.status(404).json({ error: 'not_found' });
});

const httpServer = http.createServer(app);

if (isProduction) {
  app.use(express.static(distDir, { index: false }));
  app.use((req: Request, res: Response, next: NextFunction) => {
    if (req.method !== 'GET' || req.path.startsWith('/api/')) {
      next();
      return;
    }
    res.sendFile(path.join(distDir, 'index.html'));
  });
} else {
  const additionalHosts = (process.env.__VITE_ADDITIONAL_SERVER_ALLOWED_HOSTS ?? '')
    .split(',')
    .map((host) => host.trim())
    .filter(Boolean);

  // Vite is a development-only dependency. Keep it out of the production
  // import graph so `npm start` works after `npm ci --omit=dev`.
  const { createServer: createViteServer } = await import('vite');
  const vite = await createViteServer({
    server: {
      middlewareMode: true,
      hmr: { server: httpServer },
      ...(additionalHosts.length > 0 ? { allowedHosts: additionalHosts } : {}),
    },
    appType: 'spa',
  });

  app.use(vite.middlewares);
}

app.use((error: unknown, req: Request, res: Response, next: NextFunction) => {
  if (res.headersSent) {
    next(error);
    return;
  }

  if (error instanceof AppError) {
    if (error.status >= 500) {
      console.error(`[api] ${req.method} ${req.path} -> ${error.status} ${error.code}`);
    }
    res.status(error.status).json({
      error: error.code,
      ...(error.missing ? { missing: error.missing } : {}),
    });
    return;
  }

  const known = error as { type?: string; status?: number; message?: string };
  if (known?.type === 'entity.too.large') {
    res.status(413).json({ error: 'payload_too_large' });
    return;
  }
  if (known?.type === 'entity.parse.failed' || known?.status === 400) {
    res.status(400).json({ error: 'invalid_request' });
    return;
  }

  console.error(
    `[api] ${req.method} ${req.path} failed:`,
    known?.message ?? String(error),
  );
  res.status(500).json({ error: 'server_error' });
});

httpServer.listen(port, '0.0.0.0', () => {
  const accessConfigured = Boolean(getConfig(process.env).access.code);
  console.log(
    `[axi] listening on http://localhost:${port} (${isProduction ? 'production' : 'development'})`,
  );
  console.log(
    accessConfigured
      ? '[axi] access check: on (shared access code required)'
      : '[axi] access check: blocked (set AXI_ACCESS_CODE to enable voice and chat)',
  );
  console.log(
    `[axi] rate limit: ${rateLimitSettings.max} requests per ${rateLimitSettings.windowSeconds}s per IP`,
  );
});
