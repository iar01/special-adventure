'use client';

import { useLiveStatus } from './LiveEventsProvider';

/** While the live stream is up, polling is only a safety net; when it is down, polling is the update path. */
export const POLL_FALLBACK_MS = 3_000;
export const POLL_WHEN_LIVE_MS = 30_000;

export function useLivePollInterval(): number {
  return useLiveStatus() === 'live' ? POLL_WHEN_LIVE_MS : POLL_FALLBACK_MS;
}
