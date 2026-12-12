import type {
  ApiErrorBody,
  CustomerDto,
  DecisionResponse,
  QueueResponse,
  SessionResponse,
  TicketDetailDto,
} from './api-types';
import type { ApproveInput, CreateTicketInput, QueueView, RejectInput } from './schemas';

/*
 * The ONLY place the browser calls the API (ESLint forbids `fetch` elsewhere in UI code).
 * Typed per endpoint; every failure becomes an ApiClientError carrying the server's code and message.
 */
export class ApiClientError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
    readonly details?: unknown,
  ) {
    super(message);
    this.name = 'ApiClientError';
  }
}

async function request<T>(method: 'GET' | 'POST' | 'DELETE', path: string, body?: unknown): Promise<T> {
  let response: Response;
  try {
    response = await fetch(path, {
      method,
      credentials: 'same-origin',
      cache: 'no-store',
      headers: body === undefined ? undefined : { 'content-type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  } catch {
    throw new ApiClientError(0, 'NETWORK_ERROR', 'Cannot reach the server. Check your connection.');
  }

  const text = await response.text();
  let data: unknown = null;
  if (text) {
    try {
      data = JSON.parse(text);
    } catch {
      throw new ApiClientError(response.status, 'INVALID_RESPONSE', 'The server sent an unreadable response.');
    }
  }
  if (!response.ok) {
    const error = (data ?? {}) as Partial<ApiErrorBody>;
    throw new ApiClientError(
      response.status,
      error.code ?? `HTTP_${response.status}`,
      error.message ?? 'Request failed',
      error.details,
    );
  }
  return data as T;
}

export const api = {
  queue: (view: QueueView) => request<QueueResponse>('GET', `/api/tickets?view=${encodeURIComponent(view)}`),
  ticket: (ticketId: string) => request<TicketDetailDto>('GET', `/api/tickets/${encodeURIComponent(ticketId)}`),
  createTicket: (input: CreateTicketInput) =>
    request<{ ticket: { id: string; status: string } }>('POST', '/api/tickets', input),
  rerun: (ticketId: string) => request<{ status: string }>('POST', `/api/tickets/${encodeURIComponent(ticketId)}/rerun`, {}),
  approve: (actionId: string, input: ApproveInput) =>
    request<DecisionResponse>('POST', `/api/actions/${encodeURIComponent(actionId)}/approve`, input),
  reject: (actionId: string, input: RejectInput) =>
    request<DecisionResponse>('POST', `/api/actions/${encodeURIComponent(actionId)}/reject`, input),
  customers: () => request<{ customers: CustomerDto[] }>('GET', '/api/customers'),
  session: () => request<SessionResponse>('GET', '/api/session'),
  setReviewer: (name: string) => request<SessionResponse>('POST', '/api/session', { name }),
  clearReviewer: () => request<SessionResponse>('DELETE', '/api/session'),
};

export const queryKeys = {
  queue: (view: QueueView) => ['queue', view] as const,
  queueAll: ['queue'] as const,
  ticket: (ticketId: string) => ['ticket', ticketId] as const,
  customers: ['customers'] as const,
  session: ['session'] as const,
};
