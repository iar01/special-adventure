import { eq } from 'drizzle-orm';
import type { Transaction } from '@/server/db/client';
import { actions, orders, tickets, type Action } from '@/server/db/schema';
import { transitionAction } from './action-state';
import { recordAudit } from './audit';
import type { DomainDeps } from './deps';
import { PaymentGatewayError } from './errors';
import { applyAction } from './executor';
import { evaluatePolicy, failedChecks } from './policy';
import type { Confidence } from './types';

export interface DecisionInput {
  actionId: string;
  reviewer: string;
  /** Version the reviewer saw. A mismatch means someone else changed the action first. */
  expectedVersion: number;
}

export type DecisionOutcome =
  | { outcome: 'executed'; action: Action }
  | { outcome: 'rejected'; action: Action }
  /** A HARD guardrail fails now (state changed since the proposal). Nothing executed. */
  | { outcome: 'blocked'; action: Action }
  /** The payment provider failed. Nothing executed; the action is marked failed. */
  | { outcome: 'failed'; action: Action }
  /** Already decided, or the reviewer's view was stale. Carries the current state. */
  | { outcome: 'conflict'; action: Action }
  | { outcome: 'not_found' };

type Locked =
  | { kind: 'ready'; action: Action }
  | Exclude<DecisionOutcome, { outcome: 'executed' | 'rejected' | 'blocked' | 'failed' }>;

/**
 * Locks the action row and verifies it is still awaiting review at the version the reviewer saw.
 * Invariant: with two concurrent approvals, the second waits here, then sees the first's result.
 */
async function lockPendingAction(tx: Transaction, input: DecisionInput): Promise<Locked> {
  const [action] = await tx
    .select()
    .from(actions)
    .where(eq(actions.id, input.actionId))
    .for('update');
  if (!action) return { outcome: 'not_found' };
  if (action.status !== 'pending_review' || action.version !== input.expectedVersion) {
    return { outcome: 'conflict', action };
  }
  return { kind: 'ready', action };
}

export async function approveAction(
  deps: DomainDeps,
  input: DecisionInput,
): Promise<DecisionOutcome> {
  let result: DecisionOutcome;
  try {
    result = await deps.db.transaction((tx) => approveInTransaction(tx, deps, input));
  } catch (error) {
    if (!(error instanceof PaymentGatewayError)) throw error;
    result = await markExecutionFailed(deps, input, error);
  }
  return auditIfConflict(deps, input, 'approve', result);
}

/**
 * A refused decision is part of the story too: the audit log shows the second reviewer's attempt,
 * what they saw (version) and what had already happened — so a double-click race is reconstructable.
 */
async function auditIfConflict(
  deps: DomainDeps,
  input: DecisionInput,
  attempted: 'approve' | 'reject',
  result: DecisionOutcome,
): Promise<DecisionOutcome> {
  if (result.outcome !== 'conflict') return result;
  await recordAudit(deps.db, {
    actorType: 'reviewer',
    actor: input.reviewer,
    entity: 'action',
    entityId: result.action.id,
    event: 'DECISION_CONFLICT',
    data: {
      attempted,
      expectedVersion: input.expectedVersion,
      currentVersion: result.action.version,
      currentStatus: result.action.status,
      alreadyDecidedBy: result.action.decidedBy,
    },
  });
  return result;
}

async function approveInTransaction(
  tx: Transaction,
  deps: DomainDeps,
  input: DecisionInput,
): Promise<DecisionOutcome> {
  const locked = await lockPendingAction(tx, input);
  if (!('kind' in locked)) return locked;
  const { action } = locked;
  const now = deps.now();

  if (action.type !== 'ESCALATE') {
    // Re-validate NOW, under the order's row lock: the order may have shipped or been refunded
    // since the agent proposed this. A human approval never overrides a HARD guardrail.
    const [order] =
      action.orderId === null
        ? []
        : await tx.select().from(orders).where(eq(orders.id, action.orderId)).for('update');
    const [ticket] = await tx.select().from(tickets).where(eq(tickets.id, action.ticketId));
    if (!ticket) throw new Error(`Ticket ${action.ticketId} missing for action ${action.id}`);

    const decision = evaluatePolicy({
      proposal: {
        type: action.type,
        requestedOrderRef: action.requestedOrderRef,
        requestedAmountCents: action.amountCents,
        confidence: (action.confidence ?? 'low') as Confidence,
      },
      order: order ?? null,
      requesterId: ticket.customerId,
      now,
      config: deps.policy,
    });

    if (failedChecks(decision.checks, 'HARD').length > 0) {
      const blocked = await transitionAction(tx, {
        actionId: action.id,
        from: 'pending_review',
        to: 'blocked',
        fields: {
          policyChecks: decision.checks,
          policyVersion: decision.policyVersion,
          decidedBy: input.reviewer,
          decidedAt: now,
        },
      });
      await setTicketStatus(tx, action.ticketId, 'closed', now);
      await recordAudit(tx, {
        actorType: 'reviewer',
        actor: input.reviewer,
        entity: 'action',
        entityId: action.id,
        event: 'APPROVAL_BLOCKED_BY_GUARDRAIL',
        data: { failedChecks: failedChecks(decision.checks, 'HARD').map((c) => c.code) },
      });
      return { outcome: 'blocked', action: blocked ?? action };
    }
  }

  await applyAction(tx, action, deps.gateway, now);
  const executed = await transitionAction(tx, {
    actionId: action.id,
    from: 'pending_review',
    to: 'executed',
    expectedVersion: input.expectedVersion,
    fields: { decidedBy: input.reviewer, decidedAt: now, executedAt: now },
  });
  // Unreachable while the row lock is held; kept so a logic error can never report false success.
  if (!executed) throw new Error(`Action ${action.id} changed while locked`);

  await setTicketStatus(tx, action.ticketId, 'resolved', now);
  await recordAudit(tx, {
    actorType: 'reviewer',
    actor: input.reviewer,
    entity: 'action',
    entityId: action.id,
    event: 'ACTION_APPROVED_AND_EXECUTED',
    data: { type: action.type, orderId: action.orderId, amountCents: action.amountCents },
  });
  return { outcome: 'executed', action: executed };
}

export async function rejectAction(
  deps: DomainDeps,
  input: DecisionInput & { note: string },
): Promise<DecisionOutcome> {
  const result = await rejectInTransaction(deps, input);
  return auditIfConflict(deps, input, 'reject', result);
}

async function rejectInTransaction(
  deps: DomainDeps,
  input: DecisionInput & { note: string },
): Promise<DecisionOutcome> {
  return deps.db.transaction(async (tx) => {
    const locked = await lockPendingAction(tx, input);
    if (!('kind' in locked)) return locked;
    const now = deps.now();
    const rejected = await transitionAction(tx, {
      actionId: locked.action.id,
      from: 'pending_review',
      to: 'rejected',
      expectedVersion: input.expectedVersion,
      fields: { decidedBy: input.reviewer, decisionNote: input.note, decidedAt: now },
    });
    if (!rejected) throw new Error(`Action ${locked.action.id} changed while locked`);
    await setTicketStatus(tx, rejected.ticketId, 'closed', now);
    await recordAudit(tx, {
      actorType: 'reviewer',
      actor: input.reviewer,
      entity: 'action',
      entityId: rejected.id,
      event: 'ACTION_REJECTED',
      data: { note: input.note },
    });
    return { outcome: 'rejected', action: rejected };
  });
}

/** Execution rolled back because the payment provider failed; record that in a fresh transaction. */
async function markExecutionFailed(
  deps: DomainDeps,
  input: DecisionInput,
  error: PaymentGatewayError,
): Promise<DecisionOutcome> {
  return deps.db.transaction(async (tx) => {
    const now = deps.now();
    const failed = await transitionAction(tx, {
      actionId: input.actionId,
      from: 'pending_review',
      to: 'failed',
      expectedVersion: input.expectedVersion,
      fields: { decidedBy: input.reviewer, decidedAt: now },
    });
    const [current] = await tx.select().from(actions).where(eq(actions.id, input.actionId));
    if (!current) return { outcome: 'not_found' };
    if (!failed) return { outcome: 'conflict', action: current };
    await setTicketStatus(tx, failed.ticketId, 'awaiting_review', now);
    await recordAudit(tx, {
      actorType: 'reviewer',
      actor: input.reviewer,
      entity: 'action',
      entityId: failed.id,
      event: 'ACTION_EXECUTION_FAILED',
      data: { reason: error.message },
    });
    return { outcome: 'failed', action: failed };
  });
}

async function setTicketStatus(
  tx: Transaction,
  ticketId: string,
  status: 'resolved' | 'closed' | 'awaiting_review',
  now: Date,
): Promise<void> {
  await tx.update(tickets).set({ status, updatedAt: now }).where(eq(tickets.id, ticketId));
}
