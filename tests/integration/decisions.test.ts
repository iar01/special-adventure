import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import type { Action } from '@/server/db/schema';
import { SEED_CUSTOMERS } from '@/server/db/seed';
import { approveAction, rejectAction } from '@/server/domain/decisions';
import { proposeAction } from '@/server/domain/proposals';
import { buildDeps, countRows, createTicket, proposeInput } from '../helpers/domain';
import { createTestDb } from '../helpers/test-db';

const testDb = createTestDb();
const { pool, db } = testDb;
const deps = buildDeps(db);
const { alice, carol } = SEED_CUSTOMERS;

beforeEach(() => testDb.reset());
afterAll(() => testDb.close());

/** A refund of order 1043 ($129) — over the auto limit, so it waits for review. */
async function pendingRefund1043(): Promise<Action> {
  const ticketId = await createTicket(pool, alice.id);
  const result = await proposeAction(
    deps,
    proposeInput(ticketId, alice.id, { type: 'REFUND', requestedOrderRef: '1043' }),
  );
  if (result.kind !== 'created' || result.action.status !== 'pending_review')
    throw new Error('setup failed');
  return result.action;
}

describe('approveAction', () => {
  it('executes the refund exactly once and resolves the ticket', async () => {
    const action = await pendingRefund1043();
    const result = await approveAction(deps, {
      actionId: action.id,
      reviewer: 'sara',
      expectedVersion: action.version,
    });
    expect(result.outcome).toBe('executed');
    expect(await countRows(pool, `SELECT count(*) n FROM refunds WHERE order_id = 1043`)).toBe(1);
    expect(
      (await pool.query(`SELECT refunded_cents FROM orders WHERE id = 1043`)).rows[0]
        .refunded_cents,
    ).toBe(12900);
  });

  it('returns conflict with the current state when the action was already decided', async () => {
    const action = await pendingRefund1043();
    await approveAction(deps, {
      actionId: action.id,
      reviewer: 'sara',
      expectedVersion: action.version,
    });
    const second = await approveAction(deps, {
      actionId: action.id,
      reviewer: 'omar',
      expectedVersion: action.version,
    });
    expect(second.outcome).toBe('conflict');
    if (second.outcome === 'conflict')
      expect([second.action.status, second.action.decidedBy]).toEqual(['executed', 'sara']);
    expect(await countRows(pool, `SELECT count(*) n FROM refunds WHERE order_id = 1043`)).toBe(1);
  });

  it('returns conflict when the reviewer saw a stale version', async () => {
    const action = await pendingRefund1043();
    const result = await approveAction(deps, {
      actionId: action.id,
      reviewer: 'sara',
      expectedVersion: action.version + 1,
    });
    expect(result.outcome).toBe('conflict');
  });

  it('re-validates at approval time: an order that shipped meanwhile cannot be cancelled', async () => {
    const ticketId = await createTicket(pool, carol.id);
    const proposed = await proposeAction(
      deps,
      proposeInput(ticketId, carol.id, { type: 'CANCEL', requestedOrderRef: '1049' }),
    );
    if (proposed.kind !== 'created') throw new Error('setup failed');
    await pool.query(`UPDATE orders SET status = 'shipped', shipped_at = now() WHERE id = 1049`);

    const result = await approveAction(deps, {
      actionId: proposed.action.id,
      reviewer: 'sara',
      expectedVersion: proposed.action.version,
    });
    expect(result.outcome).toBe('blocked');
    expect(
      await countRows(pool, `SELECT count(*) n FROM cancellations WHERE order_id = 1049`),
    ).toBe(0);
  });

  it('marks the action failed and moves no money when the payment provider fails', async () => {
    const action = await pendingRefund1043();
    const result = await approveAction(buildDeps(db, { gatewayFails: true }), {
      actionId: action.id,
      reviewer: 'sara',
      expectedVersion: action.version,
    });
    expect(result.outcome).toBe('failed');
    expect(await countRows(pool, `SELECT count(*) n FROM refunds WHERE order_id = 1043`)).toBe(0);
  });

  it('returns not_found for an unknown action', async () => {
    const result = await approveAction(deps, {
      actionId: '00000000-0000-4000-8000-000000000000',
      reviewer: 'sara',
      expectedVersion: 0,
    });
    expect(result.outcome).toBe('not_found');
  });
});

describe('rejectAction', () => {
  it('rejects with a note and moves no money; a later approval conflicts', async () => {
    const action = await pendingRefund1043();
    const rejected = await rejectAction(deps, {
      actionId: action.id,
      reviewer: 'sara',
      expectedVersion: action.version,
      note: 'Item not returned',
    });
    expect(rejected.outcome).toBe('rejected');
    const approve = await approveAction(deps, {
      actionId: action.id,
      reviewer: 'omar',
      expectedVersion: action.version,
    });
    expect(approve.outcome).toBe('conflict');
    expect(await countRows(pool, `SELECT count(*) n FROM refunds WHERE order_id = 1043`)).toBe(0);
  });
});
