import { PaymentGatewayError } from './errors';

/*
 * Payment provider boundary (DESIGN.md §6).
 * This build uses a deterministic in-process fake, so the executor can call it inside the database
 * transaction. A real provider is called OUTSIDE the transaction in two stages with the same
 * idempotency key — documented in DESIGN.md §6; never hold a row lock across a network call.
 */
export interface RefundRequest {
  /** Always the action id: retries of the same action can never create a second refund. */
  idempotencyKey: string;
  orderId: number;
  amountCents: number;
}

export interface RefundReceipt {
  reference: string;
}

export interface PaymentGateway {
  refund(request: RefundRequest): Promise<RefundReceipt>;
}

export function createFakePaymentGateway(options: { forceFail?: boolean } = {}): PaymentGateway {
  return {
    async refund({ idempotencyKey, amountCents }) {
      if (options.forceFail)
        throw new PaymentGatewayError('Payment provider unavailable (simulated)');
      if (!Number.isInteger(amountCents) || amountCents <= 0) {
        throw new PaymentGatewayError('Refund amount must be a positive integer number of cents');
      }
      // Deterministic reference: the same idempotency key always yields the same receipt.
      return { reference: `fake_re_${idempotencyKey}` };
    },
  };
}
