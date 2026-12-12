import type { ActionDto, PolicyCheckDto } from '@/lib/api-types';
import type { Tone } from '@/lib/labels';

export interface Verdict {
  tone: Tone;
  title: string;
  reasons: string[];
}

const failed = (checks: PolicyCheckDto[], severity: 'HARD' | 'SOFT') =>
  checks.filter((c) => !c.passed && c.severity === severity).map((c) => c.detail);

/** One sentence that tells the reviewer where this action stands and why. */
export function verdictFor(action: ActionDto): Verdict {
  switch (action.status) {
    case 'pending_review':
      return {
        tone: 'warning',
        title: action.type === 'ESCALATE' ? 'The agent handed this request to a human' : 'Needs your decision',
        reasons: action.type === 'ESCALATE' ? [action.agentRationale ?? ''] : failed(action.policyChecks, 'SOFT'),
      };
    case 'blocked':
      return { tone: 'danger', title: 'Blocked by a guardrail — nothing was executed', reasons: failed(action.policyChecks, 'HARD') };
    case 'executed':
      return action.route === 'AUTO'
        ? { tone: 'success', title: 'Executed automatically — every policy check passed', reasons: [] }
        : { tone: 'success', title: `Approved by ${action.decidedBy ?? 'a reviewer'} and executed`, reasons: [] };
    case 'rejected':
      return {
        tone: 'neutral',
        title: `Rejected by ${action.decidedBy ?? 'a reviewer'} — nothing was executed`,
        reasons: action.decisionNote ? [action.decisionNote] : [],
      };
    case 'failed':
      return { tone: 'danger', title: 'Execution failed at the payment provider — nothing was executed', reasons: [] };
  }
}
