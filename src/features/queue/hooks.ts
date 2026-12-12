'use client';

import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { api, queryKeys } from '@/lib/api-client';
import type { QueueView } from '@/lib/schemas';

export const QUEUE_REFRESH_MS = 3_000;

export function useQueue(view: QueueView) {
  return useQuery({
    queryKey: queryKeys.queue(view),
    queryFn: () => api.queue(view),
    refetchInterval: QUEUE_REFRESH_MS,
    placeholderData: keepPreviousData,
  });
}
