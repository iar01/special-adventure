/*
 * The ONLY place the browser opens the live-updates stream (ESLint forbids EventSource elsewhere in UI code).
 * The browser's EventSource reconnects by itself; this wrapper turns its events into typed callbacks.
 */
export type LiveStatus = 'connecting' | 'live' | 'offline';

export type LiveEvent = { type: 'ticket'; ticketId: string } | { type: 'resync' };

export interface LiveEventHandlers {
  onEvent: (event: LiveEvent) => void;
  onStatus: (status: LiveStatus) => void;
}

export const LIVE_EVENTS_PATH = '/api/events';

function parse(data: string): LiveEvent | null {
  try {
    const value = JSON.parse(data) as { type?: unknown; ticketId?: unknown };
    if (value.type === 'resync') return { type: 'resync' };
    if (value.type === 'ticket' && typeof value.ticketId === 'string') return { type: 'ticket', ticketId: value.ticketId };
  } catch {
    // ignore malformed frames
  }
  return null;
}

/** Opens the stream; returns a function that closes it. No-op where EventSource is unavailable. */
export function connectLiveEvents({ onEvent, onStatus }: LiveEventHandlers): () => void {
  if (typeof EventSource === 'undefined') {
    onStatus('offline');
    return () => {};
  }
  onStatus('connecting');
  const source = new EventSource(LIVE_EVENTS_PATH);
  let everReady = false;

  source.addEventListener('ready', () => {
    onStatus('live');
    // After a reconnect the server cannot replay what we missed: refetch everything once.
    if (everReady) onEvent({ type: 'resync' });
    everReady = true;
  });
  source.addEventListener('ticket', (message) => {
    const event = parse((message as MessageEvent<string>).data);
    if (event) onEvent(event);
  });
  source.addEventListener('busy', () => {
    // Server at capacity: stop and rely on polling instead of hammering it with reconnects.
    source.close();
    onStatus('offline');
  });
  source.onerror = () => onStatus(source.readyState === EventSource.CLOSED ? 'offline' : 'connecting');

  return () => source.close();
}
