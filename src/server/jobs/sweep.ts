import { and, count, eq, inArray, lt, sql } from 'drizzle-orm';
import type { Logger } from 'pino';
import { actions, agentRuns, auditEvents, tickets } from '@/server/db/schema';
import type { DomainDeps } from '@/server/domain/deps';
import { expireStaleRuns } from './claim-run';
import { escalateToHuman } from './escalate';

export interface SweepConfig {
  /** A `new` ticket older than this without a live run is (re-)enqueued. */
  stuckAfterMs: number;
  /** Agent runs a ticket may get before it goes to a human — counted since the last reviewer re-run. */
  maxAttemptsPerTicket: number;
}

export interface SweepResult {
  expiredRuns: number;
  enqueued: string[];
  escalated: string[];
}

/*
 * Periodic recovery (every minute + on worker start). Makes the ticket row the outbox:
 *  1. runs whose lease expired (crashed worker) are marked `timeout`;
 *  2. tickets still waiting with no live run and no active action are enqueued again —
 *     this also picks up tickets whose enqueue was lost, and the seed data;
 *  3. tickets that used all attempts are escalated to a human (fail closed).
 */
export async function sweep(
  /** `enqueue` resolves false when the ticket already has a queued job (de-duplicated). */
  deps: {
    domain: DomainDeps;
    logger: Logger;
    enqueue: (ticketId: string) => Promise<boolean | void>;
  },
  config: SweepConfig,
): Promise<SweepResult> {
  const { domain, logger } = deps;
  const now = domain.now();
  const expired = await expireStaleRuns(domain.db, now);

  const waiting = await domain.db
    .select({ id: tickets.id, customerId: tickets.customerId })
    .from(tickets)
    .where(
      and(
        inArray(tickets.status, ['new', 'processing']),
        lt(tickets.updatedAt, new Date(now.getTime() - config.stuckAfterMs)),
        sql`NOT EXISTS (SELECT 1 FROM ${agentRuns} r WHERE r.ticket_id = ${tickets.id} AND r.status = 'running')`,
        sql`NOT EXISTS (SELECT 1 FROM ${actions} a WHERE a.ticket_id = ${tickets.id} AND a.status = 'pending_review')`,
      ),
    );

  const result: SweepResult = { expiredRuns: expired.length, enqueued: [], escalated: [] };
  for (const ticket of waiting) {
    // A reviewer's "Re-run" starts a fresh budget: only runs after the latest RERUN_REQUESTED count.
    const [attempts] = await domain.db
      .select({ value: count() })
      .from(agentRuns)
      .where(
        and(
          eq(agentRuns.ticketId, ticket.id),
          sql`${agentRuns.startedAt} > COALESCE((
            SELECT max(${auditEvents.at}) FROM ${auditEvents}
            WHERE ${auditEvents.entity} = 'ticket'
              AND ${auditEvents.entityId} = ${ticket.id}::text
              AND ${auditEvents.event} = 'RERUN_REQUESTED'
          ), '-infinity'::timestamptz)`,
        ),
      );
    if ((attempts?.value ?? 0) >= config.maxAttemptsPerTicket) {
      await escalateToHuman(domain, {
        ticketId: ticket.id,
        customerId: ticket.customerId,
        runId: null,
        reason: `Automatic handling did not complete after ${config.maxAttemptsPerTicket} attempts`,
      });
      result.escalated.push(ticket.id);
    } else {
      // Touch updatedAt so the same ticket is not re-enqueued on every sweep while its job waits.
      await domain.db
        .update(tickets)
        .set({ status: 'new', updatedAt: now })
        .where(eq(tickets.id, ticket.id));
      // Count only jobs actually created; `false` means it was already queued.
      if ((await deps.enqueue(ticket.id)) !== false) result.enqueued.push(ticket.id);
    }
  }

  if (result.expiredRuns || result.enqueued.length || result.escalated.length) {
    logger.info(
      {
        expiredRuns: result.expiredRuns,
        enqueued: result.enqueued.length,
        escalated: result.escalated.length,
      },
      'sweep completed',
    );
  }
  return result;
}
