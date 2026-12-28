import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { apiFetch } from '@/lib/api';
import { queryKeys } from '../query-keys';

export interface MeResponse {
  user: { id: string; email: string; name: string };
  organizations?: { id: string; name: string; type: string; roles: string[] }[];
  activeOrganization: { id: string; name: string; type: string; roles: string[] } | null;
}

export function useMe() {
  return useQuery({
    queryKey: queryKeys.me(),
    queryFn: () => apiFetch<MeResponse>('/api/v1/auth/me'),
    retry: false,
  });
}

export function useLogout(options?: { onSuccess?: () => void | Promise<void> }) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: () => apiFetch<void>('/api/v1/auth/logout', { method: 'POST' }),
    onSuccess: async () => {
      queryClient.clear();
      await options?.onSuccess?.();
    },
  });
}
