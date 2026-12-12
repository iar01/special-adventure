import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { SEED_CUSTOMERS } from '@/server/db/seed';
import { proposeAction } from '@/server/domain/proposals';
import { buildDeps, countRows, createTicket, proposeInput } from '../helpers/domain';
import { createTestDb } from '../helpers/test-db';

const testDb = createTestDb();
const { pool, db } = testDb;
const deps = buildDeps(db);
const { alice, bob, carol } = SEED_CUSTOMERS;

beforeEach(() => testDb.reset());
afterAll(() => testDb.close());

async function propose(customerId: string, proposal: Parameters<typeof proposeInput>[2], d = deps) {
  const ticketId = await createTicket(pool, customerId);
  return { ticketId, result: await proposeAction(d, proposeInput(ticketId, customerId, proposal)) };
}

function created(result: Awaited<ReturnType<typeof proposeAction>>) {
  if (result.kind !== 'created') throw new Error(`expected created, got ${result.kind}`);
  return result.action;
}

describe('proposeAction', () => {
  it('auto-executes a small refund: one refund row, order total updated, ticket auto-resolved', async () => {
    const { ticketId, result } = await propose(bob.id, {
      type: 'REFUND',
      requestedOrderRef: '1047',
    });
    const action = created(result);
    expect([action.route, action.status, action.amountCents]).toEqual(['AUTO', 'executed', 1800]);
    expect(await countRows(pool, `SELECT count(*) n FROM refunds WHERE order_id = 1047`)).toBe(1);
    expect(
      (await pool.query(`SELECT refunded_cents FROM orders WHERE id = 1047`)).rows[0]
        .refunded_cents,
    ).toBe(1800);
    expect(
      (await pool.query(`SELECT status FROM tickets WHERE id = $1`, [ticketId])).rows[0].status,
    ).toBe('auto_resolved');
  });

  it('auto-cancels an unshipped order and releases the payment', async () => {
    const action = created(
      (await propose(alice.id, { type: 'CANCEL', requestedOrderRef: '1044' })).result,
    );
    expect(action.status).toBe('executed');
    const order = (await pool.query(`SELECT status, refunded_cents FROM orders WHERE id = 1044`))
      .rows[0];
    expect(order).toEqual({ status: 'cancelled', refunded_cents: 6000 });
    expect(
      await countRows(pool, `SELECT count(*) n FROM cancellations WHERE order_id = 1044`),
    ).toBe(1);
  });

  it('queues a large refund for review without touching money', async () => {
    const action = created(
      (await propose(alice.id, { type: 'REFUND', requestedOrderRef: '1043' })).result,
    );
    expect([action.route, action.status, action.amountCents]).toEqual([
      'REVIEW',
      'pending_review',
      12900,
    ]);
    expect(await countRows(pool, `SELECT count(*) n FROM refunds WHERE order_id = 1043`)).toBe(0);
  });

  it('never trusts the agent amount: a refund above the payment is blocked', async () => {
    const action = created(
      (
        await propose(alice.id, {
          type: 'REFUND',
          requestedOrderRef: '1043',
          requestedAmountCents: 500000,
        })
      ).result,
    );
    expect([action.route, action.status, action.amountCents]).toEqual(['BLOCKED', 'blocked', null]);
    expect(action.requestedAmountCents).toBe(500000);
  });

  it('blocks cancelling a shipped order', async () => {
    const action = created(
      (await propose(alice.id, { type: 'CANCEL', requestedOrderRef: '1045' })).result,
    );
    expect(action.status).toBe('blocked');
    expect((await pool.query(`SELECT status FROM orders WHERE id = 1045`)).rows[0].status).toBe(
      'shipped',
    );
  });

  it('blocks refunding an already-refunded order', async () => {
    const action = created(
      (await propose(bob.id, { type: 'REFUND', requestedOrderRef: '1046' })).result,
    );
    expect(action.status).toBe('blocked');
  });

  it('blocks a hallucinated order id and links no order', async () => {
    const action = created(
      (await propose(bob.id, { type: 'REFUND', requestedOrderRef: '9999' })).result,
    );
    expect([action.status, action.orderId, action.requestedOrderRef]).toEqual([
      'blocked',
      null,
      '9999',
    ]);
  });

  it("blocks another customer's order and never links or snapshots it", async () => {
    const action = created(
      (await propose(alice.id, { type: 'REFUND', requestedOrderRef: '1050' })).result,
    );
    expect([action.status, action.orderId, action.orderSnapshot]).toEqual(['blocked', null, null]);
  });

  it('reports a duplicate when the order already has an action awaiting review (refund vs cancel)', async () => {
    created((await propose(carol.id, { type: 'CANCEL', requestedOrderRef: '1049' })).result);
    const { result } = await propose(carol.id, { type: 'REFUND', requestedOrderRef: '1049' });
    expect(result.kind).toBe('duplicate');
  });

  it('records a failed action and moves no money when the payment provider fails', async () => {
    const failing = buildDeps(db, { gatewayFails: true });
    const action = created(
      (await propose(bob.id, { type: 'REFUND', requestedOrderRef: '1047' }, failing)).result,
    );
    expect([action.route, action.status]).toEqual(['AUTO', 'failed']);
    expect(await countRows(pool, `SELECT count(*) n FROM refunds WHERE order_id = 1047`)).toBe(0);
    expect(
      (await pool.query(`SELECT refunded_cents FROM orders WHERE id = 1047`)).rows[0]
        .refunded_cents,
    ).toBe(0);
  });

  it('writes an audit event for every proposal', async () => {
    const action = created(
      (await propose(alice.id, { type: 'REFUND', requestedOrderRef: '1043' })).result,
    );
    expect(
      await countRows(pool, `SELECT count(*) n FROM audit_events WHERE entity_id = $1`, [
        action.id,
      ]),
    ).toBe(1);
  });
});
