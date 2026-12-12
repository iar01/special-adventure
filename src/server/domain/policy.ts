import { formatCents } from '@/lib/money';
import type {
  ActionRoute,
  CheckCode,
  CheckSeverity,
  PolicyCheck,
  PolicyConfig,
  PolicyDecision,
  PolicyOrder,
  Proposal,
} from './types';

/*
 * Policy engine — the autonomy boundary (DESIGN.md §2).
 * Pure: same input, same output; no I/O, no clock, no env. Evaluated on proposal AND again,
 * under row lock, at approval time.
 *
 *   any HARD check fails → BLOCKED (nobody can approve)
 *   any SOFT check fails → REVIEW  (a human must approve)
 *   otherwise            → AUTO    (executed immediately)
 */
export const POLICY_VERSION = '2026-12-12.1';

const DAY_MS = 24 * 60 * 60 * 1000;

export interface PolicyInput {
  proposal: Proposal;
  /** The order the reference resolved to, or null if it does not exist. */
  order: PolicyOrder | null;
  /** Customer the ticket belongs to — bound by the server, never supplied by the agent. */
  requesterId: string;
  now: Date;
  config: PolicyConfig;
}

function check(
  code: CheckCode,
  severity: CheckSeverity,
  passed: boolean,
  detail: string,
): PolicyCheck {
  return { code, severity, passed, detail };
}

function routeFor(checks: PolicyCheck[]): ActionRoute {
  if (checks.some((c) => !c.passed && c.severity === 'HARD')) return 'BLOCKED';
  if (checks.some((c) => !c.passed && c.severity === 'SOFT')) return 'REVIEW';
  return 'AUTO';
}

function decision(checks: PolicyCheck[], amountCents: number | null): PolicyDecision {
  return { route: routeFor(checks), checks, amountCents, policyVersion: POLICY_VERSION };
}

function confidenceCheck(proposal: Proposal): PolicyCheck {
  return check(
    'AGENT_CONFIDENT',
    'SOFT',
    proposal.confidence === 'high',
    `Agent confidence: ${proposal.confidence}`,
  );
}

function remainingCents(order: PolicyOrder): number {
  return order.paidCents - order.refundedCents;
}

function evaluateRefund(input: PolicyInput, order: PolicyOrder): PolicyDecision {
  const { proposal, config, now } = input;
  const remaining = remainingCents(order);
  // The agent may request an amount; when it does not, the remaining paid amount is used.
  const amount = proposal.requestedAmountCents ?? remaining;
  const money = (cents: number) => formatCents(cents, order.currency);
  const deliveredDaysAgo = order.deliveredAt
    ? Math.floor((now.getTime() - order.deliveredAt.getTime()) / DAY_MS)
    : null;

  const checks = [
    check('ORDER_PAID', 'HARD', order.paidCents > 0, `Paid ${money(order.paidCents)}`),
    check('NOT_CANCELLED', 'HARD', order.status !== 'cancelled', `Order status: ${order.status}`),
    // Invariant: an order is refunded at most once (DESIGN §4 scope decision).
    check(
      'NOT_ALREADY_REFUNDED',
      'HARD',
      order.refundedCents === 0,
      order.refundedCents === 0
        ? 'No previous refund'
        : `Already refunded ${money(order.refundedCents)}`,
    ),
    check(
      'AMOUNT_POSITIVE',
      'HARD',
      Number.isInteger(amount) && amount > 0,
      `Amount ${money(amount)}`,
    ),
    // Invariant: never refund more than was paid.
    check(
      'AMOUNT_WITHIN_PAID',
      'HARD',
      amount <= remaining,
      `Requested ${money(amount)}, refundable ${money(remaining)}`,
    ),
    check('ORDER_DELIVERED', 'SOFT', order.status === 'delivered', `Order status: ${order.status}`),
    check(
      'WITHIN_REFUND_WINDOW',
      'SOFT',
      deliveredDaysAgo !== null && deliveredDaysAgo <= config.refundWindowDays,
      deliveredDaysAgo === null
        ? 'Not delivered yet'
        : `Delivered ${deliveredDaysAgo} days ago (window ${config.refundWindowDays} days)`,
    ),
    check(
      'FULL_REFUND',
      'SOFT',
      amount === remaining,
      amount === remaining ? 'Full refund' : 'Partial refund',
    ),
    check(
      'UNDER_AUTO_LIMIT',
      'SOFT',
      amount <= config.autoRefundMaxCents,
      `${money(amount)} vs auto-approve limit ${money(config.autoRefundMaxCents)}`,
    ),
    confidenceCheck(proposal),
  ];
  return decision(checks, amount > 0 ? amount : null);
}

function evaluateCancel(input: PolicyInput, order: PolicyOrder): PolicyDecision {
  const { proposal, config } = input;
  const money = (cents: number) => formatCents(cents, order.currency);
  const notShipped =
    order.shippedAt === null && (order.status === 'pending' || order.status === 'processing');

  const checks = [
    check('NOT_CANCELLED', 'HARD', order.status !== 'cancelled', `Order status: ${order.status}`),
    // Invariant: a shipped order can never be cancelled.
    check(
      'NOT_SHIPPED',
      'HARD',
      notShipped,
      notShipped ? 'Not shipped yet' : `Order status: ${order.status}`,
    ),
    // Cancelling releases the full payment; a prior refund would make that amount wrong.
    check(
      'NOT_ALREADY_REFUNDED',
      'HARD',
      order.refundedCents === 0,
      order.refundedCents === 0
        ? 'No previous refund'
        : `Already refunded ${money(order.refundedCents)}`,
    ),
    check(
      'UNDER_AUTO_LIMIT',
      'SOFT',
      order.paidCents <= config.autoCancelMaxCents,
      `${money(order.paidCents)} vs auto-approve limit ${money(config.autoCancelMaxCents)}`,
    ),
    confidenceCheck(proposal),
  ];
  const releasedAmount = remainingCents(order);
  return decision(checks, releasedAmount > 0 ? releasedAmount : null);
}

function evaluateReplacement(input: PolicyInput, order: PolicyOrder): PolicyDecision {
  const checks = [
    check('NOT_CANCELLED', 'HARD', order.status !== 'cancelled', `Order status: ${order.status}`),
    check('ORDER_DELIVERED', 'HARD', order.status === 'delivered', `Order status: ${order.status}`),
    check(
      'HUMAN_REQUIRED',
      'SOFT',
      false,
      'Replacements always need a reviewer to check the evidence',
    ),
    confidenceCheck(input.proposal),
  ];
  return decision(checks, null);
}

export function evaluatePolicy(input: PolicyInput): PolicyDecision {
  const { proposal, order, requesterId } = input;

  if (proposal.type === 'ESCALATE') {
    return decision([check('HUMAN_REQUIRED', 'SOFT', false, 'Agent escalated to a human')], null);
  }

  if (!order) {
    return decision(
      [
        check(
          'ORDER_EXISTS',
          'HARD',
          false,
          `No order matches "${proposal.requestedOrderRef ?? ''}"`,
        ),
      ],
      null,
    );
  }
  // Invariant: a customer can only act on their own orders. Nothing else about the order is evaluated.
  if (order.customerId !== requesterId) {
    return decision(
      [
        check('ORDER_EXISTS', 'HARD', true, 'Order exists'),
        check('OWNER_MATCH', 'HARD', false, 'Order belongs to a different customer'),
      ],
      null,
    );
  }

  const ownership = [
    check('ORDER_EXISTS', 'HARD', true, `Order ${order.id}`),
    check('OWNER_MATCH', 'HARD', true, 'Order belongs to the requester'),
  ];
  const specific =
    proposal.type === 'REFUND'
      ? evaluateRefund(input, order)
      : proposal.type === 'CANCEL'
        ? evaluateCancel(input, order)
        : evaluateReplacement(input, order);

  return decision([...ownership, ...specific.checks], specific.amountCents);
}

export function failedChecks(checks: PolicyCheck[], severity?: CheckSeverity): PolicyCheck[] {
  return checks.filter((c) => !c.passed && (severity === undefined || c.severity === severity));
}
