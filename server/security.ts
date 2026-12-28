import { createHash, timingSafeEqual } from 'node:crypto';
import type { NextFunction, Request, Response } from 'express';
import { getConfig } from './config.js';
import { AppError } from './errors.js';

const ACCESS_HEADER = 'x-axi-access-code';
const MAX_BUCKETS = 10_000;

function getHeader(req: Request, name: string): string {
  const value = req.headers[name];
  if (Array.isArray(value)) return value[0] ?? '';
  return value ?? '';
}

function codesMatch(provided: string, expected: string): boolean {
  const left = createHash('sha256').update(provided).digest();
  const right = createHash('sha256').update(expected).digest();
  return timingSafeEqual(left, right);
}

export function requireAccess(
  req: Request,
  _res: Response,
  next: NextFunction,
): void {
  const expected = getConfig(process.env).access.code;

  if (!expected) {
    next(new AppError(503, 'not_configured', ['AXI_ACCESS_CODE']));
    return;
  }

  const provided = getHeader(req, ACCESS_HEADER).trim();
  const matches = codesMatch(provided, expected);

  if (!provided || !matches) {
    next(new AppError(401, 'access_required'));
    return;
  }

  next();
}

interface RateLimitOptions {
  windowMs: number;
  max: number;
}

interface Bucket {
  count: number;
  resetAt: number;
}

export function createRateLimiter(options: RateLimitOptions) {
  const buckets = new Map<string, Bucket>();
  let nextSweepAt = 0;

  return function rateLimit(
    req: Request,
    res: Response,
    next: NextFunction,
  ): void {
    const now = Date.now();

    if (now >= nextSweepAt) {
      for (const [key, bucket] of buckets) {
        if (bucket.resetAt <= now) buckets.delete(key);
      }
      nextSweepAt = now + Math.min(options.windowMs, 60_000);
    }

    const key = req.ip || req.socket.remoteAddress || 'unknown';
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
    const resetSeconds = Math.max(
      1,
      Math.ceil((bucket.resetAt - now) / 1000),
    );

    res.setHeader('RateLimit-Limit', String(options.max));
    res.setHeader(
      'RateLimit-Remaining',
      String(Math.max(0, options.max - bucket.count)),
    );
    res.setHeader('RateLimit-Reset', String(resetSeconds));

    if (bucket.count > options.max) {
      res.setHeader('Retry-After', String(resetSeconds));
      res.status(429).json({
        error: 'rate_limited',
        retryAfterSeconds: resetSeconds,
      });
      return;
    }

    next();
  };
}
