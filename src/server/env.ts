import { z } from 'zod';

/**
 * Single source of truth for configuration. Parsed once, validated at startup:
 * the app and the worker refuse to start with an invalid environment.
 * Error messages list variable NAMES only — values (secrets) are never echoed.
 */
const booleanFlag = z
  .enum(['true', 'false'])
  .default('false')
  .transform((value) => value === 'true');

const EnvSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  APP_ORIGIN: z.string().url().default('http://localhost:3000'),
  DATABASE_URL: z.string().url(),
  LOG_LEVEL: z.enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent']).default('info'),

  // LLM — any OpenAI-compatible Chat Completions endpoint (default: Google Gemini free tier).
  // Worker only. Without a key + model the agent is disabled and every ticket goes to a human.
  LLM_BASE_URL: z
    .string()
    .url()
    .default('https://generativelanguage.googleapis.com/v1beta/openai/'),
  LLM_MODEL: z.string().min(1).optional(),
  // Optional: limits "thinking" on reasoning models (Gemini supports none/low/medium/high).
  LLM_REASONING_EFFORT: z.enum(['none', 'low', 'medium', 'high']).optional(),
  LLM_API_KEY: z.string().min(1).optional(),
  // Minimum gap between model calls from one worker process (ms). Free tiers limit requests per minute:
  // e.g. 5000 ≈ 12 requests/min. 0 = no throttle.
  LLM_MIN_INTERVAL_MS: z.coerce.number().int().min(0).max(60_000).default(0),

  // Autonomy boundary (money in integer cents). 0 = every action needs a human.
  AUTO_REFUND_MAX_CENTS: z.coerce.number().int().min(0).default(5000),
  AUTO_CANCEL_MAX_CENTS: z.coerce.number().int().min(0).default(20000),
  REFUND_WINDOW_DAYS: z.coerce.number().int().positive().default(30),

  WORKER_CONCURRENCY: z.coerce.number().int().min(1).max(20).default(3),
  ENABLE_DEV_RESET: booleanFlag,
  PAYMENT_GATEWAY_FORCE_FAIL: booleanFlag,
});

export type Env = z.infer<typeof EnvSchema>;

/** `KEY=` in a .env file means "not set": drop empty values so defaults and optionals apply. */
function withoutEmptyValues(source: Record<string, string | undefined>): Record<string, string> {
  return Object.fromEntries(
    Object.entries(source).filter((entry): entry is [string, string] => {
      const value = entry[1];
      return value !== undefined && value.trim() !== '';
    }),
  );
}

export function parseEnv(source: Record<string, string | undefined>): Env {
  const result = EnvSchema.safeParse(withoutEmptyValues(source));
  if (!result.success) {
    const problems = result.error.issues
      .map((issue) => `${issue.path.join('.') || '(root)'}: ${issue.message}`)
      .join('; ');
    throw new Error(`Invalid environment configuration — ${problems}`);
  }
  return result.data;
}

let cachedEnv: Env | undefined;

/** Lazily parsed so `next build` does not require runtime secrets. */
export function getEnv(): Env {
  cachedEnv ??= parseEnv(process.env);
  return cachedEnv;
}
