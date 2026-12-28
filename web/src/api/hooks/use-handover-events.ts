import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ApiClientError, apiFetch, createIdempotencyKey } from '@/lib/api';
import { queryKeys } from '../query-keys';

export type HandoverKind = 'PHO' | 'FHO';
export type HandoverStatus = 'PENDING_OWNER' | 'CONFIRMED' | 'REJECTED';

export interface HandoverEventView {
  id: string;
  contractId: string;
  kind: HandoverKind;
  eventDate: string;
  note: string | null;
  status: HandoverStatus;
  createdByUserId: string | null;
  createdAt: string;
  confirmedByUserId: string | null;
  confirmedAt: string | null;
  rejectionComment: string | null;
}

export interface CreateHandoverEventInput {
  kind: HandoverKind;
  eventDate: string;
  note?: string;
}

export interface DecideHandoverEventInput {
  eventId: string;
  decision: 'APPROVE' | 'REJECT';
  comment?: string;
}

export function useHandoverEvents(contractId: string, options?: { enabled?: boolean }) {
  return useQuery({
    queryKey: queryKeys.contracts.handoverEvents(contractId),
    queryFn: () => apiFetch<HandoverEventView[]>(`/api/v1/contracts/${contractId}/handover-events`),
    enabled: (options?.enabled ?? true) && contractId.length > 0,
    retry: false,
  });
}

export function useCreateHandoverEvent(
  contractId: string,
  options?: {
    onSuccess?: (created: HandoverEventView) => void | Promise<void>;
    onError?: (error: Error) => void | Promise<void>;
  },
) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (input: CreateHandoverEventInput) =>
      apiFetch<HandoverEventView>(`/api/v1/contracts/${contractId}/handover-events`, {
        method: 'POST',
        headers: { 'Idempotency-Key': createIdempotencyKey('handover-event') },
        body: input,
      }),
    onSuccess: async (created) => {
      await options?.onSuccess?.(created);
      await Promise.all([
        queryClient.invalidateQueries({
          queryKey: queryKeys.contracts.handoverEvents(contractId),
        }),
        queryClient.invalidateQueries({ queryKey: queryKeys.portal.pendingHandoversAll() }),
      ]);
    },
    onError: async (error) => {
      await options?.onError?.(error);
    },
  });
}

export function useDecideHandoverEvent(
  contractId: string,
  options?: {
    onSuccess?: (updated: HandoverEventView) => void | Promise<void>;
    onError?: (error: Error) => void | Promise<void>;
  },
) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (input: DecideHandoverEventInput) =>
      apiFetch<HandoverEventView>(`/api/v1/handover-events/${input.eventId}/owner-decision`, {
        method: 'POST',
        headers: { 'Idempotency-Key': createIdempotencyKey('handover-decision') },
        body: {
          decision: input.decision,
          ...(input.comment ? { comment: input.comment } : {}),
        },
      }),
    onSuccess: async (updated) => {
      await options?.onSuccess?.(updated);
      await Promise.all([
        queryClient.invalidateQueries({
          queryKey: queryKeys.contracts.handoverEvents(contractId),
        }),
        queryClient.invalidateQueries({ queryKey: queryKeys.portal.pendingHandoversAll() }),
      ]);
    },
    onError: async (error) => {
      if (
        error instanceof ApiClientError &&
        (error.code === 'HANDOVER_ALREADY_CONFIRMED' ||
          error.code === 'HANDOVER_STATE_CONFLICT' ||
          error.code === 'HANDOVER_SEQUENCE_INVALID')
      ) {
        await queryClient.invalidateQueries({
          queryKey: queryKeys.contracts.handoverEvents(contractId),
        });
      }
      await options?.onError?.(error);
    },
  });
}
