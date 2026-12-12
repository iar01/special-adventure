import type { NextRequest } from 'next/server';
import type { z } from 'zod';
import { ApiError } from './errors';

export const MAX_BODY_BYTES = 16 * 1024;

/** Reads, size-limits, parses and validates a JSON body. Never trusts Content-Length alone. */
export async function readJson<S extends z.ZodTypeAny>(
  request: NextRequest,
  schema: S,
  maxBytes = MAX_BODY_BYTES,
): Promise<z.infer<S>> {
  const text = await request.text();
  if (Buffer.byteLength(text, 'utf8') > maxBytes) {
    throw new ApiError(413, 'PAYLOAD_TOO_LARGE', `Request body exceeds ${maxBytes} bytes`);
  }
  let json: unknown;
  try {
    json = text.length === 0 ? {} : JSON.parse(text);
  } catch {
    throw new ApiError(400, 'INVALID_JSON', 'Request body is not valid JSON');
  }
  return parseOrThrow(schema, json);
}

export function parseOrThrow<S extends z.ZodTypeAny>(schema: S, value: unknown): z.infer<S> {
  const result = schema.safeParse(value);
  if (!result.success) {
    const fields = result.error.issues.map((issue) => ({
      path: issue.path.join('.'),
      message: issue.message,
    }));
    throw new ApiError(400, 'VALIDATION_FAILED', 'Request is invalid', { fields });
  }
  return result.data;
}

/**
 * CSRF defence for state-changing requests: the browser-supplied Origin must match the host serving
 * the API. Combined with SameSite=Strict cookies. Requests without an Origin are rejected too.
 */
export function assertSameOrigin(request: NextRequest): void {
  const origin = request.headers.get('origin');
  const host =
    request.headers.get('x-forwarded-host') ?? request.headers.get('host') ?? request.nextUrl.host;
  if (!origin || !host) {
    throw new ApiError(403, 'ORIGIN_REQUIRED', 'Cross-origin or origin-less request rejected');
  }
  let originHost: string;
  try {
    originHost = new URL(origin).host;
  } catch {
    throw new ApiError(403, 'ORIGIN_INVALID', 'Cross-origin or origin-less request rejected');
  }
  if (originHost !== host) {
    throw new ApiError(403, 'ORIGIN_MISMATCH', 'Cross-origin or origin-less request rejected');
  }
}

/** Best-effort client address for rate limiting (set by the platform proxy in production). */
export function clientAddress(request: NextRequest): string {
  const forwarded = request.headers.get('x-forwarded-for');
  return forwarded?.split(',')[0]?.trim() || request.headers.get('x-real-ip') || 'local';
}
