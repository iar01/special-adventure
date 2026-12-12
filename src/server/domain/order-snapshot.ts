import type { Order } from '@/server/db/schema';

/** The order as the agent saw it — stored on the action so reviewers can see what changed since. */
export interface OrderSnapshot {
  id: number;
  status: Order['status'];
  paidCents: number;
  refundedCents: number;
  shippedAt: string | null;
  deliveredAt: string | null;
  version: number;
}

export function toOrderSnapshot(order: Order): OrderSnapshot {
  return {
    id: order.id,
    status: order.status,
    paidCents: order.paidCents,
    refundedCents: order.refundedCents,
    shippedAt: order.shippedAt?.toISOString() ?? null,
    deliveredAt: order.deliveredAt?.toISOString() ?? null,
    version: order.version,
  };
}

const ORDER_ID_PATTERN = /^\d{1,9}$/;

/** Resolves an agent-supplied reference ("1043", "#1043") to an order id, or null if malformed. */
export function parseOrderRef(ref: string | null): number | null {
  if (ref === null) return null;
  const normalized = ref.trim().replace(/^#/, '');
  return ORDER_ID_PATTERN.test(normalized) ? Number(normalized) : null;
}
