import type { Database } from '@/server/db/client';
import type { PaymentGateway } from './payments';
import type { PolicyConfig } from './types';

/** Everything domain services need, injected — production wiring and tests build this differently. */
export interface DomainDeps {
  db: Database;
  gateway: PaymentGateway;
  policy: PolicyConfig;
  now: () => Date;
}
