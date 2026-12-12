'use client';

import { useQueryClient } from '@tanstack/react-query';
import { createContext, useContext, useEffect, useState, type ReactNode } from 'react';
import { queryKeys } from '@/lib/api-client';
import { connectLiveEvents, type LiveStatus } from '@/lib/live-events';

const LiveStatusContext = createContext<LiveStatus>('offline');

/** Coalesces bursts (an agent run writes several rows per second) into one refetch per ticket. */
const FLUSH_MS = 150;

/**
 * Subscribes once per tab to server-pushed "ticket changed" events and invalidates the matching
 * queries. Data still comes from the normal API; polling remains as the fallback (see useLivePollInterval).
 */
export function LiveEventsProvider({ children }: { children: ReactNode }) {
  const client = useQueryClient();
  const [status, setStatus] = useState<LiveStatus>('connecting');

  useEffect(() => {
    const pending = new Set<string>();
    let resyncAll = false;
    let timer: ReturnType<typeof setTimeout> | null = null;

    const flush = () => {
      timer = null;
      if (resyncAll) {
        resyncAll = false;
        pending.clear();
        void client.invalidateQueries();
        return;
      }
      for (const ticketId of pending) void client.invalidateQueries({ queryKey: queryKeys.ticket(ticketId) });
      pending.clear();
      void client.invalidateQueries({ queryKey: queryKeys.queueAll });
    };

    const close = connectLiveEvents({
      onStatus: setStatus,
      onEvent: (event) => {
        if (event.type === 'resync') resyncAll = true;
        else pending.add(event.ticketId);
        timer ??= setTimeout(flush, FLUSH_MS);
      },
    });
    return () => {
      close();
      if (timer) clearTimeout(timer);
    };
  }, [client]);

  return <LiveStatusContext.Provider value={status}>{children}</LiveStatusContext.Provider>;
}

export function useLiveStatus(): LiveStatus {
  return useContext(LiveStatusContext);
}
