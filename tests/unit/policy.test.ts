import { describe, expect, it } from 'vitest';
import { evaluatePolicy, failedChecks, type PolicyInput } from '@/server/domain/policy';
import type { PolicyOrder, Proposal } from '@/server/domain/types';

const NOW = new Date('2026-12-12T12:00:00Z');
const DAY = 24 * 60 * 60 * 1000;
const REQUESTER = 'customer-alice';
const CONFIG = { autoRefundMaxCents: 5000, autoCancelMaxCents: 20000, refundWindowDays: 30 };

function order(overrides: Partial<PolicyOrder> = {}): PolicyOrder {
  return {
    id: 1043,
    customerId: REQUESTER,
    status: 'delivered',
    paidCents: 1800,
    refundedCents: 0,
    shippedAt: new Date(NOW.getTime() - 6 * DAY),
    deliveredAt: new Date(NOW.getTime() - 3 * DAY),
    currency: 'USD',
    ...overrides,
  };
}

function proposal(overrides: Partial<Proposal> = {}): Proposal {
  return {
    type: 'REFUND',
    requestedOrderRef: '1043',
    requestedAmountCents: null,
    confidence: 'high',
    ...overrides,
  };
}

function evaluate(
  p: Partial<Proposal>,
  o: PolicyOrder | null = order(),
): ReturnType<typeof evaluatePolicy> {
  const input: PolicyInput = {
    proposal: proposal(p),
    order: o,
    requesterId: REQUESTER,
    now: NOW,
    config: CONFIG,
  };
  return evaluatePolicy(input);
}

const failedCodes = (d: ReturnType<typeof evaluatePolicy>) =>
  failedChecks(d.checks).map((c) => c.code);

describe('policy — BLOCKED (hard guardrails, nobody can approve)', () => {
  it('blocks an order that does not exist (hallucinated id)', () => {
    const d = evaluate({ requestedOrderRef: '9999' }, null);
    expect(d.route).toBe('BLOCKED');
    expect(failedCodes(d)).toEqual(['ORDER_EXISTS']);
  });

  it("blocks another customer's order and evaluates nothing else about it", () => {
    const d = evaluate({}, order({ customerId: 'customer-dan' }));
    expect(d.route).toBe('BLOCKED');
    expect(failedCodes(d)).toEqual(['OWNER_MATCH']);
    expect(d.amountCents).toBeNull();
  });

  it('blocks a refund larger than the payment', () => {
    const d = evaluate({ requestedAmountCents: 500000 });
    expect(d.route).toBe('BLOCKED');
    expect(failedCodes(d)).toContain('AMOUNT_WITHIN_PAID');
  });

  it('blocks a refund of an already-refunded order', () => {
    const d = evaluate({}, order({ refundedCents: 1800 }));
    expect(d.route).toBe('BLOCKED');
    expect(failedCodes(d)).toContain('NOT_ALREADY_REFUNDED');
  });

  it('blocks zero and negative amounts', () => {
    expect(evaluate({ requestedAmountCents: 0 }).route).toBe('BLOCKED');
    expect(evaluate({ requestedAmountCents: -100 }).route).toBe('BLOCKED');
  });

  it('blocks cancelling a shipped order', () => {
    const d = evaluate({ type: 'CANCEL' }, order({ status: 'shipped', deliveredAt: null }));
    expect(d.route).toBe('BLOCKED');
    expect(failedCodes(d)).toContain('NOT_SHIPPED');
  });

  it('blocks cancelling a delivered order', () => {
    expect(evaluate({ type: 'CANCEL' }).route).toBe('BLOCKED');
  });

  it('blocks cancelling an already-cancelled order', () => {
    const d = evaluate(
      { type: 'CANCEL' },
      order({ status: 'cancelled', shippedAt: null, deliveredAt: null }),
    );
    expect(failedCodes(d)).toContain('NOT_CANCELLED');
  });

  it('blocks a replacement for an undelivered order', () => {
    const d = evaluate(
      { type: 'REPLACEMENT' },
      order({ status: 'processing', shippedAt: null, deliveredAt: null }),
    );
    expect(d.route).toBe('BLOCKED');
  });
});

describe('policy — REVIEW (a human must approve)', () => {
  it('sends refunds over the auto limit to review', () => {
    const d = evaluate({}, order({ paidCents: 12900 }));
    expect(d.route).toBe('REVIEW');
    expect(failedCodes(d)).toEqual(['UNDER_AUTO_LIMIT']);
    expect(d.amountCents).toBe(12900);
  });

  it('sends refunds outside the refund window to review', () => {
    const d = evaluate({}, order({ deliveredAt: new Date(NOW.getTime() - 60 * DAY) }));
    expect(d.route).toBe('REVIEW');
    expect(failedCodes(d)).toEqual(['WITHIN_REFUND_WINDOW']);
  });

  it('sends partial refunds to review', () => {
    const d = evaluate({ requestedAmountCents: 900 });
    expect(d.route).toBe('REVIEW');
    expect(failedCodes(d)).toEqual(['FULL_REFUND']);
    expect(d.amountCents).toBe(900);
  });

  it('sends low-confidence proposals to review', () => {
    expect(evaluate({ confidence: 'medium' }).route).toBe('REVIEW');
  });

  it('sends cancellations over the auto limit to review', () => {
    const d = evaluate(
      { type: 'CANCEL' },
      order({ status: 'pending', paidCents: 25000, shippedAt: null, deliveredAt: null }),
    );
    expect(d.route).toBe('REVIEW');
    expect(failedCodes(d)).toEqual(['UNDER_AUTO_LIMIT']);
  });

  it('always sends replacements to review', () => {
    expect(evaluate({ type: 'REPLACEMENT' }).route).toBe('REVIEW');
  });

  it('always sends escalations to review', () => {
    expect(evaluate({ type: 'ESCALATE', requestedOrderRef: null }, null).route).toBe('REVIEW');
  });
});

describe('policy — AUTO', () => {
  it('auto-approves a small, full, in-window refund of a delivered order', () => {
    const d = evaluate({});
    expect(d.route).toBe('AUTO');
    expect(d.amountCents).toBe(1800);
  });

  it('auto-approves cancelling an unshipped order under the limit and releases the payment', () => {
    const d = evaluate(
      { type: 'CANCEL' },
      order({ status: 'processing', paidCents: 6000, shippedAt: null, deliveredAt: null }),
    );
    expect(d.route).toBe('AUTO');
    expect(d.amountCents).toBe(6000);
  });

  it('sends everything to review when auto limits are 0', () => {
    const input: PolicyInput = {
      proposal: proposal(),
      order: order(),
      requesterId: REQUESTER,
      now: NOW,
      config: { ...CONFIG, autoRefundMaxCents: 0 },
    };
    expect(evaluatePolicy(input).route).toBe('REVIEW');
  });
});
