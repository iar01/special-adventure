import OpenAI from 'openai';
import type {
  ChatCompletionMessageParam,
  ChatCompletionTool,
} from 'openai/resources/chat/completions';
import { RetryableError } from '@/server/jobs/errors';

/*
 * The only module that talks to an LLM. Uses the official OpenAI SDK against any OpenAI-compatible
 * Chat Completions endpoint (Gemini, Groq, OpenAI, local) — the provider is configuration.
 */
export type LlmMessage = ChatCompletionMessageParam;
export type LlmTool = ChatCompletionTool;

export interface LlmToolCall {
  id: string;
  name: string;
  /** Raw JSON string exactly as the model produced it — validated by the tool layer. */
  arguments: string;
}

export interface LlmResponse {
  /** The assistant message to append to the history verbatim (keeps provider extras, e.g. thought signatures). */
  message: LlmMessage;
  text: string | null;
  toolCalls: LlmToolCall[];
  usage: { inputTokens: number; outputTokens: number };
}

export interface LlmClient {
  readonly model: string;
  complete(request: {
    messages: LlmMessage[];
    tools: LlmTool[];
    signal: AbortSignal;
  }): Promise<LlmResponse>;
}

const RETRYABLE_STATUSES = new Set([408, 409, 429]);

export function createOpenAiCompatibleClient(config: {
  baseURL: string;
  apiKey: string;
  model: string;
  reasoningEffort?: 'none' | 'low' | 'medium' | 'high';
}): LlmClient {
  const client = new OpenAI({
    apiKey: config.apiKey,
    baseURL: config.baseURL,
    // Reasoning models can take tens of seconds per turn; the run deadline still bounds the total.
    timeout: 45_000,
    // One quick retry (honouring Retry-After); longer outages go back to the job queue.
    maxRetries: 1,
  });

  return {
    model: config.model,
    async complete({ messages, tools, signal }) {
      try {
        const completion = await client.chat.completions.create(
          {
            model: config.model,
            messages,
            tools,
            tool_choice: 'auto',
            temperature: 0,
            ...(config.reasoningEffort ? { reasoning_effort: config.reasoningEffort } : {}),
          },
          { signal },
        );
        const choice = completion.choices[0];
        if (!choice) throw new Error('LLM returned no choices');
        const toolCalls: LlmToolCall[] = (choice.message.tool_calls ?? []).flatMap((call) =>
          call.type === 'function'
            ? [{ id: call.id, name: call.function.name, arguments: call.function.arguments }]
            : [],
        );
        return {
          message: choice.message as LlmMessage,
          text: choice.message.content ?? null,
          toolCalls,
          usage: {
            inputTokens: completion.usage?.prompt_tokens ?? 0,
            outputTokens: completion.usage?.completion_tokens ?? 0,
          },
        };
      } catch (error) {
        throw classifyLlmError(error);
      }
    },
  };
}

/** Rate limits, timeouts, 5xx and network failures are transient → the job is retried. */
function classifyLlmError(error: unknown): unknown {
  if (error instanceof OpenAI.APIConnectionError) {
    return new RetryableError('LLM connection failed', { cause: error });
  }
  if (error instanceof OpenAI.APIError) {
    const status = error.status ?? 0;
    if (RETRYABLE_STATUSES.has(status) || status >= 500) {
      return new RetryableError(`LLM returned ${status}`, { cause: error });
    }
    // Other 4xx (bad key, bad model, bad request) will not fix themselves: fail → escalate.
    return new Error(`LLM request rejected (${status}): ${error.message}`);
  }
  return error;
}
