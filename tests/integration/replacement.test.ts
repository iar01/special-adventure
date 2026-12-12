import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { createLlmAgentRunner } from '@/server/agent/runner';
import { SEED_CUSTOMERS } from '@/server/db/seed';
import { approveAction, rejectAction } from '@/server/domain/decisions';
import { proposeAction } from '@/server/domain/proposals';
import { claimRun } from '@/server/jobs/claim-run';
import { buildDeps, countRows, createTicket, proposeInput } from '../helpers/domain';
import { scriptedLlm } from '../helpers/fake-llm';
import { createTestDb } from '../helpers/test-db';

/*
 * Replacement flow end to end: it never executes automatically, only a human approval creates the
 * replacement, exactly once, and it never touches money.
 */
const testDb = createTestDb();
const { pool, db } = testDb;
const deps = buildDeps(db);
const { alice, dan } = SEED_CUSTOMERS;

beforeEach(() => testDb.reset());
afterAll(() => testDb.close());

async function proposeReplacement(customerId: string, orderRef: string) {
  const ticketId = await createTicket(pool, customerId);
  const result = await proposeAction(deps, proposeInput(ticketId, customerId, { type: 'REPLACEMENT', requestedOrderRef: orderRef }));
  if (result.kind !== 'created') throw new Error('expected an action');
  return result.action;
}

const replacementsFor = (orderId: number) =>
  countRows(pool, `SELECT count(*) n FROM replacements WHERE order_id = $1`, [orderId]);

describe('replacement flow', () => {
  it('always waits for a human, even when every other check passes', async () => {
    const action = await proposeReplacement(dan.id, '1051');
    expect([action.route, action.status, action.amountCents]).toEqual(['REVIEW', 'pending_review', null]);
    expect(await replacementsFor(1051)).toBe(0);
  });

  it('approval creates exactly one replacement and moves no money', async () => {
    const action = await proposeReplacement(dan.id, '1051');
    const result = await approveAction(deps, { actionId: action.id, reviewer: 'sara', expectedVersion: action.version });
    expect(result.outcome).toBe('executed');
    expect(await replacementsFor(1051)).toBe(1);
    const order = (await pool.query(`SELECT status, refunded_cents FROM orders WHERE id = 1051`)).rows[0];
    expect(order).toEqual({ status: 'delivered', refunded_cents: 0 });
  });

  it('10 simultaneous approvals create exactly one replacement', async () => {
    const action = await proposeReplacement(dan.id, '1051');
    const results = await Promise.all(
      Array.from({ length: 10 }, (_, i) =>
        approveAction(deps, { actionId: action.id, reviewer: `reviewer-${i}`, expectedVersion: action.version }),
      ),
    );
    expect(results.filter((r) => r.outcome === 'executed')).toHaveLength(1);
    expect(await replacementsFor(1051)).toBe(1);
  });

  it('rejection creates nothing', async () => {
    const action = await proposeReplacement(dan.id, '1051');
    await rejectAction(deps, { actionId: action.id, reviewer: 'sara', expectedVersion: action.version, note: 'No photo of the damage' });
    expect(await replacementsFor(1051)).toBe(0);
  });

  it('is blocked for an order that has not been delivered', async () => {
    const action = await proposeReplacement(alice.id, '1044');
    expect(action.status).toBe('blocked');
  });

  it("is blocked for another customer's order", async () => {
    const action = await proposeReplacement(alice.id, '1051');
    expect([action.status, action.orderId]).toEqual(['blocked', null]);
  });

  it('is requested by the agent through request_replacement and lands in review', async () => {
    const ticketId = await createTicket(pool, dan.id, 'Order 1051 arrived damaged, send a replacement.');
    const claim = await claimRun(db, { ticketId, jobId: null, now: new Date(), leaseMs: 120_000 });
    if (claim.kind !== 'claimed') throw new Error('claim failed');
    const llm = scriptedLlm([
      [{ name: 'get_order', args: { order_id: '1051' } }],
      [{ name: 'request_replacement', args: { order_id: '1051', rationale: 'Delivered 2 days ago, arrived damaged', confidence: 'high' } }],
      [{ name: 'finish', args: { customer_reply: 'A team member will review your replacement.', internal_summary: 'Replacement requested.' } }],
    ]);
    await createLlmAgentRunner(deps, llm)({ ticketId, runId: claim.run.id, customerId: dan.id, signal: new AbortController().signal });
    const actions = (await pool.query(`SELECT type, status FROM actions WHERE ticket_id = $1`, [ticketId])).rows;
    expect(actions).toEqual([{ type: 'REPLACEMENT', status: 'pending_review' }]);
  });
});
