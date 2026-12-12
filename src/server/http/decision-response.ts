import type { NextResponse } from 'next/server';
import type { ApiErrorBody, DecisionResponse } from '@/lib/api-types';
import type { DecisionOutcome } from '@/server/domain/decisions';
import { toActionDto } from '@/server/queries/dto';
import { errorResponse } from './errors';
import { json } from './api-route';

/** The single mapping from domain decision outcomes to HTTP. */
export function decisionResponse(
  result: DecisionOutcome,
): NextResponse<DecisionResponse | ApiErrorBody> {
  switch (result.outcome) {
    case 'executed':
    case 'rejected':
      return json({ action: toActionDto(result.action) });
    case 'conflict': {
      const alreadyDecided = result.action.status !== 'pending_review';
      return errorResponse(409, {
        code: alreadyDecided ? 'ALREADY_DECIDED' : 'STALE_VERSION',
        message: alreadyDecided
          ? `Already ${result.action.status.replace('_', ' ')} by ${result.action.decidedBy ?? 'someone else'}`
          : 'This action changed since you opened it. Review the latest state.',
        details: { action: toActionDto(result.action) },
      });
    }
    case 'blocked':
      return errorResponse(422, {
        code: 'GUARDRAIL_BLOCKED',
        message: 'The order changed and this action is no longer allowed. Nothing was executed.',
        details: { action: toActionDto(result.action) },
      });
    case 'failed':
      return errorResponse(502, {
        code: 'EXECUTION_FAILED',
        message: 'The payment provider failed. Nothing was executed.',
        details: { action: toActionDto(result.action) },
      });
    case 'not_found':
      return errorResponse(404, { code: 'NOT_FOUND', message: 'Action not found' });
  }
}
