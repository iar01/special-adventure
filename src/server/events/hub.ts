import { Client } from 'pg';
import { getEnv } from '@/server/env';
import { getLogger } from '@/server/logger';
import { parseTicketNotification, TICKET_EVENTS_CHANNEL, type TicketEvent } from './ticket-events';

type Listener = (event: TicketEvent) => void;

export interface TicketEventHub {
  /** Returns an unsubscribe function, or null when the hub is at capacity. */
  subscribe(listener: Listener): (() => void) | null;
  /** Resolves once the LISTEN connection is up (rejects if the first attempt fails). */
  ready(): Promise<void>;
  subscriberCount(): number;
  close(): Promise<void>;
}

export interface HubOptions {
  maxSubscribers?: number;
  /** Reconnect backoff bounds in ms. */
  minBackoffMs?: number;
  maxBackoffMs?: number;
}

/**
 * Pub/sub fan-out: ONE dedicated LISTEN connection per web process, shared by every SSE client.
 * (A pooled connection cannot be used: LISTEN is bound to the session.) If the connection drops it
 * reconnects with exponential backoff and broadcasts `resync`, because notifications sent while it
 * was down are lost — Postgres does not queue them for absent listeners.
 */
export function createTicketEventHub(connectionString: string, options: HubOptions = {}): TicketEventHub {
  const { maxSubscribers = 500, minBackoffMs = 500, maxBackoffMs = 15_000 } = options;
  const listeners = new Set<Listener>();
  let client: Client | null = null;
  let connecting: Promise<void> | null = null;
  let backoff = minBackoffMs;
  let reconnectTimer: NodeJS.Timeout | null = null;
  let closed = false;
  let hasConnectedBefore = false;

  const broadcast = (event: TicketEvent) => {
    for (const listener of listeners) {
      try {
        listener(event);
      } catch (error) {
        getLogger().warn({ err: error }, 'ticket event listener failed');
      }
    }
  };

  const scheduleReconnect = () => {
    if (closed || reconnectTimer) return;
    reconnectTimer = setTimeout(() => {
      reconnectTimer = null;
      connect().catch(() => undefined);
    }, backoff);
    backoff = Math.min(backoff * 2, maxBackoffMs);
  };

  const connect = (): Promise<void> => {
    connecting ??= (async () => {
      const next = new Client({ connectionString });
      next.on('notification', (message) => {
        if (message.channel !== TICKET_EVENTS_CHANNEL) return;
        const event = parseTicketNotification(message.payload);
        if (event) broadcast(event);
      });
      next.on('error', (error) => {
        getLogger().warn({ err: error }, 'ticket event listener connection lost');
        if (client === next) client = null;
        next.end().catch(() => undefined);
        scheduleReconnect();
      });
      try {
        await next.connect();
        await next.query(`LISTEN ${TICKET_EVENTS_CHANNEL}`);
      } catch (error) {
        await next.end().catch(() => undefined);
        scheduleReconnect();
        throw error;
      }
      if (closed) {
        await next.end().catch(() => undefined);
        return;
      }
      client = next;
      backoff = minBackoffMs;
      if (hasConnectedBefore) broadcast({ type: 'resync' });
      hasConnectedBefore = true;
    })().finally(() => {
      connecting = null;
    });
    return connecting;
  };

  return {
    subscribe(listener) {
      if (listeners.size >= maxSubscribers) return null;
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    ready() {
      return client ? Promise.resolve() : connect();
    },
    subscriberCount: () => listeners.size,
    async close() {
      closed = true;
      if (reconnectTimer) clearTimeout(reconnectTimer);
      listeners.clear();
      await connecting?.catch(() => undefined);
      await client?.end().catch(() => undefined);
      client = null;
    },
  };
}

// Cached on globalThis so dev hot-reload does not open a new LISTEN connection on every change.
const globals = globalThis as typeof globalThis & { __ticketEventHub?: TicketEventHub };

export function getTicketEventHub(): TicketEventHub {
  globals.__ticketEventHub ??= createTicketEventHub(getEnv().DATABASE_URL);
  return globals.__ticketEventHub;
}
