import type { ActionRoute, ActionStatus, ActionType } from './api-types';

/** Human wording for enums, in one place so every screen says the same thing. */
export type Tone = 'neutral' | 'info' | 'success' | 'warning' | 'danger';

export const ACTION_TYPE_LABEL: Record<ActionType, string> = {
  REFUND: 'Refund',
  CANCEL: 'Cancel order',
  REPLACEMENT: 'Replacement',
  ESCALATE: 'Escalation',
};

export const ACTION_STATUS: Record<ActionStatus, { label: string; tone: Tone }> = {
  pending_review: { label: 'Waiting for review', tone: 'warning' },
  executed: { label: 'Executed', tone: 'success' },
  rejected: { label: 'Rejected', tone: 'neutral' },
  blocked: { label: 'Blocked', tone: 'danger' },
  failed: { label: 'Execution failed', tone: 'danger' },
};

export const ROUTE_LABEL: Record<ActionRoute, string> = {
  AUTO: 'Executed automatically',
  REVIEW: 'Escalated to a reviewer',
  BLOCKED: 'Refused by policy',
};

export const CHECK_LABEL: Record<string, string> = {
  ORDER_EXISTS: 'Order exists',
  OWNER_MATCH: 'Belongs to this customer',
  ORDER_PAID: 'Order was paid',
  NOT_CANCELLED: 'Not cancelled',
  NOT_ALREADY_REFUNDED: 'Not refunded before',
  AMOUNT_POSITIVE: 'Amount is positive',
  AMOUNT_WITHIN_PAID: 'Amount within payment',
  NOT_SHIPPED: 'Not shipped',
  ORDER_DELIVERED: 'Delivered',
  WITHIN_REFUND_WINDOW: 'Within refund window',
  FULL_REFUND: 'Full refund',
  UNDER_AUTO_LIMIT: 'Under auto-approve limit',
  AGENT_CONFIDENT: 'Agent confident',
  HUMAN_REQUIRED: 'Human decision required',
};
