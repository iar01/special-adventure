import { NextRequest } from 'next/server';
import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { ApiError } from '@/server/http/errors';
import { createRateLimiter } from '@/server/http/rate-limit';
import { assertSameOrigin, MAX_BODY_BYTES, readJson } from '@/server/http/request';

const URL_BASE = 'http://localhost:3000/api/tickets';

function request(headers: Record<string, string>, body?: string): NextRequest {
  return new NextRequest(URL_BASE, { method: 'POST', headers, body });
}

function apiErrorCode(fn: () => unknown): string | undefined {
  try {
    fn();
    return undefined;
  } catch (error) {
    return error instanceof ApiError ? error.code : 'unexpected';
  }
}

describe('assertSameOrigin (CSRF)', () => {
  it('accepts a request from the same origin', () => {
    expect(
      apiErrorCode(() => assertSameOrigin(request({ origin: 'http://localhost:3000' }))),
    ).toBeUndefined();
  });

  it('rejects a cross-site origin', () => {
    expect(apiErrorCode(() => assertSameOrigin(request({ origin: 'https://evil.example' })))).toBe(
      'ORIGIN_MISMATCH',
    );
  });

  it('rejects a request with no Origin header', () => {
    expect(apiErrorCode(() => assertSameOrigin(request({})))).toBe('ORIGIN_REQUIRED');
  });

  it('rejects a malformed Origin header', () => {
    expect(apiErrorCode(() => assertSameOrigin(request({ origin: 'null' })))).toBe(
      'ORIGIN_INVALID',
    );
  });
});

describe('readJson', () => {
  const schema = z.object({ name: z.string() });

  it('rejects bodies over the size limit', async () => {
    const big = JSON.stringify({ name: 'x'.repeat(MAX_BODY_BYTES) });
    await expect(readJson(request({}, big), schema)).rejects.toMatchObject({ status: 413 });
  });

  it('rejects malformed JSON', async () => {
    await expect(readJson(request({}, '{nope'), schema)).rejects.toMatchObject({
      code: 'INVALID_JSON',
    });
  });

  it('rejects schema violations with field paths', async () => {
    await expect(readJson(request({}, '{"name":1}'), schema)).rejects.toMatchObject({
      status: 400,
      code: 'VALIDATION_FAILED',
    });
  });
});

describe('rate limiter', () => {
  it('allows up to the limit per window, then returns 429, then resets', () => {
    const limiter = createRateLimiter(2, 1000);
    limiter.consume('ip', 0);
    limiter.consume('ip', 1);
    expect(apiErrorCode(() => limiter.consume('ip', 2))).toBe('RATE_LIMITED');
    expect(apiErrorCode(() => limiter.consume('other-ip', 2))).toBeUndefined();
    expect(apiErrorCode(() => limiter.consume('ip', 1001))).toBeUndefined();
  });
});
