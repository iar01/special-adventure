'use client';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api, queryKeys } from '@/lib/api-client';
import type { CreateTicketInput } from '@/lib/schemas';

export function useCustomers() {
  return useQuery({ queryKey: queryKeys.customers, queryFn: api.customers, staleTime: 60_000 });
}

export function useCreateTicket() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (input: CreateTicketInput) => api.createTicket(input),
    onSuccess: () => client.invalidateQueries({ queryKey: queryKeys.queueAll }),
  });
}
