import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { apiFetch } from '@/lib/api';
import { queryKeys } from '../query-keys';

export interface OrganizationMember {
  id: string;
  user: { id: string; email: string; name: string };
  roles: string[];
  createdAt: string;
}

export function useOrganizationMembers(options?: { enabled?: boolean }) {
  return useQuery({
    queryKey: queryKeys.organization.members(),
    queryFn: () => apiFetch<OrganizationMember[]>('/api/v1/organizations/current/members'),
    enabled: options?.enabled ?? true,
    retry: false,
  });
}

export function useUpdateMemberRoles(options?: {
  onSuccess?: () => void | Promise<void>;
  onError?: (error: Error) => void | Promise<void>;
}) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (input: { memberId: string; roles: string[] }) =>
      apiFetch(`/api/v1/members/${input.memberId}/roles`, {
        method: 'PATCH',
        body: { roles: input.roles },
      }),
    onSuccess: async () => {
      await options?.onSuccess?.();
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: queryKeys.organization.members() }),
        queryClient.invalidateQueries({ queryKey: queryKeys.me() }),
      ]);
    },
    onError: async (error) => {
      await options?.onError?.(error);
    },
  });
}

export function useRemoveMember(options?: {
  onSuccess?: () => void | Promise<void>;
  onError?: (error: Error) => void | Promise<void>;
}) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (memberId: string) => apiFetch(`/api/v1/members/${memberId}`, { method: 'DELETE' }),
    onSuccess: async () => {
      await options?.onSuccess?.();
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: queryKeys.organization.members() }),
        queryClient.invalidateQueries({ queryKey: queryKeys.me() }),
      ]);
    },
    onError: async (error) => {
      await options?.onError?.(error);
    },
  });
}
