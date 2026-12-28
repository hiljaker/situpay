import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { apiFetch, createIdempotencyKey } from '@/lib/api';
import type { MeasurementView } from '@/lib/measurements';
import { queryKeys } from '../query-keys';

export interface BillingPeriod {
  id: string;
  contractId: string;
  sequence: number;
  label: string;
  startDate: string;
  endDate: string;
  cutoffDate: string;
  status: 'OPEN' | 'CLOSED';
  closedAt: string | null;
  closedByUserId: string | null;
  createdByUserId: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface CreatePeriodInput {
  label: string;
  startDate: string;
  endDate: string;
  cutoffDate?: string;
}

export interface UpdatePeriodInput {
  periodId: string;
  label: string;
  startDate: string;
  endDate: string;
  cutoffDate: string;
}

export function useBillingPeriods(contractId: string, options?: { enabled?: boolean }) {
  return useQuery({
    queryKey: queryKeys.periods.list(contractId),
    queryFn: () => apiFetch<BillingPeriod[]>(`/api/v1/contracts/${contractId}/periods`),
    enabled: (options?.enabled ?? true) && contractId.length > 0,
    retry: false,
  });
}

export function useBillingPeriod(periodId: string, options?: { enabled?: boolean }) {
  return useQuery({
    queryKey: queryKeys.periods.detail(periodId),
    queryFn: () => apiFetch<BillingPeriod>(`/api/v1/periods/${periodId}`),
    enabled: (options?.enabled ?? true) && periodId.length > 0,
    retry: false,
  });
}

export function usePeriodMeasurements(periodId: string, options?: { enabled?: boolean }) {
  return useQuery({
    queryKey: queryKeys.periods.measurements(periodId),
    queryFn: () => apiFetch<MeasurementView[]>(`/api/v1/periods/${periodId}/measurements`),
    enabled: (options?.enabled ?? true) && periodId.length > 0,
    retry: false,
  });
}

export function useCreatePeriod(
  contractId: string,
  options?: {
    onSuccess?: (created: BillingPeriod) => void | Promise<void>;
    onError?: (error: Error) => void | Promise<void>;
  },
) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (input: CreatePeriodInput) =>
      apiFetch<BillingPeriod>(`/api/v1/contracts/${contractId}/periods`, {
        method: 'POST',
        body: {
          label: input.label,
          startDate: input.startDate,
          endDate: input.endDate,
          ...(input.cutoffDate ? { cutoffDate: input.cutoffDate } : {}),
        },
      }),
    onSuccess: async (created) => {
      await queryClient.invalidateQueries({ queryKey: queryKeys.periods.list(contractId) });
      await options?.onSuccess?.(created);
    },
    onError: async (error) => {
      await options?.onError?.(error);
    },
  });
}

export function useUpdatePeriod(
  contractId: string,
  options?: {
    onSuccess?: (updated: BillingPeriod) => void | Promise<void>;
    onError?: (error: Error) => void | Promise<void>;
  },
) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (input: UpdatePeriodInput) =>
      apiFetch<BillingPeriod>(`/api/v1/periods/${input.periodId}`, {
        method: 'PATCH',
        body: {
          label: input.label,
          startDate: input.startDate,
          endDate: input.endDate,
          cutoffDate: input.cutoffDate,
        },
      }),
    onSuccess: async (updated) => {
      await queryClient.invalidateQueries({ queryKey: queryKeys.periods.list(contractId) });
      await options?.onSuccess?.(updated);
    },
    onError: async (error) => {
      await options?.onError?.(error);
    },
  });
}

export function useClosePeriod(
  contractId: string,
  options?: {
    onSuccess?: (closed: BillingPeriod) => void | Promise<void>;
    onError?: (error: Error) => void | Promise<void>;
  },
) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (periodId: string) =>
      apiFetch<BillingPeriod>(`/api/v1/periods/${periodId}/close`, {
        method: 'POST',
        headers: { 'Idempotency-Key': createIdempotencyKey('close-period') },
        body: { confirm: true },
      }),
    onSuccess: async (closed) => {
      await queryClient.invalidateQueries({ queryKey: queryKeys.periods.list(contractId) });
      await options?.onSuccess?.(closed);
    },
    onError: async (error) => {
      await options?.onError?.(error);
    },
  });
}

export function useCreateMeasurement(
  periodId: string,
  options?: {
    onSuccess?: (created: MeasurementView) => void | Promise<void>;
    onError?: (error: Error) => void | Promise<void>;
  },
) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (note: string) =>
      apiFetch<MeasurementView>(`/api/v1/periods/${periodId}/measurements`, {
        method: 'POST',
        body: note.trim().length > 0 ? { note: note.trim() } : {},
      }),
    onSuccess: async (created) => {
      await queryClient.invalidateQueries({ queryKey: queryKeys.periods.measurements(periodId) });
      await options?.onSuccess?.(created);
    },
    onError: async (error) => {
      await queryClient.invalidateQueries({ queryKey: queryKeys.periods.measurements(periodId) });
      await options?.onError?.(error);
    },
  });
}
