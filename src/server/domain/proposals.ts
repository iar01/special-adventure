import { and, eq } from 'drizzle-orm';
import type { Transaction } from '@/server/db/client';
import { isUniqueViolation } from '@/server/db/errors';
import { actions, orders, tickets, type Action, type Order } from '@/server/db/schema';
import { initialStatusFor } from './action-state';
import { recordAudit } from './audit';
import type { DomainDeps } from './deps';
import { PaymentGatewayError } from './errors';
import { applyAction } from './executor';
import { parseOrderRef, toOrderSnapshot } from './order-snapshot';
import { evaluatePolicy } from './policy';
import type { ActionRoute, Confidence, PolicyDecision, Proposal } from './types';

export interface ProposeInput {
  ticketId: string;
  runId: string | null;
  /** Ticket owner, resolved by the server. */
  requesterId: string;
  proposal: Proposal;
  rationale: string;
  reasonCategory?: string | null;
}

export type ProposeResult =
  { kind: 'created'; action: Action } | { kind: 'duplicate'; existingActionId: string | null };

const TICKET_STATUS_BY_ROUTE: Record<ActionRoute, 'auto_resolved' | 'awaiting_review' | 'closed'> =
  {
    AUTO: 'auto_resolved',
    REVIEW: 'awaiting_review',
    BLOCKED: 'closed',
  };

/**
 * Turns an agent proposal into an action, in ONE transaction:
 *   lock order → reject duplicates → evaluate policy → insert action → (AUTO) execute.
 * The agent never executes anything itself; this is the boundary.
 */
export async function proposeAction(deps: DomainDeps, input: ProposeInput): Promise<ProposeResult> {
  try {
    return await deps.db.transaction((tx) => proposeInTransaction(tx, deps, input));
  } catch (error) {
    if (error instanceof PaymentGatewayError) return recordFailedAutoAction(deps, input, error);
    // Backstop for races the row lock cannot cover (e.g. two proposals on one ticket).
    if (isUniqueViolation(error)) return { kind: 'duplicate', existingActionId: null };
    throw error;
  }
}

async function proposeInTransaction(
  tx: Transaction,
  deps: DomainDeps,
  input: ProposeInput,
): Promise<ProposeResult> {
  const { proposal } = input;
  const now = deps.now();
  const orderId = proposal.type === 'ESCALATE' ? null : parseOrderRef(proposal.requestedOrderRef);

  // Serialize every proposal and approval touching this order.
  let order: Order | null = null;
  if (orderId !== null) {
    const [locked] = await tx.select().from(orders).where(eq(orders.id, orderId)).for('update');
    order = locked ?? null;
  }

  const existing = await findActiveAction(tx, input.ticketId, order?.id ?? null);
  if (existing) return { kind: 'duplicate', existingActionId: existing.id };

  const decision = evaluatePolicy({
    proposal,
    order,
    requesterId: input.requesterId,
    now,
    config: deps.policy,
  });
  // Never link or snapshot another customer's order onto this ticket.
  const ownOrder = order && order.customerId === input.requesterId ? order : null;

  const [action] = await tx
    .insert(actions)
    .values(buildActionRow(input, decision, ownOrder, now))
    .returning();
  if (!action) throw new Error('Action insert returned no row');

  if (decision.route === 'AUTO') await applyAction(tx, action, deps.gateway, now);

  await tx
    .update(tickets)
    .set({ status: TICKET_STATUS_BY_ROUTE[decision.route], updatedAt: now })
    .where(eq(tickets.id, input.ticketId));
  await recordAudit(tx, {
    actorType: 'agent',
    actor: input.runId ?? 'system',
    entity: 'action',
    entityId: action.id,
    event: decision.route === 'AUTO' ? 'ACTION_AUTO_EXECUTED' : 'ACTION_PROPOSED',
    data: {
      type: proposal.type,
      route: decision.route,
      requestedOrderRef: proposal.requestedOrderRef,
      failedChecks: decision.checks.filter((c) => !c.passed).map((c) => c.code),
    },
  });
  return { kind: 'created', action };
}

async function findActiveAction(
  tx: Transaction,
  ticketId: string,
  orderId: number | null,
): Promise<Action | undefined> {
  const [byTicket] = await tx
    .select()
    .from(actions)
    .where(and(eq(actions.ticketId, ticketId), eq(actions.status, 'pending_review')))
    .limit(1);
  if (byTicket || orderId === null) return byTicket;
  const [byOrder] = await tx
    .select()
    .from(actions)
    .where(and(eq(actions.orderId, orderId), eq(actions.status, 'pending_review')))
    .limit(1);
  return byOrder;
}

function buildActionRow(
  input: ProposeInput,
  decision: PolicyDecision,
  order: Order | null,
  now: Date,
): typeof actions.$inferInsert {
  const status = initialStatusFor(decision.route);
  return {
    ticketId: input.ticketId,
    runId: input.runId,
    requestedOrderRef: input.proposal.requestedOrderRef,
    orderId: order?.id ?? null,
    type: input.proposal.type,
    requestedAmountCents: input.proposal.requestedAmountCents,
    amountCents: decision.route === 'BLOCKED' ? null : decision.amountCents,
    route: decision.route,
    status,
    policyVersion: decision.policyVersion,
    policyChecks: decision.checks,
    agentRationale: input.rationale,
    reasonCategory: input.reasonCategory ?? null,
    confidence: input.proposal.confidence satisfies Confidence,
    orderSnapshot: order ? toOrderSnapshot(order) : null,
    decidedBy: status === 'pending_review' ? null : 'policy',
    decidedAt: status === 'pending_review' ? null : now,
    executedAt: status === 'executed' ? now : null,
  };
}

/** The AUTO path's payment call failed: the execution rolled back; record a failed action instead. */
async function recordFailedAutoAction(
  deps: DomainDeps,
  input: ProposeInput,
  error: PaymentGatewayError,
): Promise<ProposeResult> {
  const now = deps.now();
  return deps.db.transaction(async (tx) => {
    const orderId = parseOrderRef(input.proposal.requestedOrderRef);
    const [order] =
      orderId === null ? [] : await tx.select().from(orders).where(eq(orders.id, orderId));
    const decision = evaluatePolicy({
      proposal: input.proposal,
      order: order ?? null,
      requesterId: input.requesterId,
      now,
      config: deps.policy,
    });
    const row = buildActionRow(input, decision, order ?? null, now);
    const [action] = await tx
      .insert(actions)
      .values({ ...row, route: 'AUTO', status: 'failed', executedAt: null })
      .returning();
    if (!action) throw new Error('Action insert returned no row');
    await tx
      .update(tickets)
      .set({ status: 'awaiting_review', updatedAt: now })
      .where(eq(tickets.id, input.ticketId));
    await recordAudit(tx, {
      actorType: 'system',
      actor: 'payment-gateway',
      entity: 'action',
      entityId: action.id,
      event: 'ACTION_EXECUTION_FAILED',
      data: { reason: error.message },
    });
    return { kind: 'created', action };
  });
}
