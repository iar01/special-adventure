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
  /** Spaces calls out so a free-tier requests-per-minute limit is not hit in the first place. */
  minIntervalMs?: number;
}): LlmClient {
  const gate = createRateGate(config.minIntervalMs ?? 0);
  const client = new OpenAI({
    apiKey: config.apiKey,
    baseURL: config.baseURL,
    // Reasoning models can take tens of seconds per turn; the run deadline still bounds the total.
    timeout: 45_000,
    // Retries honour the provider's Retry-After; longer outages go back to the job queue.
    maxRetries: 2,
  });

  return {
    model: config.model,
    async complete({ messages, tools, signal }) {
      try {
        await gate(signal);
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

/**
 * Process-wide pacing: each caller gets the next free slot at least `minIntervalMs` after the previous
 * one, so concurrent runs share one request budget instead of bursting into 429s. Abortable.
 */
export function createRateGate(
  minIntervalMs: number,
  now: () => number = Date.now,
): (signal?: AbortSignal) => Promise<void> {
  let nextSlot = 0;
  return (signal) => {
    if (minIntervalMs <= 0) return Promise.resolve();
    const start = Math.max(now(), nextSlot);
    nextSlot = start + minIntervalMs;
    const wait = start - now();
    if (wait <= 0) return Promise.resolve();
    return new Promise<void>((resolve, reject) => {
      if (signal?.aborted) {
        reject(signal.reason instanceof Error ? signal.reason : new Error('aborted'));
        return;
      }
      const timer = setTimeout(resolve, wait);
      signal?.addEventListener(
        'abort',
        () => {
          clearTimeout(timer);
          reject(signal.reason instanceof Error ? signal.reason : new Error('aborted'));
        },
        { once: true },
      );
    });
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
