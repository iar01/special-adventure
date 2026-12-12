import { eq } from 'drizzle-orm';
import { customers, tickets } from '@/server/db/schema';
import type { DomainDeps } from '@/server/domain/deps';
import { isRunActive } from '@/server/jobs/claim-run';
import { RunNoLongerActiveError } from '@/server/jobs/errors';
import { escalateToHuman } from '@/server/jobs/escalate';
import type { LlmClient, LlmMessage, LlmToolCall } from './llm';
import { buildTicketMessage, PROMPT_VERSION, SYSTEM_PROMPT } from './prompt';
import { StepRecorder } from './steps';
import { isToolName, TOOL_DEFINITIONS, TOOL_SCHEMAS } from './tools/definitions';
import { TOOL_HANDLERS, type RunState, type ToolContext, type ToolResult } from './tools/handlers';
import type { AgentRunContext, AgentRunner, AgentRunOutcome } from './types';

export const MAX_STEPS = 8;

const FALLBACK_REPLY =
  'Thanks for contacting us. A member of our team is reviewing your request and will get back to you shortly.';

/*
 * The agent loop (DESIGN.md §7). The LLM decides which tools to call and in what order; the server
 * enforces the contract:
 *   - at most MAX_STEPS model turns; the run deadline is enforced by the worker (AbortSignal);
 *   - tool arguments are validated with zod — invalid calls become error results the model can fix;
 *   - one business action per ticket (tool layer); nothing executes after `finish`;
 *   - the run must still own its ticket before every model call and tool execution;
 *   - no decision by the end → system escalation (fail closed).
 */
export function createLlmAgentRunner(domain: DomainDeps, llm: LlmClient): AgentRunner {
  return (context) => runAgent(domain, llm, context);
}

async function runAgent(
  domain: DomainDeps,
  llm: LlmClient,
  context: AgentRunContext,
): Promise<AgentRunOutcome> {
  const steps = new StepRecorder(domain.db, context.runId);
  const state: RunState = {
    decisionActionId: null,
    finished: false,
    customerReply: null,
    summary: null,
  };
  const toolContext: ToolContext = {
    domain,
    ticketId: context.ticketId,
    runId: context.runId,
    customerId: context.customerId,
    state,
  };
  const usage = { inputTokens: 0, outputTokens: 0 };

  const messages: LlmMessage[] = [
    { role: 'system', content: SYSTEM_PROMPT },
    { role: 'user', content: await loadTicketMessage(domain, context) },
  ];

  let turns = 0;
  while (!state.finished && turns < MAX_STEPS) {
    turns += 1;
    await assertStillOwned(domain, context.runId);

    const started = Date.now();
    const response = await llm.complete({
      messages,
      tools: TOOL_DEFINITIONS,
      signal: context.signal,
    });
    usage.inputTokens += response.usage.inputTokens;
    usage.outputTokens += response.usage.outputTokens;
    await steps.record({
      kind: 'llm',
      payload: {
        text: response.text,
        toolCalls: response.toolCalls.map(({ name, arguments: args }) => ({
          name,
          arguments: args,
        })),
      },
      latencyMs: Date.now() - started,
    });
    messages.push(response.message);

    if (response.toolCalls.length === 0) break; // the model stopped without finishing

    // Every tool call needs a tool reply in the history, even the ones we refuse to run.
    for (const call of response.toolCalls) {
      const outcome = state.finished
        ? {
            result: { error: 'AFTER_FINISH', message: 'Ignored: the conversation is finished.' },
            isError: true,
          }
        : await executeTool(toolContext, call, steps, domain, context.runId);
      messages.push({
        role: 'tool',
        tool_call_id: call.id,
        content: JSON.stringify(outcome.result),
      });
    }
  }

  if (!state.decisionActionId) {
    await steps.record({
      kind: 'system',
      payload: { note: 'No decision reached — escalating to a human.' },
    });
    await escalateToHuman(domain, {
      ticketId: context.ticketId,
      customerId: context.customerId,
      runId: context.runId,
      reason: 'The agent did not reach a decision; a human needs to handle this request.',
    });
  }
  if (!state.customerReply) {
    await domain.db
      .update(tickets)
      .set({ customerReply: FALLBACK_REPLY, updatedAt: domain.now() })
      .where(eq(tickets.id, context.ticketId));
  }

  return {
    status: state.finished ? 'completed' : 'step_limit',
    summary: state.summary,
    inputTokens: usage.inputTokens,
    outputTokens: usage.outputTokens,
    model: llm.model,
    promptVersion: PROMPT_VERSION,
  };
}

async function executeTool(
  ctx: ToolContext,
  call: LlmToolCall,
  steps: StepRecorder,
  domain: DomainDeps,
  runId: string,
): Promise<ToolResult> {
  await steps.record({
    kind: 'tool_call',
    toolName: call.name,
    payload: { arguments: call.arguments },
  });
  const started = Date.now();
  const outcome = await dispatch(ctx, call, domain, runId);
  await steps.record({
    kind: 'tool_result',
    toolName: call.name,
    payload: outcome.result,
    isError: outcome.isError,
    latencyMs: Date.now() - started,
  });
  return outcome;
}

async function dispatch(
  ctx: ToolContext,
  call: LlmToolCall,
  domain: DomainDeps,
  runId: string,
): Promise<ToolResult> {
  if (!isToolName(call.name)) {
    return {
      result: { error: 'UNKNOWN_TOOL', message: `No tool named "${call.name}".` },
      isError: true,
    };
  }
  let raw: unknown;
  try {
    raw = call.arguments.trim() === '' ? {} : JSON.parse(call.arguments);
  } catch {
    return {
      result: { error: 'INVALID_ARGUMENTS', message: 'Arguments are not valid JSON.' },
      isError: true,
    };
  }
  const parsed = TOOL_SCHEMAS[call.name].safeParse(raw);
  if (!parsed.success) {
    const issues = parsed.error.issues.map((i) => `${i.path.join('.') || '(root)'}: ${i.message}`);
    return { result: { error: 'INVALID_ARGUMENTS', message: issues.join('; ') }, isError: true };
  }
  await assertStillOwned(domain, runId); // never write after recovery took the ticket over
  const handler = TOOL_HANDLERS[call.name] as (
    c: ToolContext,
    a: unknown,
  ) => Promise<ToolResult> | ToolResult;
  return handler(ctx, parsed.data);
}

async function assertStillOwned(domain: DomainDeps, runId: string): Promise<void> {
  if (!(await isRunActive(domain.db, runId))) throw new RunNoLongerActiveError(runId);
}

async function loadTicketMessage(domain: DomainDeps, context: AgentRunContext): Promise<string> {
  const [row] = await domain.db
    .select({ subject: tickets.subject, body: tickets.body, customerName: customers.name })
    .from(tickets)
    .innerJoin(customers, eq(customers.id, tickets.customerId))
    .where(eq(tickets.id, context.ticketId));
  if (!row) throw new Error(`Ticket ${context.ticketId} not found`);
  return buildTicketMessage(row);
}
