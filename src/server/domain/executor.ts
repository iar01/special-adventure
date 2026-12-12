import { eq, sql } from 'drizzle-orm';
import type { Transaction } from '@/server/db/client';
import { cancellations, orders, refunds, replacements, type Action } from '@/server/db/schema';
import type { PaymentGateway } from './payments';

/*
 * The ONLY code that moves money or changes an order's state.
 * Called inside a transaction that already holds the order's row lock (FOR UPDATE) and has
 * re-evaluated the policy. Both the automatic path and human approval go through here.
 *
 * Database backstops if this code were ever wrong:
 *   one_live_refund_per_order · refunds.action_id UNIQUE · orders_refunded_within_paid
 *   cancellations.order_id UNIQUE · orders_cancelled_never_shipped
 */
export async function applyAction(
  tx: Transaction,
  action: Action,
  gateway: PaymentGateway,
  now: Date,
): Promise<void> {
  switch (action.type) {
    case 'REFUND':
      await refund(tx, action, gateway);
      return;
    case 'CANCEL':
      await cancel(tx, action, gateway, now);
      return;
    case 'REPLACEMENT':
      await tx
        .insert(replacements)
        .values({ orderId: requireOrderId(action), actionId: action.id });
      return;
    case 'ESCALATE':
      // Closing an escalation has no side effects on orders or money.
      return;
  }
}

function requireOrderId(action: Action): number {
  if (action.orderId === null) throw new Error(`Action ${action.id} has no order to act on`);
  return action.orderId;
}

async function issueRefund(
  tx: Transaction,
  action: Action,
  orderId: number,
  amountCents: number,
  gateway: PaymentGateway,
): Promise<void> {
  const receipt = await gateway.refund({ idempotencyKey: action.id, orderId, amountCents });
  await tx.insert(refunds).values({
    orderId,
    actionId: action.id,
    amountCents,
    status: 'succeeded',
    providerRef: receipt.reference,
  });
  // Same transaction as the refund row: refunded_cents always equals the sum of live refunds.
  await tx
    .update(orders)
    .set({
      refundedCents: sql`${orders.refundedCents} + ${amountCents}`,
      version: sql`${orders.version} + 1`,
    })
    .where(eq(orders.id, orderId));
}

async function refund(tx: Transaction, action: Action, gateway: PaymentGateway): Promise<void> {
  if (action.amountCents === null) throw new Error(`Refund action ${action.id} has no amount`);
  await issueRefund(tx, action, requireOrderId(action), action.amountCents, gateway);
}

async function cancel(
  tx: Transaction,
  action: Action,
  gateway: PaymentGateway,
  now: Date,
): Promise<void> {
  const orderId = requireOrderId(action);
  await tx.insert(cancellations).values({ orderId, actionId: action.id });
  await tx
    .update(orders)
    .set({ status: 'cancelled', cancelledAt: now, version: sql`${orders.version} + 1` })
    .where(eq(orders.id, orderId));
  // Cancelling a paid order releases the payment back to the customer.
  if (action.amountCents !== null)
    await issueRefund(tx, action, orderId, action.amountCents, gateway);
}
