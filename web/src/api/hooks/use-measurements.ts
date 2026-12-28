import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { apiFetch, createIdempotencyKey } from '@/lib/api';
import type { MeasurementView } from '@/lib/measurements';
import { queryKeys } from '../query-keys';

export interface MeasurementLineInput {
  sovItemId: string;
  cumQty?: string;
  cumPercentBp?: number;
}

export interface SaveMeasurementLinesInput {
  lines: MeasurementLineInput[];
  note: string;
}

export function useMeasurement(measurementId: string, options?: { enabled?: boolean }) {
  return useQuery({
    queryKey: queryKeys.measurements.detail(measurementId),
    queryFn: () => apiFetch<MeasurementView>(`/api/v1/measurements/${measurementId}`),
    enabled: (options?.enabled ?? true) && measurementId.length > 0,
    retry: false,
  });
}

export function useSaveMeasurementLines(
  measurementId: string,
  periodId: string,
  options?: {
    onSuccess?: (saved: MeasurementView) => void | Promise<void>;
    onError?: (error: Error) => void | Promise<void>;
  },
) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (input: SaveMeasurementLinesInput) =>
      apiFetch<MeasurementView>(`/api/v1/measurements/${measurementId}/lines`, {
        method: 'PUT',
        body: input,
      }),
    onSuccess: async (saved) => {
      queryClient.setQueryData(queryKeys.measurements.detail(measurementId), saved);
      await options?.onSuccess?.(saved);
      await Promise.all([
        queryClient.invalidateQueries({
          queryKey: queryKeys.measurements.detail(measurementId),
        }),
        queryClient.invalidateQueries({ queryKey: queryKeys.periods.measurements(periodId) }),
      ]);
    },
    onError: async (error) => {
      await options?.onError?.(error);
    },
  });
}

export function useConfirmMeasurement(
  measurementId: string,
  periodId: string,
  options?: {
    onSuccess?: (saved: MeasurementView) => void | Promise<void>;
    onError?: (error: Error) => void | Promise<void>;
  },
) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: () =>
      apiFetch<MeasurementView>(`/api/v1/measurements/${measurementId}/confirm`, {
        method: 'POST',
        headers: { 'Idempotency-Key': createIdempotencyKey('confirm-measurement') },
        body: {},
      }),
    onSuccess: async (saved) => {
      queryClient.setQueryData(queryKeys.measurements.detail(measurementId), saved);
      await options?.onSuccess?.(saved);
      await Promise.all([
        queryClient.invalidateQueries({
          queryKey: queryKeys.measurements.detail(measurementId),
        }),
        queryClient.invalidateQueries({ queryKey: queryKeys.periods.measurements(periodId) }),
      ]);
    },
    onError: async (error) => {
      await options?.onError?.(error);
    },
  });
}
