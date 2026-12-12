/** Keeps proxies and load balancers from closing an idle stream (most cut at 30–60s). */
export const SSE_HEARTBEAT_MS = 25_000;
/** Browser reconnect delay after the stream drops. */
export const SSE_RETRY_MS = 3_000;

export function formatSse(event: string, data: unknown): string {
  return `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`;
}
