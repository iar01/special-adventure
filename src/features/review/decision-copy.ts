import type { ActionDto, CustomerDto } from '@/lib/api-types';
import { ApiClientError } from '@/lib/api-client';
import type { Tone } from '@/lib/labels';
import { formatCents } from '@/lib/money';

/** The exact consequence of approving, spelled out in the confirmation dialog. */
export function describeConsequence(action: ActionDto, customer: CustomerDto): string {
  const order = action.orderId !== null ? `order #${action.orderId}` : 'this order';
  const amount = action.amountCents !== null ? formatCents(action.amountCents) : null;
  switch (action.type) {
    case 'REFUND':
      return `Refund ${amount ?? 'the remaining amount'} to ${customer.name} for ${order}. This moves money and cannot be undone.`;
    case 'CANCEL':
      return `Cancel ${order} for ${customer.name}${amount ? ` and return ${amount}` : ''}. This cannot be undone.`;
    case 'REPLACEMENT':
      return `Send ${customer.name} a replacement for ${order}.`;
    case 'ESCALATE':
      return 'Close this escalation as handled. No automatic action is taken.';
  }
}

export interface Notice {
  tone: Tone;
  text: string;
}

/** Turns a failed decision into an honest message — the server's reason, never a generic error. */
export function noticeForError(error: unknown): Notice {
  if (!(error instanceof ApiClientError)) return { tone: 'danger', text: 'Something went wrong. The screen has been refreshed.' };
  switch (error.status) {
    case 409:
      return { tone: 'warning', text: `${error.message}. Nothing was executed by you; the screen now shows the latest state.` };
    case 422:
      return { tone: 'danger', text: `Not executed: ${error.message}` };
    case 502:
      return { tone: 'danger', text: `Not executed: ${error.message}` };
    case 401:
      return { tone: 'warning', text: 'Enter your reviewer name (top right) before deciding.' };
    default:
      return { tone: 'danger', text: error.message };
  }
}
