import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { createUnconfiguredAgentRunner } from '@/server/agent/unconfigured-runner';
import type { AgentRunner } from '@/server/agent/types';
import { SEED_CUSTOMERS } from '@/server/db/seed';
import { proposeAction } from '@/server/domain/proposals';
import { claimRun } from '@/server/jobs/claim-run';
import { RetryableError } from '@/server/jobs/errors';
import { processTicketJob, type TicketJob } from '@/server/jobs/process-ticket';
import { sweep } from '@/server/jobs/sweep';
import { requestRerun } from '@/server/tickets/rerun-ticket';
import { buildDeps, countRows, createTicket, proposeInput } from '../helpers/domain';
import { silentLogger } from '../helpers/logger';
import { createTestDb } from '../helpers/test-db';

const testDb = createTestDb();
const { pool, db } = testDb;
const domain = buildDeps(db);
const { alice } = SEED_CUSTOMERS;
const CONFIG = { runDeadlineMs: 2_000, leaseMs: 120_000 };

beforeEach(() => testDb.reset());
afterAll(() => testDb.close());

const job = (ticketId: string, overrides: Partial<TicketJob> = {}): TicketJob => ({
  ticketId,
  jobId: 'job-1',
  retryCount: 0,
  retryLimit: 2,
  ...overrides,
});

const runJob = (runAgent: AgentRunner, ticketJob: TicketJob) =>
  processTicketJob({ domain, runAgent, logger: silentLogger, config: CONFIG }, ticketJob);

const ticketStatus = async (id: string) =>
  (await pool.query(`SELECT status FROM tickets WHERE id = $1`, [id])).rows[0].status;
const runStatuses = async (id: string) =>
  (
    await pool.query(`SELECT status FROM agent_runs WHERE ticket_id = $1 ORDER BY attempt`, [id])
  ).rows.map((r) => r.status);
const actionTypes = async (id: string) =>
  (await pool.query(`SELECT type, status FROM actions WHERE ticket_id = $1`, [id])).rows;

describe('claimRun', () => {
  it('claims a new ticket, and a duplicate delivery is skipped while the run is live', async () => {
    const ticketId = await createTicket(pool, alice.id);
    const first = await claimRun(db, { ticketId, jobId: 'a', now: new Date(), leaseMs: 120_000 });
    expect(first.kind).toBe('claimed');
    const second = await claimRun(db, { ticketId, jobId: 'b', now: new Date(), leaseMs: 120_000 });
    expect(second).toEqual({ kind: 'skipped', reason: 'live_run' });
  });

  it('recovers a crashed run once its lease has expired', async () => {
    const ticketId = await createTicket(pool, alice.id);
    await claimRun(db, { ticketId, jobId: 'a', now: new Date(), leaseMs: 120_000 });
    const later = new Date(Date.now() + 121_000);
    const retry = await claimRun(db, { ticketId, jobId: 'b', now: later, leaseMs: 120_000 });
    expect(retry.kind).toBe('claimed');
    if (retry.kind === 'claimed') expect(retry.run.attempt).toBe(2);
    expect(await runStatuses(ticketId)).toEqual(['timeout', 'running']);
  });

  it('never re-runs a ticket that is already decided', async () => {
    const ticketId = await createTicket(pool, alice.id);
    await pool.query(`UPDATE tickets SET status = 'resolved' WHERE id = $1`, [ticketId]);
    const result = await claimRun(db, { ticketId, jobId: 'a', now: new Date(), leaseMs: 120_000 });
    expect(result).toEqual({ kind: 'skipped', reason: 'already_decided' });
  });
});

describe('processTicketJob', () => {
  it('records a completed run', async () => {
    const ticketId = await createTicket(pool, alice.id);
    const result = await runJob(
      async () => ({ status: 'completed', summary: 'done' }),
      job(ticketId),
    );
    expect(result).toBe('completed');
    expect(await runStatuses(ticketId)).toEqual(['completed']);
  });

  it('escalates to a human on a non-retryable failure (fail closed)', async () => {
    const ticketId = await createTicket(pool, alice.id);
    const result = await runJob(async () => {
      throw new Error('model returned garbage');
    }, job(ticketId));
    expect(result).toBe('escalated');
    expect(await runStatuses(ticketId)).toEqual(['failed']);
    expect(await actionTypes(ticketId)).toEqual([{ type: 'ESCALATE', status: 'pending_review' }]);
    expect(await ticketStatus(ticketId)).toBe('awaiting_review');
  });

  it('asks the queue to retry a transient failure while retries remain', async () => {
    const ticketId = await createTicket(pool, alice.id);
    await expect(
      runJob(
        async () => {
          throw new RetryableError('LLM 503');
        },
        job(ticketId, { retryCount: 0 }),
      ),
    ).rejects.toBeInstanceOf(RetryableError);
    expect(await ticketStatus(ticketId)).toBe('new');
    expect(await actionTypes(ticketId)).toEqual([]);
  });

  it('escalates when the last retry also fails', async () => {
    const ticketId = await createTicket(pool, alice.id);
    const result = await runJob(
      async () => {
        throw new RetryableError('LLM 503');
      },
      job(ticketId, { retryCount: 2, retryLimit: 2 }),
    );
    expect(result).toBe('escalated');
  });

  it('keeps the agent proposal and adds no second escalation if the agent fails afterwards', async () => {
    const ticketId = await createTicket(pool, alice.id);
    const result = await runJob(async ({ runId }) => {
      await proposeAction(domain, {
        ...proposeInput(ticketId, alice.id, { type: 'REFUND', requestedOrderRef: '1043' }),
        runId,
      });
      throw new Error('crashed after proposing');
    }, job(ticketId));
    expect(result).toBe('escalated');
    expect(await actionTypes(ticketId)).toEqual([{ type: 'REFUND', status: 'pending_review' }]);
  });

  it('times out a run that exceeds its deadline and escalates', async () => {
    const ticketId = await createTicket(pool, alice.id);
    const never: AgentRunner = ({ signal }) =>
      new Promise((_, reject) =>
        signal.addEventListener('abort', () => reject(new Error('aborted'))),
      );
    const result = await processTicketJob(
      {
        domain,
        runAgent: never,
        logger: silentLogger,
        config: { runDeadlineMs: 50, leaseMs: 120_000 },
      },
      job(ticketId),
    );
    expect(result).toBe('escalated');
    expect(await runStatuses(ticketId)).toEqual(['timeout']);
  });

  it('without an LLM configured, every ticket goes to a human', async () => {
    const ticketId = await createTicket(pool, alice.id);
    await runJob(createUnconfiguredAgentRunner(domain), job(ticketId));
    expect(await actionTypes(ticketId)).toEqual([{ type: 'ESCALATE', status: 'pending_review' }]);
  });
});

describe('sweep', () => {
  const later = { ...domain, now: () => new Date(Date.now() + 60_000) };
  const config = { stuckAfterMs: 30_000, maxAttemptsPerTicket: 3 };

  it('enqueues waiting tickets (lost enqueue / seed data) and skips ones with an active action', async () => {
    const pending = await createTicket(pool, alice.id);
    await proposeAction(
      domain,
      proposeInput(pending, alice.id, { type: 'REFUND', requestedOrderRef: '1043' }),
    );
    const enqueued: string[] = [];
    const result = await sweep(
      { domain: later, logger: silentLogger, enqueue: async (id) => void enqueued.push(id) },
      config,
    );
    expect(result.enqueued).toEqual(enqueued);
    expect(enqueued).not.toContain(pending);
    expect(enqueued.length).toBe(12); // the 12 seed tickets
  });

  it('expires stale runs and escalates tickets that used all attempts', async () => {
    const ticketId = await createTicket(pool, alice.id);
    for (let attempt = 1; attempt <= 3; attempt += 1) {
      await pool.query(
        `INSERT INTO agent_runs (ticket_id, attempt, status, lease_expires_at) VALUES ($1, $2, $3, now() - interval '1 minute')`,
        [ticketId, attempt, attempt === 3 ? 'running' : 'failed'],
      );
    }
    const result = await sweep(
      { domain: later, logger: silentLogger, enqueue: async () => {} },
      config,
    );
    expect(result.expiredRuns).toBe(1);
    expect(result.escalated).toContain(ticketId);
    expect(
      await countRows(
        pool,
        `SELECT count(*) n FROM actions WHERE ticket_id = $1 AND type = 'ESCALATE'`,
        [ticketId],
      ),
    ).toBe(1);
  });

  it('gives a reviewer re-run a fresh attempt budget', async () => {
    const ticketId = await createTicket(pool, alice.id);
    for (let attempt = 1; attempt <= 3; attempt += 1) {
      await pool.query(
        `INSERT INTO agent_runs (ticket_id, attempt, status, lease_expires_at, started_at)
         VALUES ($1, $2, 'failed', now() - interval '10 minutes', now() - interval '10 minutes')`,
        [ticketId, attempt],
      );
    }
    await pool.query(
      `INSERT INTO audit_events (actor_type, actor, entity, entity_id, event, data)
       VALUES ('reviewer', 'sara', 'ticket', $1, 'RERUN_REQUESTED', '{}')`,
      [ticketId],
    );
    const result = await sweep(
      { domain: later, logger: silentLogger, enqueue: async () => true },
      config,
    );
    expect(result.escalated).not.toContain(ticketId);
    expect(result.enqueued).toContain(ticketId);
  });
});

describe('requestRerun', () => {
  it('refuses while an action awaits review, allows it once decided', async () => {
    const ticketId = await createTicket(pool, alice.id);
    const proposed = await proposeAction(
      domain,
      proposeInput(ticketId, alice.id, { type: 'REFUND', requestedOrderRef: '1043' }),
    );
    expect((await requestRerun(db, ticketId, 'sara')).kind).toBe('busy');
    if (proposed.kind === 'created') {
      await pool.query(`UPDATE actions SET status = 'rejected' WHERE id = $1`, [
        proposed.action.id,
      ]);
    }
    expect((await requestRerun(db, ticketId, 'sara')).kind).toBe('ok');
    expect(await ticketStatus(ticketId)).toBe('new');
  });
});
