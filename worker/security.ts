import { getConfig, getRateLimitSettings, type RuntimeEnv } from '../server/config.js';
import { AppError } from '../server/errors.js';

const ACCESS_HEADER = 'x-axi-access-code';
const MAX_BUCKETS = 10_000;
const encoder = new TextEncoder();

interface Bucket {
  count: number;
  resetAt: number;
}

const buckets = new Map<string, Bucket>();
let nextSweepAt = 0;

export interface RateLimitResult {
  allowed: boolean;
  retryAfterSeconds?: number;
  headers: Record<string, string>;
}

function getClientKey(request: Request): string {
  // Cloudflare sets CF-Connecting-IP on every request that reaches a Worker.
  const cfIp = request.headers.get('cf-connecting-ip')?.trim();
  if (cfIp) return cfIp;

  const forwarded = request.headers.get('x-forwarded-for')?.split(',')[0]?.trim();
  return forwarded || 'unknown';
}

export function takeRateLimitToken(
  request: Request,
  env: RuntimeEnv,
): RateLimitResult {
  const options = getRateLimitSettings(env);
  const now = Date.now();

  if (now >= nextSweepAt) {
    for (const [key, bucket] of buckets) {
      if (bucket.resetAt <= now) buckets.delete(key);
    }
    nextSweepAt = now + Math.min(options.windowMs, 60_000);
  }

  const key = getClientKey(request);
  let bucket = buckets.get(key);

  if (!bucket || bucket.resetAt <= now) {
    if (!bucket && buckets.size >= MAX_BUCKETS) {
      const oldest = buckets.keys().next().value;
      if (oldest !== undefined) buckets.delete(oldest);
    }
    bucket = { count: 0, resetAt: now + options.windowMs };
    buckets.set(key, bucket);
  }

  bucket.count += 1;
  const resetSeconds = Math.max(1, Math.ceil((bucket.resetAt - now) / 1000));
  const headers: Record<string, string> = {
    'RateLimit-Limit': String(options.max),
    'RateLimit-Remaining': String(Math.max(0, options.max - bucket.count)),
    'RateLimit-Reset': String(resetSeconds),
  };

  if (bucket.count > options.max) {
    headers['Retry-After'] = String(resetSeconds);
    return { allowed: false, retryAfterSeconds: resetSeconds, headers };
  }

  return { allowed: true, headers };
}

async function sha256(value: string): Promise<Uint8Array> {
  const digest = await crypto.subtle.digest('SHA-256', encoder.encode(value));
  return new Uint8Array(digest);
}

function constantTimeEqual(left: Uint8Array, right: Uint8Array): boolean {
  if (left.byteLength !== right.byteLength) return false;

  let difference = 0;
  for (let index = 0; index < left.byteLength; index += 1) {
    difference |= left[index] ^ right[index];
  }
  return difference === 0;
}

async function codesMatch(provided: string, expected: string): Promise<boolean> {
  const [left, right] = await Promise.all([sha256(provided), sha256(expected)]);
  return constantTimeEqual(left, right);
}

export async function getAccessError(
  request: Request,
  env: RuntimeEnv,
): Promise<AppError | null> {
  const expected = getConfig(env).access.code;

  if (!expected) {
    return new AppError(503, 'not_configured', ['AXI_ACCESS_CODE']);
  }

  const provided = (request.headers.get(ACCESS_HEADER) ?? '').trim();
  if (!provided || !(await codesMatch(provided, expected))) {
    return new AppError(401, 'access_required');
  }

  return null;
}
