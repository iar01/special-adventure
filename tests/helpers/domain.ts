import type { Pool } from 'pg';
import type { Database } from '@/server/db/client';
import type { DomainDeps } from '@/server/domain/deps';
import { createFakePaymentGateway } from '@/server/domain/payments';
import type { ProposeInput } from '@/server/domain/proposals';
import type { Proposal } from '@/server/domain/types';

export const TEST_POLICY = {
  autoRefundMaxCents: 5000,
  autoCancelMaxCents: 20000,
  refundWindowDays: 30,
};

export function buildDeps(db: Database, options: { gatewayFails?: boolean } = {}): DomainDeps {
  return {
    db,
    gateway: createFakePaymentGateway({ forceFail: options.gatewayFails ?? false }),
    policy: TEST_POLICY,
    now: () => new Date(),
  };
}

export async function createTicket(
  pool: Pool,
  customerId: string,
  body = 'test request',
): Promise<string> {
  const result = await pool.query<{ id: string }>(
    `INSERT INTO tickets (customer_id, body, status) VALUES ($1, $2, 'processing') RETURNING id`,
    [customerId, body],
  );
  return result.rows[0]!.id;
}

export function proposeInput(
  ticketId: string,
  requesterId: string,
  proposal: Partial<Proposal> & Pick<Proposal, 'type'>,
): ProposeInput {
  return {
    ticketId,
    runId: null,
    requesterId,
    rationale: 'test rationale',
    proposal: {
      requestedOrderRef: null,
      requestedAmountCents: null,
      confidence: 'high',
      ...proposal,
    },
  };
}

export async function countRows(pool: Pool, sql: string, params: unknown[] = []): Promise<number> {
  const result = await pool.query<{ n: string }>(sql, params);
  return Number(result.rows[0]!.n);
}
