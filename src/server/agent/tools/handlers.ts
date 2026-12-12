import { desc, eq, inArray } from 'drizzle-orm';
import { formatCents } from '@/lib/money';
import { orderItems, orders, tickets, type Action, type Order } from '@/server/db/schema';
import { recordAudit } from '@/server/domain/audit';
import type { DomainDeps } from '@/server/domain/deps';
import { parseOrderRef } from '@/server/domain/order-snapshot';
import { proposeAction } from '@/server/domain/proposals';
import type { ActionType, PolicyCheck } from '@/server/domain/types';
import type { ToolArgs, ToolName } from './definitions';

/** Mutable per-run state the server tracks — the model cannot change it except through tools. */
export interface RunState {
  /** Set once a business tool produced (or found) an action. Enforces one action per ticket. */
  decisionActionId: string | null;
  finished: boolean;
  customerReply: string | null;
  summary: string | null;
}

/** Everything a handler may touch. `customerId` comes from the ticket, never from the model. */
export interface ToolContext {
  domain: DomainDeps;
  ticketId: string;
  runId: string;
  customerId: string;
  state: RunState;
}

export interface ToolResult {
  result: Record<string, unknown>;
  isError: boolean;
}

const ok = (result: Record<string, unknown>): ToolResult => ({ result, isError: false });
const fail = (code: string, message: string): ToolResult => ({
  result: { error: code, message },
  isError: true,
});

const NOT_FOUND = () =>
  fail('ORDER_NOT_FOUND', "No order with that number exists on this customer's account.");

function orderFacts(order: Order, items: { name: string; quantity: number }[]) {
  return {
    order_id: String(order.id),
    status: order.status,
    placed_at: order.placedAt.toISOString(),
    shipped_at: order.shippedAt?.toISOString() ?? null,
    delivered_at: order.deliveredAt?.toISOString() ?? null,
    paid: formatCents(order.paidCents, order.currency),
    refunded: formatCents(order.refundedCents, order.currency),
    refundable_cents: order.paidCents - order.refundedCents,
    items: items.map((item) => `${item.quantity} × ${item.name}`),
  };
}

async function getOrder(ctx: ToolContext, args: ToolArgs<'get_order'>): Promise<ToolResult> {
  const orderId = parseOrderRef(args.order_id);
  if (orderId === null) return NOT_FOUND();
  const [order] = await ctx.domain.db.select().from(orders).where(eq(orders.id, orderId));
  if (!order) return NOT_FOUND();
  if (order.customerId !== ctx.customerId) {
    // Same answer as "does not exist" — the agent learns nothing about other customers. Audited.
    await recordAudit(ctx.domain.db, {
      actorType: 'agent',
      actor: ctx.runId,
      entity: 'ticket',
      entityId: ctx.ticketId,
      event: 'OWNERSHIP_MISMATCH',
      data: { requestedOrderRef: args.order_id },
    });
    return NOT_FOUND();
  }
  const items = await ctx.domain.db
    .select()
    .from(orderItems)
    .where(eq(orderItems.orderId, order.id));
  return ok(orderFacts(order, items));
}

async function listMyOrders(ctx: ToolContext): Promise<ToolResult> {
  const rows = await ctx.domain.db
    .select()
    .from(orders)
    .where(eq(orders.customerId, ctx.customerId))
    .orderBy(desc(orders.placedAt))
    .limit(10);
  const items = rows.length
    ? await ctx.domain.db
        .select()
        .from(orderItems)
        .where(
          inArray(
            orderItems.orderId,
            rows.map((o) => o.id),
          ),
        )
    : [];
  return ok({
    orders: rows.map((o) =>
      orderFacts(
        o,
        items.filter((i) => i.orderId === o.id),
      ),
    ),
  });
}

function getPolicy(ctx: ToolContext): ToolResult {
  return ok({
    refunds: `Delivered orders can be refunded within ${ctx.domain.policy.refundWindowDays} days of delivery. An order is refunded at most once, never for more than was paid.`,
    cancellations:
      'Orders can be cancelled only before they ship. Cancelling returns the full payment.',
    replacements: 'Damaged or wrong items can be replaced after a team member checks the request.',
    review: 'Some requests are checked by a team member before they take effect.',
  });
}

/** What the agent is told about a decided proposal. Ownership failures read as "not found". */
function describeAction(action: Action): Record<string, unknown> {
  const failed = ((action.policyChecks ?? []) as PolicyCheck[]).filter((c) => !c.passed);
  const notFound = failed.some((c) => c.code === 'ORDER_EXISTS' || c.code === 'OWNER_MATCH');
  switch (action.status) {
    case 'executed':
      return { outcome: 'completed', action_id: action.id, amount_cents: action.amountCents };
    case 'pending_review':
      return { outcome: 'waiting_for_human_review', action_id: action.id };
    case 'blocked':
      return {
        outcome: 'refused',
        reasons: notFound
          ? ["ORDER_NOT_FOUND: no order with that number on this customer's account"]
          : failed.filter((c) => c.severity === 'HARD').map((c) => c.detail),
      };
    default:
      return { outcome: 'failed_will_be_reviewed', action_id: action.id };
  }
}

async function propose(
  ctx: ToolContext,
  type: ActionType,
  fields: {
    orderRef: string | null;
    amountCents?: number;
    rationale: string;
    reason?: string;
    confidence: 'low' | 'medium' | 'high';
  },
): Promise<ToolResult> {
  // Rule: one business action per ticket — enforced here, not by the prompt.
  if (ctx.state.decisionActionId) {
    return fail(
      'ONE_ACTION_PER_TICKET',
      'An action was already requested for this ticket. Call finish.',
    );
  }
  const result = await proposeAction(ctx.domain, {
    ticketId: ctx.ticketId,
    runId: ctx.runId,
    requesterId: ctx.customerId,
    rationale: fields.rationale,
    reasonCategory: fields.reason ?? null,
    proposal: {
      type,
      requestedOrderRef: fields.orderRef,
      requestedAmountCents: fields.amountCents ?? null,
      confidence: fields.confidence,
    },
  });
  if (result.kind === 'duplicate') {
    ctx.state.decisionActionId = result.existingActionId ?? 'existing';
    return ok({
      outcome: 'already_waiting_for_review',
      message: 'A request for this order is already being reviewed.',
    });
  }
  ctx.state.decisionActionId = result.action.id;
  return ok(describeAction(result.action));
}

async function finish(ctx: ToolContext, args: ToolArgs<'finish'>): Promise<ToolResult> {
  if (!ctx.state.decisionActionId) {
    return fail('NO_DECISION', 'Request an action or escalate before calling finish.');
  }
  ctx.state.finished = true;
  ctx.state.customerReply = args.customer_reply;
  ctx.state.summary = args.internal_summary;
  await ctx.domain.db
    .update(tickets)
    .set({ customerReply: args.customer_reply, updatedAt: ctx.domain.now() })
    .where(eq(tickets.id, ctx.ticketId));
  return ok({ outcome: 'finished' });
}

type Handler<N extends ToolName> = (
  ctx: ToolContext,
  args: ToolArgs<N>,
) => Promise<ToolResult> | ToolResult;

export const TOOL_HANDLERS: { [N in ToolName]: Handler<N> } = {
  list_my_orders: (ctx) => listMyOrders(ctx),
  get_order: getOrder,
  get_policy: (ctx) => getPolicy(ctx),
  request_refund: (ctx, a) =>
    propose(ctx, 'REFUND', {
      orderRef: a.order_id,
      amountCents: a.amount_cents,
      rationale: a.rationale,
      reason: a.reason_category,
      confidence: a.confidence,
    }),
  request_cancellation: (ctx, a) =>
    propose(ctx, 'CANCEL', {
      orderRef: a.order_id,
      rationale: a.rationale,
      confidence: a.confidence,
    }),
  request_replacement: (ctx, a) =>
    propose(ctx, 'REPLACEMENT', {
      orderRef: a.order_id,
      rationale: a.rationale,
      confidence: a.confidence,
    }),
  escalate: (ctx, a) =>
    propose(ctx, 'ESCALATE', { orderRef: null, rationale: a.reason, confidence: 'low' }),
  finish,
};
