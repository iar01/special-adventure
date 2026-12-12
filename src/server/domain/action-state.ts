import { and, eq, sql } from 'drizzle-orm';
import type { DbExecutor } from '@/server/db/client';
import { actions, type Action } from '@/server/db/schema';
import { InvalidTransitionError } from './errors';
import type { ActionRoute, ActionStatus } from './types';

/*
 * The authoritative action state machine (DESIGN.md §3).
 * Only `pending_review` has exits; every other state is terminal.
 */
const ALLOWED_TRANSITIONS: Readonly<Record<ActionStatus, readonly ActionStatus[]>> = {
  pending_review: ['executed', 'rejected', 'blocked', 'failed'],
  executed: [],
  rejected: [],
  blocked: [],
  failed: [],
};

export function canTransition(from: ActionStatus, to: ActionStatus): boolean {
  return ALLOWED_TRANSITIONS[from].includes(to);
}

/** Status an action is created with. AUTO actions are executed in the same transaction. */
export function initialStatusFor(route: ActionRoute): ActionStatus {
  if (route === 'BLOCKED') return 'blocked';
  if (route === 'REVIEW') return 'pending_review';
  return 'executed';
}

type TransitionFields = Partial<
  Pick<
    Action,
    'decidedBy' | 'decisionNote' | 'decidedAt' | 'executedAt' | 'policyChecks' | 'policyVersion'
  >
>;

/**
 * Compare-and-set transition. Applies only if the row is still in `from` (and, when given, at
 * `expectedVersion`). Returns the updated row, or null if another writer changed it first.
 * Invariant: two concurrent decisions on one action can never both succeed.
 */
export async function transitionAction(
  db: DbExecutor,
  params: {
    actionId: string;
    from: ActionStatus;
    to: ActionStatus;
    expectedVersion?: number;
    fields?: TransitionFields;
  },
): Promise<Action | null> {
  const { actionId, from, to, expectedVersion, fields = {} } = params;
  if (!canTransition(from, to)) throw new InvalidTransitionError(from, to);

  const conditions = [eq(actions.id, actionId), eq(actions.status, from)];
  if (expectedVersion !== undefined) conditions.push(eq(actions.version, expectedVersion));

  const [updated] = await db
    .update(actions)
    .set({ ...fields, status: to, version: sql`${actions.version} + 1`, updatedAt: new Date() })
    .where(and(...conditions))
    .returning();
  return updated ?? null;
}
