import type { DomainDeps } from '@/server/domain/deps';
import { getEnv } from '@/server/env';
import { createOpenAiCompatibleClient } from './llm';
import { createLlmAgentRunner } from './runner';
import type { AgentRunner } from './types';
import { createUnconfiguredAgentRunner } from './unconfigured-runner';

/** Picks the agent implementation from configuration. No key → fail closed (every ticket to a human). */
export function createAgentRunner(domain: DomainDeps): {
  runner: AgentRunner;
  mode: 'llm' | 'unconfigured';
} {
  const env = getEnv();
  if (!env.LLM_API_KEY || !env.LLM_MODEL) {
    return { runner: createUnconfiguredAgentRunner(domain), mode: 'unconfigured' };
  }
  const llm = createOpenAiCompatibleClient({
    baseURL: env.LLM_BASE_URL,
    apiKey: env.LLM_API_KEY,
    model: env.LLM_MODEL,
    reasoningEffort: env.LLM_REASONING_EFFORT,
    minIntervalMs: env.LLM_MIN_INTERVAL_MS,
  });
  return { runner: createLlmAgentRunner(domain, llm), mode: 'llm' };
}
