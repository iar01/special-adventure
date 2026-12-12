import { and, eq } from 'drizzle-orm';
import type { Database } from '@/server/db/client';
import { actions, agentRuns, tickets } from '@/server/db/schema';
import { recordAudit } from '@/server/domain/audit';

export type RerunResult = { kind: 'ok' } | { kind: 'not_found' } | { kind: 'busy'; reason: string };

/**
 * Lets a reviewer send a ticket back to the agent (e.g. after a blocked or failed action, once the
 * circumstances changed). Allowed only when nothing is in flight. Creates a NEW run and a NEW action —
 * a terminal action is never revived.
 */
export async function requestRerun(
  db: Database,
  ticketId: string,
  reviewer: string,
): Promise<RerunResult> {
  return db.transaction(async (tx) => {
    const [ticket] = await tx.select().from(tickets).where(eq(tickets.id, ticketId)).for('update');
    if (!ticket) return { kind: 'not_found' };

    const [pending] = await tx
      .select({ id: actions.id })
      .from(actions)
      .where(and(eq(actions.ticketId, ticketId), eq(actions.status, 'pending_review')))
      .limit(1);
    if (pending)
      return { kind: 'busy', reason: 'An action is waiting for review — decide it first.' };

    const [running] = await tx
      .select({ id: agentRuns.id })
      .from(agentRuns)
      .where(and(eq(agentRuns.ticketId, ticketId), eq(agentRuns.status, 'running')))
      .limit(1);
    if (running) return { kind: 'busy', reason: 'The agent is already working on this ticket.' };

    await tx
      .update(tickets)
      .set({ status: 'new', updatedAt: new Date() })
      .where(eq(tickets.id, ticketId));
    await recordAudit(tx, {
      actorType: 'reviewer',
      actor: reviewer,
      entity: 'ticket',
      entityId: ticketId,
      event: 'RERUN_REQUESTED',
    });
    return { kind: 'ok' };
  });
}
