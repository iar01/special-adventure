import { randomUUID } from 'node:crypto';
import { NextRequest } from 'next/server';
import { Client } from 'pg';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { GET as eventsRoute } from '@/app/api/events/route';
import { createTicketEventHub, getTicketEventHub } from '@/server/events/hub';
import { TICKET_EVENTS_CHANNEL, type TicketEvent } from '@/server/events/ticket-events';
import { createTestDb } from '../helpers/test-db';

/*
 * Live updates. The database publishes on commit (trigger + NOTIFY), one listener per web
 * process fans out, and the SSE route relays ids to browsers.
 */
const testDb = createTestDb();
const { pool } = testDb;
const url = process.env.TEST_DATABASE_URL as string;

beforeEach(() => testDb.reset());
afterAll(async () => {
  await getTicketEventHub().close();
  await testDb.close();
});

async function anyTicketId(): Promise<string> {
  const { rows } = await pool.query<{ id: string }>(
    'SELECT id FROM tickets ORDER BY created_at LIMIT 1',
  );
  return rows[0]!.id;
}

const touchTicket = (id: string) =>
  pool.query('UPDATE tickets SET updated_at = now() WHERE id = $1', [id]);
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

async function waitFor<T>(read: () => T | undefined, timeoutMs = 3_000): Promise<T> {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const value = read();
    if (value !== undefined) return value;
    if (Date.now() > deadline) throw new Error('timed out waiting for event');
    await sleep(20);
  }
}

describe('database publishes ticket events', () => {
  const received: { ticketId?: string; kind?: string; marker?: string }[] = [];
  const listener = new Client({ connectionString: url });

  beforeAll(async () => {
    await listener.connect();
    listener.on('notification', (m) => received.push(JSON.parse(m.payload ?? '{}')));
    await listener.query(`LISTEN ${TICKET_EVENTS_CHANNEL}`);
  });
  afterAll(() => listener.end());
  /*
   * The outer beforeEach re-seeds, and those inserts publish too — asynchronously. Notifications reach a
   * listener in commit order, so once our marker arrives every seed event has arrived: then clear.
   */
  beforeEach(async () => {
    const marker = randomUUID();
    await pool.query('SELECT pg_notify($1, $2)', [
      TICKET_EVENTS_CHANNEL,
      JSON.stringify({ marker }),
    ]);
    await waitFor(() => (received.some((e) => e.marker === marker) ? true : undefined));
    received.length = 0;
  });

  it('notifies with ids only after the transaction commits', async () => {
    const id = await anyTicketId();
    await touchTicket(id);
    const event = await waitFor(() => received.find((e) => e.ticketId === id));
    expect(event).toEqual({ ticketId: id, kind: 'tickets' });
  });

  it('publishes nothing when the transaction rolls back', async () => {
    const id = await anyTicketId();
    const conn = await pool.connect();
    try {
      await conn.query('BEGIN');
      await conn.query('UPDATE tickets SET updated_at = now() WHERE id = $1', [id]);
      await conn.query('ROLLBACK');
    } finally {
      conn.release();
    }
    await sleep(300);
    expect(received.filter((e) => e.ticketId === id)).toHaveLength(0);
  });

  it('delivers identical events from one transaction once', async () => {
    const id = await anyTicketId();
    const conn = await pool.connect();
    try {
      await conn.query('BEGIN');
      for (let i = 0; i < 5; i++)
        await conn.query('UPDATE tickets SET updated_at = now() WHERE id = $1', [id]);
      await conn.query('COMMIT');
    } finally {
      conn.release();
    }
    await waitFor(() => received.find((e) => e.ticketId === id));
    await sleep(200);
    expect(received.filter((e) => e.ticketId === id)).toHaveLength(1);
  });
});

describe('event hub', () => {
  it('fans one LISTEN connection out to every subscriber', async () => {
    const hub = createTicketEventHub(url);
    try {
      await hub.ready();
      const a: TicketEvent[] = [];
      const b: TicketEvent[] = [];
      hub.subscribe((e) => a.push(e));
      const unsubscribeB = hub.subscribe((e) => b.push(e));
      expect(hub.subscriberCount()).toBe(2);

      const id = await anyTicketId();
      await touchTicket(id);
      await waitFor(() => (a.length && b.length ? true : undefined));
      expect(a[0]).toEqual({ type: 'ticket', ticketId: id, kind: 'tickets' });

      unsubscribeB?.();
      expect(hub.subscriberCount()).toBe(1);
    } finally {
      await hub.close();
    }
  });

  it('refuses subscribers beyond capacity', async () => {
    const hub = createTicketEventHub(url, { maxSubscribers: 1 });
    try {
      expect(hub.subscribe(() => {})).not.toBeNull();
      expect(hub.subscribe(() => {})).toBeNull();
    } finally {
      await hub.close();
    }
  });

  it('reconnects after losing its connection and tells clients to resync', async () => {
    const hub = createTicketEventHub(url, { minBackoffMs: 50 });
    try {
      await hub.ready();
      const events: TicketEvent[] = [];
      hub.subscribe((e) => events.push(e));

      await pool.query(
        `SELECT pg_terminate_backend(pid) FROM pg_stat_activity
         WHERE datname = current_database() AND query = 'LISTEN ${TICKET_EVENTS_CHANNEL}' AND pid <> pg_backend_pid()`,
      );
      await waitFor(() => events.find((e) => e.type === 'resync'), 5_000);

      const id = await anyTicketId();
      await touchTicket(id);
      await waitFor(() => events.find((e) => e.type === 'ticket' && e.ticketId === id));
    } finally {
      await hub.close();
    }
  });
});

describe('GET /api/events', () => {
  it('streams a ticket change to a connected client', async () => {
    const abort = new AbortController();
    const response = await eventsRoute(
      new NextRequest('http://localhost:3000/api/events', { signal: abort.signal }),
      {
        params: Promise.resolve({}),
      },
    );
    expect(response.status).toBe(200);
    expect(response.headers.get('content-type')).toContain('text/event-stream');
    expect(response.headers.get('cache-control')).toContain('no-transform');

    const reader = response.body!.getReader();
    const decoder = new TextDecoder();
    let text = '';
    const readUntil = async (needle: string) => {
      const deadline = Date.now() + 3_000;
      while (!text.includes(needle)) {
        if (Date.now() > deadline) throw new Error(`stream never contained ${needle}`);
        const { value, done } = await reader.read();
        if (done) throw new Error('stream ended');
        text += decoder.decode(value);
      }
    };

    try {
      await readUntil('event: ready');
      const id = await anyTicketId();
      await touchTicket(id);
      await readUntil(id);
      expect(text).toContain(
        `event: ticket\ndata: {"type":"ticket","ticketId":"${id}","kind":"tickets"}`,
      );
      // Ids only: no customer text ever travels on this stream.
      expect(text).not.toMatch(/body|email|subject/);
    } finally {
      abort.abort();
      await reader.cancel().catch(() => undefined);
    }
    expect(getTicketEventHub().subscriberCount()).toBe(0);
  });
});
