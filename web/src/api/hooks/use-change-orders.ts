import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ApiClientError, apiFetch, createIdempotencyKey } from '@/lib/api';
import type { ChangeOrder, ChangeOrderLinePayload, VariationPreview } from '@/lib/change-orders';
import { queryKeys } from '../query-keys';

export interface CreateChangeOrderInput {
  title: string;
  reason: string;
  effectiveDate?: string;
}

export interface UpdateChangeOrderInput {
  title: string;
  reason: string;
  effectiveDate: string | null;
  lines: ChangeOrderLinePayload[];
}

export interface DecideChangeOrderInput {
  decision: 'APPROVE' | 'REQUEST_CHANGES' | 'REJECT';
  comment: string;
}

export interface SubmitChangeOrderResult {
  id: string;
  revisionNo: number;
}

type QueryOptions = { enabled?: boolean };

export function useChangeOrders(contractId: string, options?: QueryOptions) {
  return useQuery({
    queryKey: queryKeys.changeOrders.list(contractId),
    queryFn: () => apiFetch<ChangeOrder[]>(`/api/v1/contracts/${contractId}/change-orders`),
    enabled: (options?.enabled ?? true) && contractId.length > 0,
    retry: false,
  });
}

export function useChangeOrder(changeOrderId: string, options?: QueryOptions) {
  return useQuery({
    queryKey: queryKeys.changeOrders.detail(changeOrderId),
    queryFn: () => apiFetch<ChangeOrder>(`/api/v1/change-orders/${changeOrderId}`),
    enabled: (options?.enabled ?? true) && changeOrderId.length > 0,
    retry: false,
  });
}

export function useChangeOrderPreview(changeOrderId: string, options?: QueryOptions) {
  return useQuery({
    queryKey: queryKeys.changeOrders.preview(changeOrderId),
    queryFn: () => apiFetch<VariationPreview>(`/api/v1/change-orders/${changeOrderId}/preview`),
    enabled: (options?.enabled ?? true) && changeOrderId.length > 0,
    retry: false,
  });
}

export function useCreateChangeOrder(
  contractId: string,
  options?: {
    onSuccess?: (created: ChangeOrder) => void | Promise<void>;
    onError?: (error: Error) => void | Promise<void>;
  },
) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (input: CreateChangeOrderInput) =>
      apiFetch<ChangeOrder>(`/api/v1/contracts/${contractId}/change-orders`, {
        method: 'POST',
        body: {
          title: input.title,
          reason: input.reason,
          ...(input.effectiveDate ? { effectiveDate: input.effectiveDate } : {}),
        },
      }),
    onSuccess: async (created) => {
      await queryClient.invalidateQueries({
        queryKey: queryKeys.changeOrders.list(contractId),
      });
      await options?.onSuccess?.(created);
    },
    onError: async (error) => {
      await options?.onError?.(error);
    },
  });
}

export function useUpdateChangeOrder(
  changeOrderId: string,
  contractId: string,
  options?: {
    onSuccess?: (updated: ChangeOrder) => void | Promise<void>;
    onError?: (error: Error) => void | Promise<void>;
  },
) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (input: UpdateChangeOrderInput) =>
      apiFetch<ChangeOrder>(`/api/v1/change-orders/${changeOrderId}`, {
        method: 'PATCH',
        body: input,
      }),
    onSuccess: async (updated) => {
      queryClient.setQueryData(queryKeys.changeOrders.detail(changeOrderId), updated);
      await options?.onSuccess?.(updated);
      await Promise.all([
        queryClient.invalidateQueries({
          queryKey: queryKeys.changeOrders.detail(changeOrderId),
        }),
        queryClient.invalidateQueries({
          queryKey: queryKeys.changeOrders.preview(changeOrderId),
        }),
        queryClient.invalidateQueries({ queryKey: queryKeys.changeOrders.list(contractId) }),
      ]);
    },
    onError: async (error) => {
      await options?.onError?.(error);
    },
  });
}

export function useSubmitChangeOrder(
  changeOrderId: string,
  contractId: string,
  options?: {
    onSuccess?: (approval: SubmitChangeOrderResult) => void | Promise<void>;
    onError?: (error: Error) => void | Promise<void>;
  },
) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: () =>
      apiFetch<SubmitChangeOrderResult>(`/api/v1/change-orders/${changeOrderId}/submit`, {
        method: 'POST',
        headers: { 'Idempotency-Key': createIdempotencyKey('submit-co') },
      }),
    onSuccess: async (approval) => {
      await options?.onSuccess?.(approval);
      await Promise.all([
        queryClient.invalidateQueries({
          queryKey: queryKeys.changeOrders.detail(changeOrderId),
        }),
        queryClient.invalidateQueries({
          queryKey: queryKeys.changeOrders.preview(changeOrderId),
        }),
        queryClient.invalidateQueries({ queryKey: queryKeys.changeOrders.list(contractId) }),
        queryClient.invalidateQueries({ queryKey: queryKeys.approvals.pending() }),
      ]);
    },
    onError: async (error) => {
      await options?.onError?.(error);
    },
  });
}

export function useCancelChangeOrder(
  changeOrderId: string,
  contractId: string,
  options?: {
    onSuccess?: (cancelled: ChangeOrder) => void | Promise<void>;
    onError?: (error: Error) => void | Promise<void>;
  },
) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: () =>
      apiFetch<ChangeOrder>(`/api/v1/change-orders/${changeOrderId}/cancel`, {
        method: 'POST',
      }),
    onSuccess: async (cancelled) => {
      queryClient.setQueryData(queryKeys.changeOrders.detail(changeOrderId), cancelled);
      await options?.onSuccess?.(cancelled);
      await Promise.all([
        queryClient.invalidateQueries({
          queryKey: queryKeys.changeOrders.detail(changeOrderId),
        }),
        queryClient.invalidateQueries({
          queryKey: queryKeys.changeOrders.preview(changeOrderId),
        }),
        queryClient.invalidateQueries({ queryKey: queryKeys.changeOrders.list(contractId) }),
      ]);
    },
    onError: async (error) => {
      await options?.onError?.(error);
    },
  });
}

export function useOwnerDecideChangeOrder(
  changeOrderId: string,
  contractId: string,
  options?: {
    onSuccess?: (updated: ChangeOrder) => void | Promise<void>;
    onError?: (error: Error) => void | Promise<void>;
  },
) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (input: DecideChangeOrderInput) =>
      apiFetch<ChangeOrder>(`/api/v1/change-orders/${changeOrderId}/owner-decision`, {
        method: 'POST',
        headers: { 'Idempotency-Key': createIdempotencyKey('owner-decision') },
        body: { decision: input.decision, comment: input.comment.trim() },
      }),
    onSuccess: async (updated) => {
      queryClient.setQueryData(queryKeys.changeOrders.detail(changeOrderId), updated);
      await options?.onSuccess?.(updated);
      await Promise.all([
        queryClient.invalidateQueries({
          queryKey: queryKeys.changeOrders.detail(changeOrderId),
        }),
        queryClient.invalidateQueries({
          queryKey: queryKeys.contracts.detail(contractId),
        }),
        queryClient.invalidateQueries({ queryKey: queryKeys.changeOrders.list(contractId) }),
        queryClient.invalidateQueries({
          queryKey: queryKeys.contracts.versionSovPrefix(contractId),
        }),
        queryClient.invalidateQueries({ queryKey: queryKeys.portal.pendingAddendaAll() }),
      ]);
    },
    onError: async (error) => {
      if (error instanceof ApiClientError && error.code === 'CHANGE_ORDER_NOT_IN_OWNER_REVIEW') {
        await queryClient.invalidateQueries({
          queryKey: queryKeys.changeOrders.detail(changeOrderId),
        });
      }
      await options?.onError?.(error);
    },
  });
}
