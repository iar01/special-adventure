import type { DbExecutor } from '@/server/db/client';
import { agentSteps } from '@/server/db/schema';

export type StepKind = 'llm' | 'tool_call' | 'tool_result' | 'system';

/** Appends one trace step. Written as it happens, so a crashed run still shows how far it got. */
export class StepRecorder {
  private seq = 0;

  constructor(
    private readonly db: DbExecutor,
    private readonly runId: string,
  ) {}

  async record(step: {
    kind: StepKind;
    toolName?: string | null;
    payload: unknown;
    isError?: boolean;
    latencyMs?: number | null;
  }): Promise<void> {
    this.seq += 1;
    await this.db.insert(agentSteps).values({
      runId: this.runId,
      seq: this.seq,
      kind: step.kind,
      toolName: step.toolName ?? null,
      payload: step.payload ?? {},
      isError: step.isError ?? false,
      latencyMs: step.latencyMs ?? null,
    });
  }
}
