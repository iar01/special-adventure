import { NextResponse } from 'next/server';
import { getTicketEventHub } from '@/server/events/hub';
import { formatSse, SSE_HEARTBEAT_MS, SSE_RETRY_MS } from '@/server/events/sse';
import type { TicketEvent } from '@/server/events/ticket-events';
import { apiRoute } from '@/server/http/api-route';
import { ApiError } from '@/server/http/errors';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

/*
 * Server-Sent Events: pushes "ticket X changed" to every open dashboard. Carries ids only — the client
 * refetches through the normal API, so this stream never exposes data the API would not.
 */
export const GET = apiRoute({}, async (request) => {
  const hub = getTicketEventHub();
  try {
    await hub.ready();
  } catch {
    throw new ApiError(503, 'EVENTS_UNAVAILABLE', 'Live updates are temporarily unavailable.');
  }

  const encoder = new TextEncoder();
  let cleanup = () => {};

  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      const send = (chunk: string) => {
        try {
          controller.enqueue(encoder.encode(chunk));
        } catch {
          cleanup(); // stream already closed
        }
      };
      const unsubscribe = hub.subscribe((event: TicketEvent) => send(formatSse('ticket', event)));
      if (!unsubscribe) {
        send(formatSse('busy', {}));
        controller.close();
        return;
      }
      const heartbeat = setInterval(() => send(': ping\n\n'), SSE_HEARTBEAT_MS);
      cleanup = () => {
        clearInterval(heartbeat);
        unsubscribe();
        cleanup = () => {};
      };
      request.signal.addEventListener('abort', () => {
        cleanup();
        try {
          controller.close();
        } catch {
          // already closed
        }
      });
      send(`retry: ${SSE_RETRY_MS}\n\n`);
      send(formatSse('ready', {}));
    },
    cancel() {
      cleanup();
    },
  });

  return new NextResponse(stream, {
    headers: {
      'content-type': 'text/event-stream; charset=utf-8',
      // no-transform stops compression middleware from buffering the stream.
      'cache-control': 'no-cache, no-transform',
      connection: 'keep-alive',
      'x-accel-buffering': 'no',
    },
  });
});
