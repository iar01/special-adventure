import { NextRequest } from 'next/server';
import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { POST as approve } from '@/app/api/actions/[id]/approve/route';
import { POST as reject } from '@/app/api/actions/[id]/reject/route';
import { POST as devReset } from '@/app/api/dev/reset/route';
import { GET as ticketDetail } from '@/app/api/tickets/[id]/route';
import { GET as listTickets, POST as createTicketRoute } from '@/app/api/tickets/route';
import { getPool } from '@/server/db/client';
import { SEED_CUSTOMERS } from '@/server/db/seed';
import { proposeAction } from '@/server/domain/proposals';
import { buildDeps, createTicket, proposeInput } from '../helpers/domain';
import { createTestDb } from '../helpers/test-db';

// The queue is a separate process boundary; here we only verify the route asks for a job.
vi.mock('@/server/jobs/queue', () => ({ tryEnqueueAgentRun: vi.fn(async () => true) }));
const { tryEnqueueAgentRun } = await import('@/server/jobs/queue');

/*
 * Route handlers end to end against the test database (vitest points DATABASE_URL at it).
 */
const ORIGIN = 'http://localhost:3000';
const testDb = createTestDb();
const { pool, db } = testDb;
const { alice } = SEED_CUSTOMERS;

beforeEach(() => testDb.reset());
afterAll(async () => {
  await testDb.close();
  await getPool().end();
});

function apiRequest(
  path: string,
  init: { method?: string; body?: unknown; origin?: string | null; reviewer?: string } = {},
): NextRequest {
  const headers: Record<string, string> = { 'content-type': 'application/json' };
  if (init.origin !== null) headers.origin = init.origin ?? ORIGIN;
  if (init.reviewer) headers.cookie = `reviewer_name=${init.reviewer}`;
  return new NextRequest(`${ORIGIN}${path}`, {
    method: init.method ?? 'GET',
    headers,
    body: init.body === undefined ? undefined : JSON.stringify(init.body),
  });
}

const params = <P>(value: P) => ({ params: Promise.resolve(value) });

async function pendingRefund1043() {
  const ticketId = await createTicket(pool, alice.id);
  const result = await proposeAction(
    buildDeps(db),
    proposeInput(ticketId, alice.id, { type: 'REFUND', requestedOrderRef: '1043' }),
  );
  if (result.kind !== 'created') throw new Error('setup failed');
  return { ticketId, action: result.action };
}

describe('POST /api/tickets', () => {
  it('creates a ticket (202)', async () => {
    const res = await createTicketRoute(
      apiRequest('/api/tickets', {
        method: 'POST',
        body: { customerId: alice.id, body: 'Where is my order?' },
      }),
      params({}),
    );
    expect(res.status).toBe(202);
    const { ticket } = await res.json();
    expect(tryEnqueueAgentRun).toHaveBeenCalledWith(ticket.id);
  });

  it('rejects a cross-site request (403) before touching the database', async () => {
    const res = await createTicketRoute(
      apiRequest('/api/tickets', {
        method: 'POST',
        origin: 'https://evil.example',
        body: { customerId: alice.id, body: 'x' },
      }),
      params({}),
    );
    expect(res.status).toBe(403);
  });

  it('validates input (400) and an unknown customer (422)', async () => {
    const invalid = await createTicketRoute(
      apiRequest('/api/tickets', { method: 'POST', body: { body: '' } }),
      params({}),
    );
    expect(invalid.status).toBe(400);
    const unknown = await createTicketRoute(
      apiRequest('/api/tickets', {
        method: 'POST',
        body: { customerId: '00000000-0000-4000-8000-000000000000', body: 'hi' },
      }),
      params({}),
    );
    expect(unknown.status).toBe(422);
  });
});

describe('GET /api/tickets', () => {
  it('lists the queue with counts per view', async () => {
    const res = await listTickets(apiRequest('/api/tickets?view=all'), params({}));
    const body = await res.json();
    expect(res.status).toBe(200);
    expect(body.counts.all).toBe(13);
    expect(body.items).toHaveLength(13);
  });
});

describe('POST /api/actions/:id/approve', () => {
  it('requires a reviewer (401)', async () => {
    const { action } = await pendingRefund1043();
    const res = await approve(
      apiRequest(`/api/actions/${action.id}/approve`, {
        method: 'POST',
        body: { expectedVersion: action.version },
      }),
      params({ id: action.id }),
    );
    expect(res.status).toBe(401);
  });

  it('executes once (200); a second approval gets 409 with who decided', async () => {
    const { action } = await pendingRefund1043();
    const send = (reviewer: string) =>
      approve(
        apiRequest(`/api/actions/${action.id}/approve`, {
          method: 'POST',
          reviewer,
          body: { expectedVersion: action.version },
        }),
        params({ id: action.id }),
      );
    expect((await send('sara')).status).toBe(200);
    const second = await send('omar');
    expect(second.status).toBe(409);
    const body = await second.json();
    expect(body.code).toBe('ALREADY_DECIDED');
    expect(body.details.action.decidedBy).toBe('sara');
  });

  it('returns 422 when the order changed and a guardrail now fails', async () => {
    const ticketId = await createTicket(pool, SEED_CUSTOMERS.carol.id);
    const proposed = await proposeAction(
      buildDeps(db),
      proposeInput(ticketId, SEED_CUSTOMERS.carol.id, {
        type: 'CANCEL',
        requestedOrderRef: '1049',
      }),
    );
    if (proposed.kind !== 'created') throw new Error('setup failed');
    await pool.query(`UPDATE orders SET status = 'shipped', shipped_at = now() WHERE id = 1049`);
    const res = await approve(
      apiRequest(`/api/actions/${proposed.action.id}/approve`, {
        method: 'POST',
        reviewer: 'sara',
        body: { expectedVersion: proposed.action.version },
      }),
      params({ id: proposed.action.id }),
    );
    expect(res.status).toBe(422);
  });
});

describe('POST /api/actions/:id/reject', () => {
  it('requires a note (400)', async () => {
    const { action } = await pendingRefund1043();
    const res = await reject(
      apiRequest(`/api/actions/${action.id}/reject`, {
        method: 'POST',
        reviewer: 'sara',
        body: { expectedVersion: action.version },
      }),
      params({ id: action.id }),
    );
    expect(res.status).toBe(400);
  });
});

describe('GET /api/tickets/:id', () => {
  it("returns the ticket with only the requester's own orders", async () => {
    const { ticketId } = await pendingRefund1043();
    const res = await ticketDetail(
      apiRequest(`/api/tickets/${ticketId}`),
      params({ id: ticketId }),
    );
    const body = await res.json();
    expect(res.status).toBe(200);
    expect(body.actions).toHaveLength(1);
    expect(body.orders.map((o: { id: number }) => o.id).sort()).toEqual([1043, 1044, 1045]);
    expect(body.orders.some((o: { id: number }) => o.id === 1050)).toBe(false);
  });

  it('rejects a malformed id (400) and an unknown one (404)', async () => {
    expect(
      (await ticketDetail(apiRequest('/api/tickets/nope'), params({ id: 'nope' }))).status,
    ).toBe(400);
    const unknown = '00000000-0000-4000-8000-000000000000';
    expect(
      (await ticketDetail(apiRequest(`/api/tickets/${unknown}`), params({ id: unknown }))).status,
    ).toBe(404);
  });
});

describe('POST /api/dev/reset', () => {
  it('is disabled unless ENABLE_DEV_RESET=true (404)', async () => {
    const res = await devReset(apiRequest('/api/dev/reset', { method: 'POST' }), params({}));
    expect(res.status).toBe(404);
  });
});
