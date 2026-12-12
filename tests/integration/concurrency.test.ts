import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { SEED_CUSTOMERS } from '@/server/db/seed';
import { approveAction } from '@/server/domain/decisions';
import { proposeAction } from '@/server/domain/proposals';
import { buildDeps, countRows, createTicket, proposeInput } from '../helpers/domain';
import { createTestDb } from '../helpers/test-db';

/*
 * The pass/fail requirements. Requests are fired truly in parallel on separate pooled connections;
 * correctness comes from row locks and constraints, never from timing.
 */
const PARALLEL = 20;
const testDb = createTestDb();
const { pool, db } = testDb;
const deps = buildDeps(db);
const { alice, bob, carol } = SEED_CUSTOMERS;

beforeEach(() => testDb.reset());
afterAll(() => testDb.close());

async function expectRefundInvariant(): Promise<void> {
  const mismatches = await pool.query(
    `SELECT o.id FROM orders o
       LEFT JOIN refunds r ON r.order_id = o.id AND r.status = 'succeeded'
      GROUP BY o.id, o.refunded_cents
     HAVING o.refunded_cents <> COALESCE(SUM(r.amount_cents), 0)`,
  );
  expect(mismatches.rows).toEqual([]);
}

describe('double-approval protection', () => {
  it(`${PARALLEL} reviewers approve the same action at once → exactly one execution`, async () => {
    const ticketId = await createTicket(pool, alice.id);
    const proposed = await proposeAction(
      deps,
      proposeInput(ticketId, alice.id, { type: 'REFUND', requestedOrderRef: '1043' }),
    );
    if (proposed.kind !== 'created') throw new Error('setup failed');
    const { id, version } = proposed.action;

    const results = await Promise.all(
      Array.from({ length: PARALLEL }, (_, i) =>
        approveAction(deps, { actionId: id, reviewer: `reviewer-${i}`, expectedVersion: version }),
      ),
    );

    const outcomes = results.map((r) => r.outcome);
    expect(outcomes.filter((o) => o === 'executed')).toHaveLength(1);
    expect(outcomes.filter((o) => o === 'conflict')).toHaveLength(PARALLEL - 1);
    expect(await countRows(pool, `SELECT count(*) n FROM refunds WHERE order_id = 1043`)).toBe(1);
    // Every refused attempt is reconstructable from the audit log.
    expect(
      await countRows(pool, `SELECT count(*) n FROM audit_events WHERE event = 'DECISION_CONFLICT' AND entity_id = $1`, [id]),
    ).toBe(PARALLEL - 1);
    await expectRefundInvariant();
  });
});

describe('double-refund protection', () => {
  it(`${PARALLEL} simultaneous auto-refund requests for one order → exactly one refund`, async () => {
    const tickets = await Promise.all(
      Array.from({ length: PARALLEL }, () => createTicket(pool, bob.id)),
    );
    const results = await Promise.all(
      tickets.map((ticketId) =>
        proposeAction(
          deps,
          proposeInput(ticketId, bob.id, { type: 'REFUND', requestedOrderRef: '1047' }),
        ),
      ),
    );

    const executed = results.filter((r) => r.kind === 'created' && r.action.status === 'executed');
    expect(executed).toHaveLength(1);
    // Every other request failed safely: blocked by NOT_ALREADY_REFUNDED, never a second refund.
    const others = results.filter((r) => !(r.kind === 'created' && r.action.status === 'executed'));
    expect(others.every((r) => r.kind === 'created' && r.action.status === 'blocked')).toBe(true);
    expect(await countRows(pool, `SELECT count(*) n FROM refunds WHERE order_id = 1047`)).toBe(1);
    expect(
      (await pool.query(`SELECT refunded_cents FROM orders WHERE id = 1047`)).rows[0]
        .refunded_cents,
    ).toBe(1800);
    await expectRefundInvariant();
  });

  it(`${PARALLEL} simultaneous refund requests needing review → exactly one awaits review`, async () => {
    const tickets = await Promise.all(
      Array.from({ length: PARALLEL }, () => createTicket(pool, alice.id)),
    );
    const results = await Promise.all(
      tickets.map((ticketId) =>
        proposeAction(
          deps,
          proposeInput(ticketId, alice.id, { type: 'REFUND', requestedOrderRef: '1043' }),
        ),
      ),
    );
    expect(results.filter((r) => r.kind === 'created')).toHaveLength(1);
    expect(results.filter((r) => r.kind === 'duplicate')).toHaveLength(PARALLEL - 1);
    expect(
      await countRows(
        pool,
        `SELECT count(*) n FROM actions WHERE order_id = 1043 AND status = 'pending_review'`,
      ),
    ).toBe(1);
  });

  it('a refund and a cancellation racing on one order → only one active action', async () => {
    const [refundTicket, cancelTicket] = await Promise.all([
      createTicket(pool, carol.id),
      createTicket(pool, carol.id),
    ]);
    const results = await Promise.all([
      proposeAction(
        deps,
        proposeInput(refundTicket, carol.id, { type: 'REFUND', requestedOrderRef: '1049' }),
      ),
      proposeAction(
        deps,
        proposeInput(cancelTicket, carol.id, { type: 'CANCEL', requestedOrderRef: '1049' }),
      ),
    ]);
    const createdActions = results.filter((r) => r.kind === 'created');
    const pendingOrExecuted = createdActions.filter(
      (r) =>
        r.kind === 'created' &&
        (r.action.status === 'pending_review' || r.action.status === 'executed'),
    );
    expect(pendingOrExecuted).toHaveLength(1);
    expect(
      await countRows(
        pool,
        `SELECT count(*) n FROM actions WHERE order_id = 1049 AND status = 'pending_review'`,
      ),
    ).toBeLessThanOrEqual(1);
  });
});
