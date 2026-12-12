/** Raised when code attempts a state change the action state machine forbids. A programming error. */
export class InvalidTransitionError extends Error {
  constructor(
    readonly from: string,
    readonly to: string,
  ) {
    super(`Illegal action transition: ${from} → ${to}`);
    this.name = 'InvalidTransitionError';
  }
}

/** The payment provider refused or failed. Execution is rolled back and the action is marked failed. */
export class PaymentGatewayError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'PaymentGatewayError';
  }
}
