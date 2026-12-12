/*
 * Background worker: `npm run worker`. Consumes agent-run jobs and runs the recovery sweep.
 * Separate process from the web app; shares the domain code and the database.
 */
import { createAgentRunner } from '@/server/agent';
import { getDomainDeps } from '@/server/composition';
import { getPool } from '@/server/db/client';
import { getEnv } from '@/server/env';
import { SWEEP_CONFIG, SWEEP_CRON, WORKER_CONFIG } from '@/server/jobs/config';
import { processTicketJob } from '@/server/jobs/process-ticket';
import {
  createBoss,
  enqueueAgentRun,
  ensureQueues,
  QUEUES,
  type AgentRunJobData,
} from '@/server/jobs/queue';
import { sweep } from '@/server/jobs/sweep';
import { getLogger } from '@/server/logger';

async function main(): Promise<void> {
  const env = getEnv(); // fail fast on invalid configuration
  const logger = getLogger().child({ role: 'worker' });
  const domain = getDomainDeps();
  const { runner: runAgent, mode } = createAgentRunner(domain);

  const boss = createBoss({ role: 'worker' });
  await boss.start();
  await ensureQueues(boss);

  const enqueue = (ticketId: string) => enqueueAgentRun(boss, ticketId);
  const runSweep = () => sweep({ domain, logger, enqueue }, SWEEP_CONFIG);

  // One work() registration = one concurrent consumer (pg-boss v10).
  for (let i = 0; i < env.WORKER_CONCURRENCY; i += 1) {
    await boss.work<AgentRunJobData>(
      QUEUES.agentRun,
      { batchSize: 1, includeMetadata: true, pollingIntervalSeconds: 1 },
      async ([job]) => {
        if (!job) return;
        await processTicketJob(
          { domain, runAgent, logger, config: WORKER_CONFIG },
          {
            ticketId: job.data.ticketId,
            jobId: job.id,
            retryCount: job.retryCount,
            retryLimit: job.retryLimit,
          },
        );
      },
    );
  }

  await boss.schedule(QUEUES.sweep, SWEEP_CRON);
  await boss.work(QUEUES.sweep, async () => {
    await runSweep();
  });
  await runSweep(); // recover immediately on start, don't wait for the first cron tick

  logger.info(
    { concurrency: env.WORKER_CONCURRENCY, agent: mode, model: env.LLM_MODEL ?? null },
    'worker started',
  );

  let stopping = false;
  const shutdown = async (signal: string) => {
    if (stopping) return;
    stopping = true;
    logger.info({ signal }, 'worker stopping: finishing in-flight jobs');
    await boss.stop({ graceful: true, timeout: 30_000 });
    await getPool().end();
    logger.info('worker stopped');
  };
  process.on('SIGTERM', () => void shutdown('SIGTERM'));
  process.on('SIGINT', () => void shutdown('SIGINT'));
}

main().catch((error: unknown) => {
  getLogger().fatal({ err: error }, 'worker failed to start');
  process.exitCode = 1;
});
