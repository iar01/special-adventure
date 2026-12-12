import pino, { type Logger } from 'pino';
import { getEnv } from '@/server/env';

/*
 * Structured JSON logs. Customer PII and message bodies are redacted at the logger,
 * so a careless log call cannot leak them.
 */
let rootLogger: Logger | undefined;

export function getLogger(): Logger {
  rootLogger ??= pino({
    level: getEnv().LOG_LEVEL,
    base: { service: 'support-console' },
    redact: {
      paths: ['*.email', '*.body', '*.customerReply', '*.cookie', '*.authorization', '*.apiKey'],
      censor: '[redacted]',
    },
  });
  return rootLogger;
}
