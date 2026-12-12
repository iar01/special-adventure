import { sql } from 'drizzle-orm';
import type {
  ActionRoute,
  ActionStatus,
  ActionType,
  PolicyCheckDto,
  QueueItemDto,
  QueueResponse,
  TicketStatus,
} from '@/lib/api-types';
import { QUEUE_VIEWS, type QueueView } from '@/lib/schemas';
import type { Database } from '@/server/db/client';
import { primaryReason } from './dto';

const QUEUE_LIMIT = 200;

type Bucket = Exclude<QueueView, 'all'>;

interface QueueRow extends Record<string, unknown> {
  ticket_id: string;
  body: string;
  ticket_status: TicketStatus;
  created_at: Date;
  customer_name: string;
  bucket: Bucket;
  action_id: string | null;
  type: ActionType | null;
  route: ActionRoute | null;
  status: ActionStatus | null;
  amount_cents: number | null;
  order_id: number | null;
  requested_order_ref: string | null;
  decided_by: string | null;
  decided_at: Date | null;
  version: number | null;
  policy_checks: PolicyCheckDto[] | null;
  agent_rationale: string | null;
}

/*
 * Read model for the reviewer queue. Each ticket is classified by its LATEST action.
 * Parameterized SQL (Drizzle `sql` template) — DISTINCT ON keeps it to one round trip.
 */
const classified = sql`
  WITH latest AS (
    SELECT DISTINCT ON (a.ticket_id) a.*
      FROM actions a
     ORDER BY a.ticket_id, a.created_at DESC
  )
  SELECT t.id AS ticket_id, t.body, t.status AS ticket_status, t.created_at, c.name AS customer_name,
         l.id AS action_id, l.type, l.route, l.status, l.amount_cents, l.order_id, l.requested_order_ref,
         l.decided_by, l.decided_at, l.version, l.policy_checks, l.agent_rationale,
         CASE
           WHEN l.status = 'pending_review' THEN 'review'
           WHEN l.status = 'executed' AND l.route = 'AUTO' THEN 'auto'
           WHEN l.status = 'executed' THEN 'approved'
           WHEN l.status = 'blocked' THEN 'blocked'
           WHEN l.status IN ('rejected', 'failed') THEN 'closed'
           ELSE 'in_progress'
         END AS bucket
    FROM tickets t
    JOIN customers c ON c.id = t.customer_id
    LEFT JOIN latest l ON l.ticket_id = t.id`;

export async function listQueue(db: Database, view: QueueView): Promise<QueueResponse> {
  const filter = view === 'all' ? sql`TRUE` : sql`q.bucket = ${view}`;
  // Work waiting for a human is shown oldest first; everything else newest first.
  const order = view === 'review' ? sql`q.created_at ASC` : sql`q.created_at DESC`;

  const [rows, counts] = await Promise.all([
    db.execute<QueueRow>(
      sql`SELECT * FROM (${classified}) q WHERE ${filter} ORDER BY ${order} LIMIT ${QUEUE_LIMIT}`,
    ),
    db.execute<{ bucket: Bucket; n: string }>(
      sql`SELECT q.bucket, count(*) AS n FROM (${classified}) q GROUP BY q.bucket`,
    ),
  ]);

  const countByView = Object.fromEntries(QUEUE_VIEWS.map((v) => [v, 0])) as Record<
    QueueView,
    number
  >;
  for (const row of counts.rows) {
    countByView[row.bucket] = Number(row.n);
    countByView.all += Number(row.n);
  }

  return { items: rows.rows.map(toQueueItem), counts: countByView };
}

function toQueueItem(row: QueueRow): QueueItemDto {
  return {
    ticketId: row.ticket_id,
    body: row.body,
    ticketStatus: row.ticket_status,
    createdAt: new Date(row.created_at).toISOString(),
    customerName: row.customer_name,
    bucket: row.bucket,
    action:
      row.action_id && row.type && row.route && row.status && row.version !== null
        ? {
            id: row.action_id,
            type: row.type,
            route: row.route,
            status: row.status,
            amountCents: row.amount_cents,
            orderId: row.order_id,
            requestedOrderRef: row.requested_order_ref,
            decidedBy: row.decided_by,
            decidedAt: row.decided_at ? new Date(row.decided_at).toISOString() : null,
            version: row.version,
          }
        : null,
    // For an escalation the reason IS the escalation's rationale; otherwise the first failed check.
    reason: row.type === 'ESCALATE' ? row.agent_rationale : primaryReason(row.policy_checks ?? []),
  };
}
