/** PostgreSQL SQLSTATE codes the domain reacts to. */
export const PgErrorCode = {
  uniqueViolation: '23505',
  checkViolation: '23514',
  foreignKeyViolation: '23503',
  raiseException: 'P0001',
  lockNotAvailable: '55P03',
  deadlockDetected: '40P01',
  serializationFailure: '40001',
} as const;

type ErrorWithCode = { code?: unknown; constraint?: unknown; cause?: unknown };

function findPgError(error: unknown): ErrorWithCode | undefined {
  // Drizzle may wrap the driver error in `cause`; walk the chain.
  let current: unknown = error;
  for (let depth = 0; depth < 5 && current && typeof current === 'object'; depth += 1) {
    const candidate = current as ErrorWithCode;
    if (typeof candidate.code === 'string') return candidate;
    current = candidate.cause;
  }
  return undefined;
}

export function pgErrorCode(error: unknown): string | undefined {
  const code = findPgError(error)?.code;
  return typeof code === 'string' ? code : undefined;
}

export function pgConstraintName(error: unknown): string | undefined {
  const constraint = findPgError(error)?.constraint;
  return typeof constraint === 'string' ? constraint : undefined;
}

export function isUniqueViolation(error: unknown, constraint?: string): boolean {
  return (
    pgErrorCode(error) === PgErrorCode.uniqueViolation &&
    (constraint === undefined || pgConstraintName(error) === constraint)
  );
}
