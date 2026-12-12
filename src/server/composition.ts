import { getDb } from '@/server/db/client';
import type { DomainDeps } from '@/server/domain/deps';
import { createFakePaymentGateway } from '@/server/domain/payments';
import { getEnv } from '@/server/env';

/*
 * Composition root: the one place where configuration is turned into dependencies.
 * Domain code never reads env itself; tests build DomainDeps directly.
 */
let domainDeps: DomainDeps | undefined;

export function getDomainDeps(): DomainDeps {
  if (!domainDeps) {
    const env = getEnv();
    domainDeps = {
      db: getDb(),
      gateway: createFakePaymentGateway({ forceFail: env.PAYMENT_GATEWAY_FORCE_FAIL }),
      policy: {
        autoRefundMaxCents: env.AUTO_REFUND_MAX_CENTS,
        autoCancelMaxCents: env.AUTO_CANCEL_MAX_CENTS,
        refundWindowDays: env.REFUND_WINDOW_DAYS,
      },
      now: () => new Date(),
    };
  }
  return domainDeps;
}
