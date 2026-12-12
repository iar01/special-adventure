/** What the worker hands to an agent implementation. Identity is bound here, never by the LLM. */
export interface AgentRunContext {
  ticketId: string;
  runId: string;
  /** Owner of the ticket — the only customer whose data the agent may read or act on. */
  customerId: string;
  /** Aborted at the run deadline; implementations must stop promptly. */
  signal: AbortSignal;
}

export interface AgentRunOutcome {
  status: 'completed' | 'step_limit';
  summary: string | null;
  inputTokens?: number;
  outputTokens?: number;
  model?: string | null;
  promptVersion?: string | null;
}

export type AgentRunner = (context: AgentRunContext) => Promise<AgentRunOutcome>;
