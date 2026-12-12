import type { AgentStepDto } from '@/lib/api-types';

/** A model turn, or a tool call paired with its result — how a reviewer reads an agent run. */
export type TraceEntry =
  | { kind: 'model'; seq: number; latencyMs: number | null; payload: unknown }
  | {
      kind: 'tool';
      seq: number;
      name: string;
      args: string;
      result: unknown;
      isError: boolean;
      latencyMs: number | null;
      /** The tool call where the agent committed to an action (or handed off). */
      isDecision: boolean;
    }
  | { kind: 'system'; seq: number; payload: unknown };

const DECISION_TOOLS = new Set(['request_refund', 'request_cancellation', 'request_replacement', 'escalate']);

export function toTraceEntries(steps: AgentStepDto[]): TraceEntry[] {
  const entries: TraceEntry[] = [];
  for (let i = 0; i < steps.length; i += 1) {
    const step = steps[i]!;
    if (step.kind === 'llm') entries.push({ kind: 'model', seq: step.seq, latencyMs: step.latencyMs, payload: step.payload });
    else if (step.kind === 'system') entries.push({ kind: 'system', seq: step.seq, payload: step.payload });
    else if (step.kind === 'tool_call') {
      const next = steps[i + 1];
      const result = next && next.kind === 'tool_result' && next.toolName === step.toolName ? next : null;
      if (result) i += 1;
      entries.push({
        kind: 'tool',
        seq: step.seq,
        name: step.toolName ?? 'tool',
        args: formatArgs(step.payload),
        result: result?.payload ?? null,
        isError: result?.isError ?? false,
        latencyMs: result?.latencyMs ?? null,
        isDecision: DECISION_TOOLS.has(step.toolName ?? '') && !(result?.isError ?? false),
      });
    }
  }
  return entries;
}

/** `order_id: "1043", confidence: "high"` from the raw argument JSON. */
function formatArgs(payload: unknown): string {
  const raw = (payload as { arguments?: string } | null)?.arguments ?? '';
  try {
    const parsed = JSON.parse(raw || '{}') as Record<string, unknown>;
    return Object.entries(parsed)
      .filter(([key]) => key !== 'rationale' && key !== 'customer_reply' && key !== 'internal_summary')
      .map(([key, value]) => `${key}: ${JSON.stringify(value)}`)
      .join(', ');
  } catch {
    return raw;
  }
}

/** A few words describing a tool result: the error code, the outcome, or the order status. */
export function summarizeResult(result: unknown): string {
  if (!result || typeof result !== 'object') return '';
  const r = result as Record<string, unknown>;
  if (typeof r.error === 'string') return r.error;
  if (typeof r.outcome === 'string') return r.outcome.replaceAll('_', ' ');
  if (typeof r.status === 'string') return `${r.status}${typeof r.paid === 'string' ? `, paid ${r.paid}` : ''}`;
  if (Array.isArray(r.orders)) return `${r.orders.length} orders`;
  return 'ok';
}
