import type { LlmClient, LlmMessage, LlmResponse } from '@/server/agent/llm';

type ScriptedCall = { name: string; args: Record<string, unknown> | string };
export type ScriptedTurn = ScriptedCall[] | Error;

/**
 * Deterministic stand-in for the model: each turn returns the scripted tool calls (or throws).
 * Records every request so tests can assert what the model was shown.
 */
export function scriptedLlm(turns: ScriptedTurn[]): LlmClient & { seen: LlmMessage[][] } {
  let turn = 0;
  const seen: LlmMessage[][] = [];
  return {
    model: 'fake-model',
    seen,
    async complete({ messages }): Promise<LlmResponse> {
      seen.push(structuredClone(messages));
      const scripted = turns[turn] ?? [];
      turn += 1;
      if (scripted instanceof Error) throw scripted;
      const toolCalls = scripted.map((call, i) => ({
        id: `call_${turn}_${i}`,
        name: call.name,
        arguments: typeof call.args === 'string' ? call.args : JSON.stringify(call.args),
      }));
      return {
        message: {
          role: 'assistant',
          content: null,
          tool_calls: toolCalls.map((c) => ({
            id: c.id,
            type: 'function',
            function: { name: c.name, arguments: c.arguments },
          })),
        },
        text: null,
        toolCalls,
        usage: { inputTokens: 100, outputTokens: 20 },
      };
    },
  };
}

/** The tool results the agent sent back to the model, parsed. */
export function toolResults(messages: LlmMessage[]): Record<string, unknown>[] {
  return messages
    .filter((m) => m.role === 'tool')
    .map((m) => JSON.parse(String(m.content)) as Record<string, unknown>);
}
