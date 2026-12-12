import type { DomainDeps } from '@/server/domain/deps';
import { escalateToHuman } from '@/server/jobs/escalate';
import type { AgentRunner } from './types';

/**
 * Used when no LLM is configured: every ticket goes to a human. Failing closed is the correct
 * default for a system where a wrong refund is worse than an extra escalation.
 */
export function createUnconfiguredAgentRunner(domain: DomainDeps): AgentRunner {
  return async ({ ticketId, runId, customerId }) => {
    await escalateToHuman(domain, {
      ticketId,
      customerId,
      runId,
      reason:
        'AI agent is not configured (LLM_API_KEY / LLM_MODEL missing); needs a human decision.',
    });
    return { status: 'completed', summary: 'Escalated: agent not configured' };
  };
}
