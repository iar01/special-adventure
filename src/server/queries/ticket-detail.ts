import { and, asc, desc, eq, inArray, or } from 'drizzle-orm';
import type { TicketDetailDto } from '@/lib/api-types';
import type { Database } from '@/server/db/client';
import {
  actions,
  agentRuns,
  agentSteps,
  auditEvents,
  customers,
  orderItems,
  orders,
  tickets,
} from '@/server/db/schema';
import { toActionDto, toAuditDto, toOrderDto, toStepDto } from './dto';

/** Everything a reviewer needs to decide, in one response. Returns null for an unknown ticket. */
export async function getTicketDetail(
  db: Database,
  ticketId: string,
): Promise<TicketDetailDto | null> {
  const [row] = await db
    .select({ ticket: tickets, customer: customers })
    .from(tickets)
    .innerJoin(customers, eq(customers.id, tickets.customerId))
    .where(eq(tickets.id, ticketId));
  if (!row) return null;

  const [ticketActions, customerOrders, runs] = await Promise.all([
    db
      .select()
      .from(actions)
      .where(eq(actions.ticketId, ticketId))
      .orderBy(desc(actions.createdAt)),
    // Only the requester's own orders are ever shown on their ticket.
    db
      .select()
      .from(orders)
      .where(eq(orders.customerId, row.customer.id))
      .orderBy(desc(orders.placedAt)),
    db
      .select()
      .from(agentRuns)
      .where(eq(agentRuns.ticketId, ticketId))
      .orderBy(asc(agentRuns.startedAt)),
  ]);

  const orderIds = customerOrders.map((o) => o.id);
  const runIds = runs.map((r) => r.id);
  const actionIds = ticketActions.map((a) => a.id);

  const [items, steps, audit] = await Promise.all([
    orderIds.length
      ? db.select().from(orderItems).where(inArray(orderItems.orderId, orderIds))
      : [],
    runIds.length
      ? db
          .select()
          .from(agentSteps)
          .where(inArray(agentSteps.runId, runIds))
          .orderBy(asc(agentSteps.seq))
      : [],
    db
      .select()
      .from(auditEvents)
      .where(
        or(
          and(eq(auditEvents.entity, 'ticket'), eq(auditEvents.entityId, ticketId)),
          actionIds.length
            ? and(eq(auditEvents.entity, 'action'), inArray(auditEvents.entityId, actionIds))
            : undefined,
        ),
      )
      .orderBy(asc(auditEvents.at)),
  ]);

  return {
    ticket: {
      id: row.ticket.id,
      subject: row.ticket.subject,
      body: row.ticket.body,
      status: row.ticket.status,
      customerReply: row.ticket.customerReply,
      createdAt: row.ticket.createdAt.toISOString(),
      updatedAt: row.ticket.updatedAt.toISOString(),
    },
    customer: { id: row.customer.id, name: row.customer.name, email: row.customer.email },
    actions: ticketActions.map(toActionDto),
    orders: customerOrders.map((order) =>
      toOrderDto(
        order,
        items.filter((item) => item.orderId === order.id),
      ),
    ),
    runs: runs.map((run) => ({
      id: run.id,
      attempt: run.attempt,
      status: run.status,
      model: run.model,
      promptVersion: run.promptVersion,
      startedAt: run.startedAt.toISOString(),
      finishedAt: run.finishedAt?.toISOString() ?? null,
      error: run.error,
      summary: run.summary,
      inputTokens: run.inputTokens,
      outputTokens: run.outputTokens,
      steps: steps.filter((step) => step.runId === run.id).map(toStepDto),
    })),
    audit: audit.map(toAuditDto),
  };
}
