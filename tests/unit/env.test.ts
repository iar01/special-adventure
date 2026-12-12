import { describe, expect, it } from 'vitest';
import { parseEnv } from '@/server/env';

const valid = { DATABASE_URL: 'postgres://support:support@localhost:5432/support' };

describe('parseEnv', () => {
  it('applies safe defaults', () => {
    const env = parseEnv(valid);
    expect(env.AUTO_REFUND_MAX_CENTS).toBe(5000);
    expect(env.AUTO_CANCEL_MAX_CENTS).toBe(20000);
    expect(env.ENABLE_DEV_RESET).toBe(false);
    expect(env.PAYMENT_GATEWAY_FORCE_FAIL).toBe(false);
  });

  it('coerces numeric and boolean strings', () => {
    const env = parseEnv({ ...valid, AUTO_REFUND_MAX_CENTS: '0', ENABLE_DEV_RESET: 'true' });
    expect(env.AUTO_REFUND_MAX_CENTS).toBe(0);
    expect(env.ENABLE_DEV_RESET).toBe(true);
  });

  it('treats empty values (KEY=) as not set', () => {
    const env = parseEnv({ ...valid, LLM_MODEL: '', LLM_API_KEY: '  ', LOG_LEVEL: '' });
    expect(env.LLM_MODEL).toBeUndefined();
    expect(env.LLM_API_KEY).toBeUndefined();
    expect(env.LOG_LEVEL).toBe('info');
  });

  it('rejects an invalid configuration without echoing secret values', () => {
    const secret = 'sk-very-secret-value';
    expect(() =>
      parseEnv({ DATABASE_URL: 'not a url', LLM_API_KEY: secret, AUTO_REFUND_MAX_CENTS: '-1' }),
    ).toThrowError(/DATABASE_URL/);
    try {
      parseEnv({ DATABASE_URL: secret });
    } catch (error) {
      expect(String(error)).not.toContain(secret);
    }
  });
});
