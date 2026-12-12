import type { WorkerConfig } from './process-ticket';
import type { SweepConfig } from './sweep';

/*
 * Timing invariants (DESIGN.md §8): run deadline < lease < queue job expiry (240s).
 * Sized for free-tier reasoning models: a run needs >= 3 model turns of up to ~45s each.
 * Because a run aborts itself before its lease ends, recovery can never take over a run that is
 * still legitimately working.
 */
export const WORKER_CONFIG: WorkerConfig = {
  runDeadlineMs: 150_000,
  leaseMs: 180_000,
};

export const SWEEP_CONFIG: SweepConfig = {
  stuckAfterMs: 30_000,
  maxAttemptsPerTicket: 3,
};

export const SWEEP_CRON = '* * * * *';
