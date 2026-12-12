import type { DbExecutor } from '@/server/db/client';
import { auditEvents } from '@/server/db/schema';

export type AuditActorType = 'agent' | 'reviewer' | 'system';

export interface AuditEntry {
  actorType: AuditActorType;
  actor: string;
  entity: 'action' | 'ticket' | 'order' | 'agent_run';
  entityId: string;
  event: string;
  data?: Record<string, unknown>;
}

/** Appends to the audit log. The table is append-only at the database level. */
export async function recordAudit(db: DbExecutor, entry: AuditEntry): Promise<void> {
  await db.insert(auditEvents).values({ ...entry, data: entry.data ?? {} });
}
