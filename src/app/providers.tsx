'use client';

import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { ThemeProvider } from 'next-themes';
import { useState, type ReactNode } from 'react';
import { LiveEventsProvider } from '@/features/live/LiveEventsProvider';

export function Providers({ children }: { children: ReactNode }) {
  const [client] = useState(
    () =>
      new QueryClient({
        defaultOptions: {
          // Operational data: always considered stale, refreshed on focus; decisions are never retried.
          queries: { staleTime: 0, refetchOnWindowFocus: true, retry: 1 },
          mutations: { retry: 0 },
        },
      }),
  );
  return (
    // Follows the OS setting until the reviewer picks one; no flash of the wrong theme on load.
    <ThemeProvider attribute="class" defaultTheme="system" enableSystem disableTransitionOnChange>
      <QueryClientProvider client={client}>
        <LiveEventsProvider>{children}</LiveEventsProvider>
      </QueryClientProvider>
    </ThemeProvider>
  );
}
