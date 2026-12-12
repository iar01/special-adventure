import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { PgErrorCode } from '@/server/db/errors';
import { SEED_CUSTOMERS, seedDatabase } from '@/server/db/seed';
import { createTestDb, pgCodeOf } from '../helpers/test-db';

/*
 * Layer 3 of the guardrails: these invariants are enforced by PostgreSQL itself.
 * Every test uses raw SQL to prove the database rejects the state even if application code is wrong.
 */
const testDb = createTestDb();
const { pool } = testDb;

beforeEach(async () => {
  await testDb.reset();
});

afterAll(async () => {
  await testDb.close();
});

async function insertTicket(customerId: string = SEED_CUSTOMERS.alice.id): Promise<string> {
  const result = await pool.query<{ id: string }>(
    `INSERT INTO tickets (customer_id, body) VALUES ($1, 'test ticket') RETURNING id`,
    [customerId],
  );
  return result.rows[0]!.id;
}

async function insertAction(fields: {
  ticketId: string;
  orderId: number | null;
  type?: string;
  route?: string;
  status?: string;
  amountCents?: number | null;
}): Promise<string> {
  const result = await pool.query<{ id: string }>(
    `INSERT INTO actions (ticket_id, order_id, type, route, status, amount_cents, policy_version)
     VALUES ($1, $2, $3, $4, $5, $6, 'test') RETURNING id`,
    [
      fields.ticketId,
      fields.orderId,
      fields.type ?? 'REFUND',
      fields.route ?? 'REVIEW',
      fields.status ?? 'pending_review',
      fields.amountCents === undefined ? 1000 : fields.amountCents,
    ],
  );
  return result.rows[0]!.id;
}

describe('orders', () => {
  it('rejects refunding more than was paid', async () => {
    const code = await pgCodeOf(() =>
      pool.query(`UPDATE orders SET refunded_cents = paid_cents + 1 WHERE id = 1043`),
    );
    expect(code).toBe(PgErrorCode.checkViolation);
  });

  it('rejects cancelling an order that has shipped', async () => {
    const code = await pgCodeOf(() =>
      pool.query(`UPDATE orders SET status = 'cancelled' WHERE id = 1045`),
    );
    expect(code).toBe(PgErrorCode.checkViolation);
  });
});

describe('refunds', () => {
  it('allows only one live refund per order', async () => {
    const ticketId = await insertTicket(SEED_CUSTOMERS.bob.id);
    const first = await insertAction({
      ticketId,
      orderId: 1047,
      route: 'AUTO',
      status: 'executed',
    });
    const second = await insertAction({
      ticketId,
      orderId: 1047,
      route: 'AUTO',
      status: 'executed',
    });

    await pool.query(
      `INSERT INTO refunds (order_id, action_id, amount_cents, status) VALUES (1047, $1, 1800, 'succeeded')`,
      [first],
    );
    const code = await pgCodeOf(() =>
      pool.query(
        `INSERT INTO refunds (order_id, action_id, amount_cents, status) VALUES (1047, $1, 1800, 'succeeded')`,
        [second],
      ),
    );
    expect(code).toBe(PgErrorCode.uniqueViolation);
  });

  it('does not let a failed attempt block the order forever', async () => {
    const ticketId = await insertTicket(SEED_CUSTOMERS.bob.id);
    const failed = await insertAction({ ticketId, orderId: 1047, route: 'AUTO', status: 'failed' });
    const retry = await insertAction({
      ticketId,
      orderId: 1047,
      route: 'AUTO',
      status: 'executed',
    });

    await pool.query(
      `INSERT INTO refunds (order_id, action_id, amount_cents, status) VALUES (1047, $1, 1800, 'failed')`,
      [failed],
    );
    const code = await pgCodeOf(() =>
      pool.query(
        `INSERT INTO refunds (order_id, action_id, amount_cents, status) VALUES (1047, $1, 1800, 'succeeded')`,
        [retry],
      ),
    );
    expect(code).toBeUndefined();
  });

  it('uses the action id as an idempotency key (one refund per action)', async () => {
    const ticketId = await insertTicket(SEED_CUSTOMERS.bob.id);
    const actionId = await insertAction({
      ticketId,
      orderId: 1047,
      route: 'AUTO',
      status: 'executed',
    });
    await pool.query(
      `INSERT INTO refunds (order_id, action_id, amount_cents, status) VALUES (1047, $1, 900, 'failed')`,
      [actionId],
    );
    const code = await pgCodeOf(() =>
      pool.query(
        `INSERT INTO refunds (order_id, action_id, amount_cents, status) VALUES (1047, $1, 900, 'succeeded')`,
        [actionId],
      ),
    );
    expect(code).toBe(PgErrorCode.uniqueViolation);
  });
});

describe('actions', () => {
  it('allows only one active action per order, across action types and tickets', async () => {
    const refundTicket = await insertTicket();
    const cancelTicket = await insertTicket();
    await insertAction({ ticketId: refundTicket, orderId: 1043, type: 'REFUND' });
    const code = await pgCodeOf(() =>
      insertAction({ ticketId: cancelTicket, orderId: 1043, type: 'CANCEL', amountCents: null }),
    );
    expect(code).toBe(PgErrorCode.uniqueViolation);
  });

  it('allows only one active action per ticket', async () => {
    const ticketId = await insertTicket();
    await insertAction({ ticketId, orderId: 1043 });
    const code = await pgCodeOf(() => insertAction({ ticketId, orderId: 1044 }));
    expect(code).toBe(PgErrorCode.uniqueViolation);
  });

  it('never lets a BLOCKED proposal reach any other status', async () => {
    const ticketId = await insertTicket();
    const actionId = await insertAction({
      ticketId,
      orderId: 1045,
      type: 'CANCEL',
      route: 'BLOCKED',
      status: 'blocked',
      amountCents: null,
    });
    const code = await pgCodeOf(() =>
      pool.query(`UPDATE actions SET status = 'executed' WHERE id = $1`, [actionId]),
    );
    expect(code).toBe(PgErrorCode.checkViolation);
  });

  it('never leaves an AUTO action waiting for review', async () => {
    const ticketId = await insertTicket();
    const code = await pgCodeOf(() =>
      insertAction({
        ticketId,
        orderId: 1044,
        type: 'CANCEL',
        route: 'AUTO',
        status: 'pending_review',
        amountCents: null,
      }),
    );
    expect(code).toBe(PgErrorCode.checkViolation);
  });

  it('rejects non-positive amounts', async () => {
    const ticketId = await insertTicket();
    const code = await pgCodeOf(() => insertAction({ ticketId, orderId: 1043, amountCents: 0 }));
    expect(code).toBe(PgErrorCode.checkViolation);
  });
});

describe('agent runs', () => {
  it('allows only one running agent run per ticket', async () => {
    const ticketId = await insertTicket();
    const insertRun = () =>
      pool.query(
        `INSERT INTO agent_runs (ticket_id, status, lease_expires_at) VALUES ($1, 'running', now() + interval '2 minutes')`,
        [ticketId],
      );
    await insertRun();
    expect(await pgCodeOf(insertRun)).toBe(PgErrorCode.uniqueViolation);
  });
});

describe('audit_events', () => {
  it('is append-only: UPDATE, DELETE and TRUNCATE are rejected', async () => {
    expect(await pgCodeOf(() => pool.query(`UPDATE audit_events SET actor = 'tampered'`))).toBe(
      PgErrorCode.raiseException,
    );
    expect(await pgCodeOf(() => pool.query(`DELETE FROM audit_events`))).toBe(
      PgErrorCode.raiseException,
    );
    expect(await pgCodeOf(() => pool.query(`TRUNCATE audit_events`))).toBe(
      PgErrorCode.raiseException,
    );
  });
});

describe('seed data', () => {
  it('keeps refunded_cents equal to the sum of live refunds for every order', async () => {
    const mismatches = await pool.query(
      `SELECT o.id
         FROM orders o
         LEFT JOIN refunds r ON r.order_id = o.id AND r.status = 'succeeded'
        GROUP BY o.id, o.refunded_cents
       HAVING o.refunded_cents <> COALESCE(SUM(r.amount_cents), 0)`,
    );
    expect(mismatches.rows).toEqual([]);
  });

  it('is idempotent', async () => {
    const { seeded } = await seedDatabase(testDb.db);
    expect(seeded).toBe(false);
  });
});
