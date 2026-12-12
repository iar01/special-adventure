'use client';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api, queryKeys } from '@/lib/api-client';

export function useSession() {
  return useQuery({ queryKey: queryKeys.session, queryFn: api.session, staleTime: Infinity });
}

export function useSetReviewer() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (name: string) => api.setReviewer(name),
    onSuccess: (session) => client.setQueryData(queryKeys.session, session),
  });
}

export function useClearReviewer() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: api.clearReviewer,
    onSuccess: (session) => client.setQueryData(queryKeys.session, session),
  });
}
