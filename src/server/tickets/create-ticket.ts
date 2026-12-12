import { eq } from 'drizzle-orm';
import type { CreateTicketInput } from '@/lib/schemas';
import type { Database } from '@/server/db/client';
import { customers, tickets, type Ticket } from '@/server/db/schema';
import { recordAudit } from '@/server/domain/audit';

export type CreateTicketResult = { kind: 'created'; ticket: Ticket } | { kind: 'unknown_customer' };

/**
 * Records a customer request. The customer is resolved server-side (simulation console: the
 * customer is picked from a list; in production it comes from the authenticated channel).
 * The ticket row is the outbox: the caller enqueues after commit, and the sweep re-enqueues any
 * ticket left `new`, so a lost enqueue can never lose a request.
 */
export async function createTicket(
  db: Database,
  input: CreateTicketInput,
): Promise<CreateTicketResult> {
  return db.transaction(async (tx) => {
    const [customer] = await tx
      .select({ id: customers.id })
      .from(customers)
      .where(eq(customers.id, input.customerId));
    if (!customer) return { kind: 'unknown_customer' };

    const [ticket] = await tx
      .insert(tickets)
      .values({ customerId: customer.id, subject: input.subject || null, body: input.body })
      .returning();
    if (!ticket) throw new Error('Ticket insert returned no row');

    await recordAudit(tx, {
      actorType: 'system',
      actor: 'api',
      entity: 'ticket',
      entityId: ticket.id,
      event: 'TICKET_CREATED',
    });
    return { kind: 'created', ticket };
  });
}
