import { NextResponse } from 'next/server';
import type { ApiErrorBody } from '@/lib/api-types';

/** An expected, client-facing failure. Anything else becomes a generic 500. */
export class ApiError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
    readonly details?: unknown,
  ) {
    super(message);
    this.name = 'ApiError';
  }
}

export function errorResponse(
  status: number,
  body: ApiErrorBody,
  headers?: Record<string, string>,
): NextResponse<ApiErrorBody> {
  return NextResponse.json(body, { status, headers });
}
