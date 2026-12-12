import { PgErrorCode, pgErrorCode } from '@/server/db/errors';

/** A transient failure (rate limit, 5xx, network). The job is retried with backoff. */
export class RetryableError extends Error {
  constructor(message: string, options?: { cause?: unknown }) {
    super(message, options);
    this.name = 'RetryableError';
  }
}

/** The run exceeded its deadline. Not retried: the ticket is escalated to a human (fail closed). */
export class RunDeadlineError extends Error {
  constructor(deadlineMs: number) {
    super(`Agent run exceeded its ${deadlineMs / 1000}s deadline`);
    this.name = 'RunDeadlineError';
  }
}

/** The run was reaped (lease expired) while still executing. It must stop without writing. */
export class RunNoLongerActiveError extends Error {
  constructor(runId: string) {
    super(`Agent run ${runId} is no longer active`);
    this.name = 'RunNoLongerActiveError';
  }
}

const TRANSIENT_NETWORK_CODES = new Set([
  'ECONNRESET',
  'ECONNREFUSED',
  'ETIMEDOUT',
  'EAI_AGAIN',
  'EPIPE',
]);

export function isRetryable(error: unknown): boolean {
  if (error instanceof RetryableError) return true;
  const pgCode = pgErrorCode(error);
  if (pgCode === PgErrorCode.deadlockDetected || pgCode === PgErrorCode.serializationFailure)
    return true;
  const code = (error as { code?: unknown } | null)?.code;
  return typeof code === 'string' && TRANSIENT_NETWORK_CODES.has(code);
}
