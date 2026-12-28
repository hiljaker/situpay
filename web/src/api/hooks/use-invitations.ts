import { useMutation, useQuery } from '@tanstack/react-query';
import { apiFetch } from '@/lib/api';
import { queryKeys } from '../query-keys';

export interface InvitationPreview {
  emailMasked: string;
  role: 'OWNER_REVIEWER' | 'OWNER_VIEWER';
  expiresAt: string;
  project: { name: string; code: string };
  contractorOrg: { name: string };
  ownerOrg: { name: string };
}

export interface AcceptInvitationInput {
  token: string;
  name: string;
  password: string;
}

export function useInvitationPreview(token: string) {
  return useQuery({
    queryKey: queryKeys.invitations.preview(token),
    queryFn: () => apiFetch<InvitationPreview>(`/api/v1/invitations/${token}/preview`),
    enabled: token.length > 0,
    retry: false,
  });
}

export function useAcceptInvitation(options?: {
  onSuccess?: () => void | Promise<void>;
  onError?: (error: Error) => void | Promise<void>;
}) {
  return useMutation({
    mutationFn: (input: AcceptInvitationInput) =>
      apiFetch('/api/v1/invitations/accept', {
        method: 'POST',
        body: { token: input.token, name: input.name, password: input.password },
      }),
    onSuccess: async () => {
      await options?.onSuccess?.();
    },
    onError: async (error) => {
      await options?.onError?.(error);
    },
  });
}
