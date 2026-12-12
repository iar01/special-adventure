/*
 * Shared contract for live updates. The database publishes on this channel (migration 0002);
 * the web process relays it over SSE. Ids only: clients refetch through the normal API.
 */
export const TICKET_EVENTS_CHANNEL = 'ticket_events';

export type TicketEventKind = 'tickets' | 'actions' | 'agent_runs' | 'agent_steps';

export type TicketEvent =
  | { type: 'ticket'; ticketId: string; kind: TicketEventKind }
  /** The listener reconnected and may have missed events: clients should refetch everything. */
  | { type: 'resync' };

const KINDS: readonly string[] = ['tickets', 'actions', 'agent_runs', 'agent_steps'];
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Parses a NOTIFY payload; anything unexpected is dropped rather than forwarded. */
export function parseTicketNotification(payload: string | undefined): TicketEvent | null {
  if (!payload) return null;
  try {
    const value = JSON.parse(payload) as { ticketId?: unknown; kind?: unknown };
    if (typeof value.ticketId !== 'string' || !UUID.test(value.ticketId)) return null;
    if (typeof value.kind !== 'string' || !KINDS.includes(value.kind)) return null;
    return { type: 'ticket', ticketId: value.ticketId, kind: value.kind as TicketEventKind };
  } catch {
    return null;
  }
}
