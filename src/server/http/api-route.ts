import { randomUUID } from 'node:crypto';
import { NextResponse, type NextRequest } from 'next/server';
import { getLogger } from '@/server/logger';
import { ApiError, errorResponse } from './errors';
import { assertSameOrigin } from './request';

type RouteContext<P> = { params: Promise<P> };

interface ApiRouteOptions {
  /** State-changing route: enforces the same-origin (CSRF) check. */
  mutating?: boolean;
}

/**
 * Wraps every route handler: CSRF check, request id, one error → HTTP mapping, and no stack traces
 * or SQL ever reach the client. Handlers stay thin: parse → call domain → map result.
 */
export function apiRoute<P extends Record<string, string> = Record<string, never>>(
  options: ApiRouteOptions,
  handler: (request: NextRequest, params: P) => Promise<NextResponse>,
) {
  return async (request: NextRequest, context: RouteContext<P>): Promise<NextResponse> => {
    const requestId = randomUUID();
    try {
      if (options.mutating) assertSameOrigin(request);
      const params = ((await context?.params) ?? {}) as P;
      const response = await handler(request, params);
      response.headers.set('x-request-id', requestId);
      return response;
    } catch (error) {
      if (error instanceof ApiError) {
        return errorResponse(
          error.status,
          { code: error.code, message: error.message, details: error.details },
          { 'x-request-id': requestId },
        );
      }
      getLogger().error(
        { err: error, requestId, method: request.method, path: request.nextUrl.pathname },
        'unhandled API error',
      );
      return errorResponse(
        500,
        { code: 'INTERNAL_ERROR', message: 'Something went wrong. Reference: ' + requestId },
        { 'x-request-id': requestId },
      );
    }
  };
}

export function json<T>(body: T, status = 200): NextResponse<T> {
  return NextResponse.json(body, { status });
}
