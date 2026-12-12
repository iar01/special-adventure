import type { Order } from '@/server/db/schema';

export type ActionType = 'REFUND' | 'CANCEL' | 'REPLACEMENT' | 'ESCALATE';
export type ActionRoute = 'AUTO' | 'REVIEW' | 'BLOCKED';
export type ActionStatus = 'pending_review' | 'executed' | 'rejected' | 'blocked' | 'failed';
export type Confidence = 'low' | 'medium' | 'high';

/** What the agent asked for. Every field is untrusted until the policy has evaluated it. */
export interface Proposal {
  type: ActionType;
  /** The order reference exactly as the agent gave it (may be hallucinated). */
  requestedOrderRef: string | null;
  requestedAmountCents: number | null;
  confidence: Confidence;
}

/** The subset of an order the policy reads. */
export type PolicyOrder = Pick<
  Order,
  | 'id'
  | 'customerId'
  | 'status'
  | 'paidCents'
  | 'refundedCents'
  | 'shippedAt'
  | 'deliveredAt'
  | 'currency'
>;

export interface PolicyConfig {
  autoRefundMaxCents: number;
  autoCancelMaxCents: number;
  refundWindowDays: number;
}

export type CheckSeverity = 'HARD' | 'SOFT';

export type CheckCode =
  | 'ORDER_EXISTS'
  | 'OWNER_MATCH'
  | 'ORDER_PAID'
  | 'NOT_CANCELLED'
  | 'NOT_ALREADY_REFUNDED'
  | 'AMOUNT_POSITIVE'
  | 'AMOUNT_WITHIN_PAID'
  | 'NOT_SHIPPED'
  | 'ORDER_DELIVERED'
  | 'WITHIN_REFUND_WINDOW'
  | 'FULL_REFUND'
  | 'UNDER_AUTO_LIMIT'
  | 'AGENT_CONFIDENT'
  | 'HUMAN_REQUIRED';

export interface PolicyCheck {
  code: CheckCode;
  severity: CheckSeverity;
  passed: boolean;
  /** Human-readable explanation shown to reviewers. */
  detail: string;
}

export interface PolicyDecision {
  route: ActionRoute;
  checks: PolicyCheck[];
  /** Server-validated amount. The agent's number is never used directly. */
  amountCents: number | null;
  policyVersion: string;
}
