import { eq } from 'drizzle-orm';
import type { Logger } from 'pino';
import type { AgentRunner } from '@/server/agent/types';
import { tickets } from '@/server/db/schema';
import type { DomainDeps } from '@/server/domain/deps';
import { claimRun, finishRun } from './claim-run';
import { isRetryable, RunDeadlineError } from './errors';
import { escalateToHuman } from './escalate';

export interface WorkerConfig {
  /** Hard deadline for one agent run. Must be shorter than the lease. */
  runDeadlineMs: number;
  /** How long a run owns its ticket before recovery may take over. */
  leaseMs: number;
}

export interface TicketJob {
  ticketId: string;
  jobId: string | null;
  /** Retries already used and allowed (from the queue). */
  retryCount: number;
  retryLimit: number;
}

export interface ProcessDeps {
  domain: DomainDeps;
  runAgent: AgentRunner;
  logger: Logger;
  config: WorkerConfig;
}

export type ProcessResult = 'completed' | 'skipped' | 'escalated' | 'retry';

/**
 * One queue delivery → at most one agent run. Pure orchestration, no queue library inside, so every
 * branch is testable. Throws only to ask the queue for a retry.
 */
export async function processTicketJob(deps: ProcessDeps, job: TicketJob): Promise<ProcessResult> {
  const { domain, logger, config } = deps;
  const log = logger.child({ ticketId: job.ticketId, jobId: job.jobId });

  const claim = await claimRun(domain.db, {
    ticketId: job.ticketId,
    jobId: job.jobId,
    now: domain.now(),
    leaseMs: config.leaseMs,
  });
  if (claim.kind === 'skipped') {
    log.info({ reason: claim.reason }, 'agent run skipped');
    return 'skipped';
  }

  const { run, ticket } = claim;
  const runLog = log.child({ runId: run.id, attempt: run.attempt });
  try {
    const outcome = await withDeadline(config.runDeadlineMs, (signal) =>
      deps.runAgent({ ticketId: ticket.id, runId: run.id, customerId: ticket.customerId, signal }),
    );
    await finishRun(domain.db, run.id, outcome.status, domain.now(), {
      summary: outcome.summary,
      inputTokens: outcome.inputTokens ?? 0,
      outputTokens: outcome.outputTokens ?? 0,
      model: outcome.model ?? null,
      promptVersion: outcome.promptVersion ?? null,
    });
    runLog.info({ status: outcome.status }, 'agent run finished');
    return 'completed';
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    const timedOut = error instanceof RunDeadlineError;
    await finishRun(domain.db, run.id, timedOut ? 'timeout' : 'failed', domain.now(), {
      error: message,
    });

    if (isRetryable(error) && job.retryCount < job.retryLimit) {
      runLog.warn({ err: error }, 'agent run failed, will retry');
      // Back to `new` so the retried delivery can claim it.
      await resetTicketForRetry(domain, ticket.id);
      throw error;
    }
    runLog.error({ err: error }, 'agent run failed, escalating to a human');
    await escalateToHuman(domain, {
      ticketId: ticket.id,
      customerId: ticket.customerId,
      runId: run.id,
      reason: `Automatic handling failed: ${message}`,
    });
    return 'escalated';
  }
}

async function resetTicketForRetry(domain: DomainDeps, ticketId: string): Promise<void> {
  await domain.db
    .update(tickets)
    .set({ status: 'new', updatedAt: domain.now() })
    .where(eq(tickets.id, ticketId));
}

/**
 * Runs `task` with an AbortSignal that fires at the deadline. Any failure after the deadline is
 * reported as RunDeadlineError — the agent's own "aborted" error must not mask the real cause.
 * The race also covers a task that ignores the signal and never settles.
 */
async function withDeadline<T>(
  deadlineMs: number,
  task: (signal: AbortSignal) => Promise<T>,
): Promise<T> {
  const controller = new AbortController();
  let timedOut = false;
  let timer: NodeJS.Timeout | undefined;
  const deadline = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      timedOut = true;
      reject(new RunDeadlineError(deadlineMs));
      controller.abort();
    }, deadlineMs);
  });
  try {
    return await Promise.race([task(controller.signal), deadline]);
  } catch (error) {
    throw timedOut ? new RunDeadlineError(deadlineMs) : error;
  } finally {
    clearTimeout(timer);
  }
}
