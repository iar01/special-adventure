import { eq } from 'drizzle-orm';
import { tickets } from '@/server/db/schema';
import type { DomainDeps } from '@/server/domain/deps';
import { proposeAction } from '@/server/domain/proposals';

/**
 * Fail closed: hand the ticket to a human. Never creates a second escalation — if the ticket already
 * has an action awaiting review (e.g. the agent proposed before failing), that one stands.
 */
export async function escalateToHuman(
  deps: DomainDeps,
  params: { ticketId: string; customerId: string; runId: string | null; reason: string },
): Promise<void> {
  const result = await proposeAction(deps, {
    ticketId: params.ticketId,
    runId: params.runId,
    requesterId: params.customerId,
    rationale: params.reason,
    reasonCategory: 'system',
    proposal: {
      type: 'ESCALATE',
      requestedOrderRef: null,
      requestedAmountCents: null,
      confidence: 'low',
    },
  });
  if (result.kind === 'duplicate') {
    await deps.db
      .update(tickets)
      .set({ status: 'awaiting_review', updatedAt: deps.now() })
      .where(eq(tickets.id, params.ticketId));
  }
}
