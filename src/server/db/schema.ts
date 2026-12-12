import { sql } from 'drizzle-orm';
import {
  bigserial,
  boolean,
  check,
  index,
  integer,
  jsonb,
  pgEnum,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';

/*
 * Database schema — DESIGN.md §4.
 * Business invariants live HERE as constraints, so they hold even if application code is wrong.
 * Money is always integer cents.
 */

// ---------------------------------------------------------------- enums
export const orderStatus = pgEnum('order_status', [
  'pending',
  'processing',
  'shipped',
  'delivered',
  'cancelled',
]);
export const ticketStatus = pgEnum('ticket_status', [
  'new',
  'processing',
  'auto_resolved',
  'awaiting_review',
  'resolved',
  'closed',
]);
export const runStatus = pgEnum('run_status', [
  'running',
  'completed',
  'failed',
  'timeout',
  'step_limit',
]);
export const stepKind = pgEnum('step_kind', ['llm', 'tool_call', 'tool_result', 'system']);
export const actionType = pgEnum('action_type', ['REFUND', 'CANCEL', 'REPLACEMENT', 'ESCALATE']);
export const actionRoute = pgEnum('action_route', ['AUTO', 'REVIEW', 'BLOCKED']);
export const actionStatus = pgEnum('action_status', [
  'pending_review',
  'executed',
  'rejected',
  'blocked',
  'failed',
]);
export const refundStatus = pgEnum('refund_status', ['pending', 'succeeded', 'failed']);
export const actorType = pgEnum('actor_type', ['agent', 'reviewer', 'system']);

const timestamptz = (name: string) => timestamp(name, { withTimezone: true });
const createdAt = () => timestamptz('created_at').notNull().defaultNow();

// ---------------------------------------------------------------- commerce
export const customers = pgTable('customers', {
  id: uuid('id').primaryKey().defaultRandom(),
  name: text('name').notNull(),
  email: text('email').notNull().unique(),
  createdAt: createdAt(),
});

export const orders = pgTable(
  'orders',
  {
    id: integer('id').primaryKey(),
    customerId: uuid('customer_id')
      .notNull()
      .references(() => customers.id),
    status: orderStatus('status').notNull(),
    currency: text('currency').notNull().default('USD'),
    totalCents: integer('total_cents').notNull(),
    paidCents: integer('paid_cents').notNull(),
    refundedCents: integer('refunded_cents').notNull().default(0),
    placedAt: timestamptz('placed_at').notNull(),
    shippedAt: timestamptz('shipped_at'),
    deliveredAt: timestamptz('delivered_at'),
    cancelledAt: timestamptz('cancelled_at'),
    version: integer('version').notNull().default(0),
  },
  (t) => [
    index('orders_customer_idx').on(t.customerId),
    check('orders_total_non_negative', sql`total_cents >= 0`),
    check('orders_paid_non_negative', sql`paid_cents >= 0`),
    // Invariant: never refund more than was paid.
    check('orders_refunded_within_paid', sql`refunded_cents >= 0 AND refunded_cents <= paid_cents`),
    // Invariant: an order that has shipped can never be cancelled.
    check('orders_cancelled_never_shipped', sql`status <> 'cancelled' OR shipped_at IS NULL`),
  ],
);

export const orderItems = pgTable(
  'order_items',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    orderId: integer('order_id')
      .notNull()
      .references(() => orders.id),
    sku: text('sku').notNull(),
    name: text('name').notNull(),
    quantity: integer('quantity').notNull(),
    unitCents: integer('unit_cents').notNull(),
  },
  (t) => [
    index('order_items_order_idx').on(t.orderId),
    check('order_items_quantity_positive', sql`quantity > 0`),
    check('order_items_unit_non_negative', sql`unit_cents >= 0`),
  ],
);

// ---------------------------------------------------------------- support workflow
export const tickets = pgTable(
  'tickets',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    customerId: uuid('customer_id')
      .notNull()
      .references(() => customers.id),
    subject: text('subject'),
    body: text('body').notNull(),
    status: ticketStatus('status').notNull().default('new'),
    customerReply: text('customer_reply'),
    createdAt: createdAt(),
    updatedAt: timestamptz('updated_at').notNull().defaultNow(),
  },
  (t) => [
    index('tickets_status_created_idx').on(t.status, t.createdAt),
    check('tickets_body_length', sql`char_length(body) BETWEEN 1 AND 5000`),
  ],
);

export const agentRuns = pgTable(
  'agent_runs',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    ticketId: uuid('ticket_id')
      .notNull()
      .references(() => tickets.id),
    jobId: text('job_id'),
    attempt: integer('attempt').notNull().default(1),
    status: runStatus('status').notNull().default('running'),
    leaseExpiresAt: timestamptz('lease_expires_at').notNull(),
    model: text('model'),
    promptVersion: text('prompt_version'),
    startedAt: timestamptz('started_at').notNull().defaultNow(),
    finishedAt: timestamptz('finished_at'),
    error: text('error'),
    inputTokens: integer('input_tokens').notNull().default(0),
    outputTokens: integer('output_tokens').notNull().default(0),
    summary: text('summary'),
  },
  (t) => [
    index('agent_runs_ticket_idx').on(t.ticketId),
    // Invariant: at most one live agent run per ticket (at-least-once job delivery is harmless).
    uniqueIndex('one_running_run_per_ticket')
      .on(t.ticketId)
      .where(sql`status = 'running'`),
  ],
);

export const agentSteps = pgTable(
  'agent_steps',
  {
    id: bigserial('id', { mode: 'number' }).primaryKey(),
    runId: uuid('run_id')
      .notNull()
      .references(() => agentRuns.id),
    seq: integer('seq').notNull(),
    kind: stepKind('kind').notNull(),
    toolName: text('tool_name'),
    payload: jsonb('payload').notNull(),
    isError: boolean('is_error').notNull().default(false),
    latencyMs: integer('latency_ms'),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex('agent_steps_run_seq_unique').on(t.runId, t.seq)],
);

export const actions = pgTable(
  'actions',
  {
    // The action id doubles as the idempotency key for execution and payment calls.
    id: uuid('id').primaryKey().defaultRandom(),
    ticketId: uuid('ticket_id')
      .notNull()
      .references(() => tickets.id),
    runId: uuid('run_id').references(() => agentRuns.id),
    // What the LLM referred to (may be hallucinated) vs. the order that actually exists.
    requestedOrderRef: text('requested_order_ref'),
    orderId: integer('order_id').references(() => orders.id),
    type: actionType('type').notNull(),
    requestedAmountCents: integer('requested_amount_cents'),
    amountCents: integer('amount_cents'),
    route: actionRoute('route').notNull(),
    status: actionStatus('status').notNull(),
    policyVersion: text('policy_version').notNull(),
    policyChecks: jsonb('policy_checks')
      .notNull()
      .default(sql`'[]'::jsonb`),
    agentRationale: text('agent_rationale'),
    reasonCategory: text('reason_category'),
    confidence: text('confidence'),
    orderSnapshot: jsonb('order_snapshot'),
    decidedBy: text('decided_by'),
    decisionNote: text('decision_note'),
    decidedAt: timestamptz('decided_at'),
    executedAt: timestamptz('executed_at'),
    version: integer('version').notNull().default(0),
    createdAt: createdAt(),
    updatedAt: timestamptz('updated_at').notNull().defaultNow(),
  },
  (t) => [
    index('actions_status_created_idx').on(t.status, t.createdAt),
    index('actions_ticket_idx').on(t.ticketId),
    // Invariant: one active (awaiting human) mutation per order, regardless of type.
    uniqueIndex('one_active_mutation_per_order')
      .on(t.orderId)
      .where(sql`status = 'pending_review' AND order_id IS NOT NULL`),
    // Invariant: one active action per ticket.
    uniqueIndex('one_active_action_per_ticket')
      .on(t.ticketId)
      .where(sql`status = 'pending_review'`),
    check('actions_amount_positive', sql`amount_cents IS NULL OR amount_cents > 0`),
    // Invariant: a BLOCKED proposal can never be executed or approved.
    check('actions_blocked_route_is_terminal', sql`route <> 'BLOCKED' OR status = 'blocked'`),
    // Invariant: AUTO actions are decided in the same transaction — never left pending.
    check('actions_auto_route_decided', sql`route <> 'AUTO' OR status IN ('executed', 'failed')`),
    // Invariant: an executed order mutation always references a real order.
    check(
      'actions_executed_mutation_has_order',
      sql`status <> 'executed' OR type = 'ESCALATE' OR order_id IS NOT NULL`,
    ),
    check(
      'actions_executed_refund_has_amount',
      sql`type <> 'REFUND' OR status <> 'executed' OR amount_cents IS NOT NULL`,
    ),
  ],
);

export const refunds = pgTable(
  'refunds',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    orderId: integer('order_id')
      .notNull()
      .references(() => orders.id),
    actionId: uuid('action_id')
      .notNull()
      .unique()
      .references(() => actions.id),
    amountCents: integer('amount_cents').notNull(),
    status: refundStatus('status').notNull(),
    providerRef: text('provider_ref'),
    createdAt: createdAt(),
    updatedAt: timestamptz('updated_at').notNull().defaultNow(),
  },
  (t) => [
    check('refunds_amount_positive', sql`amount_cents > 0`),
    // Invariant: one live refund per order. Failed attempts don't lock the order forever.
    uniqueIndex('one_live_refund_per_order')
      .on(t.orderId)
      .where(sql`status IN ('pending', 'succeeded')`),
  ],
);

export const cancellations = pgTable('cancellations', {
  id: uuid('id').primaryKey().defaultRandom(),
  orderId: integer('order_id')
    .notNull()
    .unique()
    .references(() => orders.id),
  actionId: uuid('action_id')
    .notNull()
    .unique()
    .references(() => actions.id),
  createdAt: createdAt(),
});

export const replacements = pgTable('replacements', {
  id: uuid('id').primaryKey().defaultRandom(),
  orderId: integer('order_id')
    .notNull()
    .references(() => orders.id),
  actionId: uuid('action_id')
    .notNull()
    .unique()
    .references(() => actions.id),
  createdAt: createdAt(),
});

// Append-only: UPDATE / DELETE / TRUNCATE are rejected by a trigger (custom migration).
export const auditEvents = pgTable(
  'audit_events',
  {
    id: bigserial('id', { mode: 'number' }).primaryKey(),
    at: timestamptz('at').notNull().defaultNow(),
    actorType: actorType('actor_type').notNull(),
    actor: text('actor').notNull(),
    entity: text('entity').notNull(),
    entityId: text('entity_id').notNull(),
    event: text('event').notNull(),
    data: jsonb('data')
      .notNull()
      .default(sql`'{}'::jsonb`),
  },
  (t) => [index('audit_events_entity_idx').on(t.entity, t.entityId)],
);

// ---------------------------------------------------------------- inferred types
export type Customer = typeof customers.$inferSelect;
export type Order = typeof orders.$inferSelect;
export type OrderItem = typeof orderItems.$inferSelect;
export type Ticket = typeof tickets.$inferSelect;
export type AgentRun = typeof agentRuns.$inferSelect;
export type AgentStep = typeof agentSteps.$inferSelect;
export type Action = typeof actions.$inferSelect;
export type NewAction = typeof actions.$inferInsert;
export type Refund = typeof refunds.$inferSelect;
export type AuditEvent = typeof auditEvents.$inferSelect;
