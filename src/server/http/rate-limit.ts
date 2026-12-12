import { ApiError } from './errors';

/*
 * Fixed-window rate limiter, in memory, per process.
 * Limitation (documented): with several instances each keeps its own counters — a shared store
 * (Postgres or Redis) would be used at scale. Enough to stop a single client flooding the LLM.
 */
interface Window {
  count: number;
  resetAt: number;
}

export interface RateLimiter {
  /** Throws 429 when the key exceeds the limit in the current window. */
  consume(key: string, now?: number): void;
}

export function createRateLimiter(limit: number, windowMs: number): RateLimiter {
  const windows = new Map<string, Window>();
  return {
    consume(key, now = Date.now()) {
      const current = windows.get(key);
      if (!current || current.resetAt <= now) {
        if (windows.size > 10_000) windows.clear(); // bound memory under abuse
        windows.set(key, { count: 1, resetAt: now + windowMs });
        return;
      }
      current.count += 1;
      if (current.count > limit) {
        const retryAfterSeconds = Math.ceil((current.resetAt - now) / 1000);
        throw new ApiError(429, 'RATE_LIMITED', 'Too many requests, try again shortly', {
          retryAfterSeconds,
        });
      }
    },
  };
}
