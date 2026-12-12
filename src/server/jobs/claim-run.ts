import { and, count, eq, lt, sql } from 'drizzle-orm';
import type { Database, DbExecutor } from '@/server/db/client';
import { isUniqueViolation } from '@/server/db/errors';
import { agentRuns, tickets, type AgentRun, type Ticket } from '@/server/db/schema';

export type ClaimResult =
  | { kind: 'claimed'; run: AgentRun; ticket: Ticket }
  | { kind: 'skipped'; reason: 'ticket_not_found' | 'already_decided' | 'live_run' };

const CLAIMABLE_STATUSES: readonly Ticket['status'][] = ['new', 'processing'];

/**
 * Takes exclusive ownership of a ticket for one agent run (DESIGN.md §8).
 * - A decided ticket is never re-run (duplicate job delivery is harmless).
 * - A crashed run whose lease expired is marked `timeout` and replaced.
 * - A live run blocks a second one (also enforced by the one_running_run_per_ticket index).
 */
export async function claimRun(
  db: Database,
  params: { ticketId: string; jobId: string | null; now: Date; leaseMs: number },
): Promise<ClaimResult> {
  try {
    return await db.transaction(async (tx) => {
      const [ticket] = await tx
        .select()
        .from(tickets)
        .where(eq(tickets.id, params.ticketId))
        .for('update');
      if (!ticket) return { kind: 'skipped', reason: 'ticket_not_found' };
      if (!CLAIMABLE_STATUSES.includes(ticket.status))
        return { kind: 'skipped', reason: 'already_decided' };

      await expireStaleRuns(tx, params.now, params.ticketId);

      const [previous] = await tx
        .select({ value: count() })
        .from(agentRuns)
        .where(eq(agentRuns.ticketId, params.ticketId));

      const [run] = await tx
        .insert(agentRuns)
        .values({
          ticketId: params.ticketId,
          jobId: params.jobId,
          attempt: (previous?.value ?? 0) + 1,
          status: 'running',
          startedAt: params.now,
          leaseExpiresAt: new Date(params.now.getTime() + params.leaseMs),
        })
        .returning();
      if (!run) throw new Error('Run insert returned no row');

      await tx
        .update(tickets)
        .set({ status: 'processing', updatedAt: params.now })
        .where(eq(tickets.id, params.ticketId));
      return { kind: 'claimed', run, ticket };
    });
  } catch (error) {
    // A live run already owns the ticket: this delivery is a duplicate.
    if (isUniqueViolation(error, 'one_running_run_per_ticket'))
      return { kind: 'skipped', reason: 'live_run' };
    throw error;
  }
}

/** Marks runs whose lease has expired as timed out. Returns the affected ticket ids. */
export async function expireStaleRuns(
  db: DbExecutor,
  now: Date,
  ticketId?: string,
): Promise<string[]> {
  const conditions = [eq(agentRuns.status, 'running'), lt(agentRuns.leaseExpiresAt, now)];
  if (ticketId) conditions.push(eq(agentRuns.ticketId, ticketId));
  const expired = await db
    .update(agentRuns)
    .set({ status: 'timeout', error: 'Lease expired (worker crashed or stalled)', finishedAt: now })
    .where(and(...conditions))
    .returning({ ticketId: agentRuns.ticketId });
  return expired.map((row) => row.ticketId);
}

type FinishFields = Partial<
  Pick<AgentRun, 'error' | 'summary' | 'inputTokens' | 'outputTokens' | 'model' | 'promptVersion'>
>;

/**
 * Closes a run — only if it is still running. Returns false if it was reaped meanwhile,
 * so a stale worker can never overwrite the outcome recorded by recovery.
 */
export async function finishRun(
  db: DbExecutor,
  runId: string,
  status: Exclude<AgentRun['status'], 'running'>,
  now: Date,
  fields: FinishFields = {},
): Promise<boolean> {
  const updated = await db
    .update(agentRuns)
    .set({ ...fields, status, finishedAt: now })
    .where(and(eq(agentRuns.id, runId), eq(agentRuns.status, 'running')))
    .returning({ id: agentRuns.id });
  return updated.length > 0;
}

/** True while the run still owns its ticket. The agent checks this before every write (DESIGN §7.8). */
export async function isRunActive(db: DbExecutor, runId: string): Promise<boolean> {
  const [row] = await db
    .select({ active: sql<boolean>`${agentRuns.status} = 'running'` })
    .from(agentRuns)
    .where(eq(agentRuns.id, runId));
  return row?.active ?? false;
}
