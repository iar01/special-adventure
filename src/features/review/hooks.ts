'use client';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useLivePollInterval } from '@/features/live/hooks';
import { api, queryKeys } from '@/lib/api-client';

/** Live-pushed via SSE; polling is the fallback so a second reviewer always sees decisions made elsewhere. */
export function useTicket(ticketId: string) {
  const refetchInterval = useLivePollInterval();
  return useQuery({
    queryKey: queryKeys.ticket(ticketId),
    queryFn: () => api.ticket(ticketId),
    refetchInterval,
  });
}

/** After ANY decision attempt (success or conflict) the screen reloads the truth from the server. */
function useRefreshAfter(ticketId: string) {
  const client = useQueryClient();
  return () =>
    Promise.all([
      client.invalidateQueries({ queryKey: queryKeys.ticket(ticketId) }),
      client.invalidateQueries({ queryKey: queryKeys.queueAll }),
    ]);
}

export function useApprove(ticketId: string) {
  const refresh = useRefreshAfter(ticketId);
  return useMutation({
    mutationFn: (input: { actionId: string; expectedVersion: number }) =>
      api.approve(input.actionId, { expectedVersion: input.expectedVersion }),
    onSettled: refresh,
  });
}

export function useReject(ticketId: string) {
  const refresh = useRefreshAfter(ticketId);
  return useMutation({
    mutationFn: (input: { actionId: string; expectedVersion: number; note: string }) =>
      api.reject(input.actionId, { expectedVersion: input.expectedVersion, note: input.note }),
    onSettled: refresh,
  });
}

export function useRerun(ticketId: string) {
  const refresh = useRefreshAfter(ticketId);
  return useMutation({ mutationFn: () => api.rerun(ticketId), onSettled: refresh });
}
