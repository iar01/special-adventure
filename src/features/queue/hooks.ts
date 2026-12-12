'use client';

import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { useLivePollInterval } from '@/features/live/hooks';
import { api, queryKeys } from '@/lib/api-client';
import type { QueueView } from '@/lib/schemas';

export function useQueue(view: QueueView) {
  const refetchInterval = useLivePollInterval();
  return useQuery({
    queryKey: queryKeys.queue(view),
    queryFn: () => api.queue(view),
    refetchInterval,
    placeholderData: keepPreviousData,
  });
}
