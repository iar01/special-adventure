import PgBoss from 'pg-boss';
import { getEnv } from '@/server/env';
import { getLogger } from '@/server/logger';

/*
 * pg-boss: a durable job queue stored in PostgreSQL (schema `pgboss`), claimed with SKIP LOCKED.
 * No extra infrastructure; jobs survive restarts and are retried with backoff.
 */
export const QUEUES = {
  // Queue settings (incl. policy) are fixed once created: changing them means a new versioned name.
  // v2 = `stately` policy. Tickets whose jobs sat in an abandoned queue are recovered by the sweep.
  agentRun: 'agent-run-v2',
  sweep: 'sweep',
} as const;

export interface AgentRunJobData {
  ticketId: string;
}

export const AGENT_RUN_QUEUE_OPTIONS = {
  retryLimit: 2,
  retryDelay: 10,
  retryBackoff: true,
  // Must exceed the run lease (180s) so the queue never redelivers a job that is still running.
  expireInSeconds: 240,
} as const;

/*
 * `stately` + singletonKey = ticket id: pg-boss itself guarantees at most ONE queued and ONE active
 * job per ticket, so repeated sweeps or retries can never pile up duplicate work.
 */
const AGENT_RUN_POLICY = 'stately' as const;

export function createBoss(options: { role: 'web' | 'worker' }): PgBoss {
  const boss = new PgBoss({
    connectionString: getEnv().DATABASE_URL,
    application_name: `support-console-${options.role}`,
    max: options.role === 'web' ? 2 : 5,
    // Only the worker runs maintenance and cron; the web app just sends.
    supervise: options.role === 'worker',
    schedule: options.role === 'worker',
  });
  boss.on('error', (error) =>
    getLogger().error({ err: error, role: options.role }, 'pg-boss error'),
  );
  return boss;
}

/** Creates the queues if they do not exist yet. Idempotent; safe from web and worker. */
export async function ensureQueues(boss: PgBoss): Promise<void> {
  if (!(await boss.getQueue(QUEUES.agentRun))) {
    await boss.createQueue(QUEUES.agentRun, {
      name: QUEUES.agentRun,
      policy: AGENT_RUN_POLICY,
      ...AGENT_RUN_QUEUE_OPTIONS,
    });
  }
  if (!(await boss.getQueue(QUEUES.sweep))) await boss.createQueue(QUEUES.sweep);
}

/** Returns true if a job was created; false if the ticket already had one queued (de-duplicated). */
export async function enqueueAgentRun(boss: PgBoss, ticketId: string): Promise<boolean> {
  const data: AgentRunJobData = { ticketId };
  // Returns null when this ticket already has a queued job — the intended de-duplication.
  const jobId = await boss.send(QUEUES.agentRun, data, {
    ...AGENT_RUN_QUEUE_OPTIONS,
    singletonKey: ticketId,
  });
  return jobId !== null;
}

/*
 * Send-only client for the web app, started lazily and cached across hot reloads.
 */
type BossGlobals = { __supportBoss?: Promise<PgBoss> };
const globals = globalThis as typeof globalThis & BossGlobals;

export function getWebBoss(): Promise<PgBoss> {
  globals.__supportBoss ??= (async () => {
    const boss = createBoss({ role: 'web' });
    await boss.start();
    await ensureQueues(boss);
    return boss;
  })().catch((error: unknown) => {
    globals.__supportBoss = undefined; // allow a later retry
    throw error;
  });
  return globals.__supportBoss;
}

/**
 * Best effort: if this fails the ticket stays `new` and the worker's sweep enqueues it.
 * Never fails the HTTP request.
 */
export async function tryEnqueueAgentRun(ticketId: string): Promise<boolean> {
  try {
    await enqueueAgentRun(await getWebBoss(), ticketId);
    return true; // either queued now or already queued — both mean the ticket will be processed
  } catch (error) {
    getLogger().warn({ err: error, ticketId }, 'enqueue failed; sweep will retry');
    return false;
  }
}
