import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { QueryClient } from '@tanstack/react-query';
import { apiFetch, createIdempotencyKey } from '@/lib/api';
import { queryKeys } from '../query-keys';

export type PaymentMethod = 'BANK_TRANSFER' | 'CHEQUE' | 'CASH' | 'OTHER';
export type PaymentStatus = 'ACTIVE' | 'VOID';

export interface PaymentAllocationView {
  id: string;
  paymentId: string;
  certificateId: string;
  certificateNo: string;
  invoiceNo: string | null;
  direction: 'ALLOCATE' | 'REVERSE';
  amount: number;
  reversesAllocationId: string | null;
  reversalReason: string | null;
  allocatedByUserId: string | null;
  allocatedAt: string;
}

export interface PaymentView {
  id: string;
  contractId: string;
  amount: number;
  paidAt: string;
  reference: string;
  method: PaymentMethod;
  note: string | null;
  status: PaymentStatus;
  recordedByUserId: string | null;
  createdAt: string;
  allocatedAmount: number;
  unallocatedCredit: number;
  allocations: PaymentAllocationView[];
}

export interface CreatePaymentInput {
  amount: number;
  paidAt: string;
  reference: string;
  method: PaymentMethod;
  note?: string;
}

export interface PaymentAllocationInput {
  certificateId: string;
  amount: number;
}

export interface AllocatePaymentInput {
  paymentId: string;
  allocations: PaymentAllocationInput[];
}

export interface ReverseAllocationInput {
  allocationId: string;
  reason: string;
}

async function invalidatePaymentEffects(queryClient: QueryClient, contractId: string) {
  await Promise.all([
    queryClient.invalidateQueries({ queryKey: queryKeys.contracts.payments(contractId) }),
    queryClient.invalidateQueries({ queryKey: queryKeys.contracts.certificates(contractId) }),
    queryClient.invalidateQueries({ queryKey: queryKeys.certificates.all() }),
    queryClient.invalidateQueries({
      queryKey: queryKeys.contracts.positionPrefix(contractId),
    }),
  ]);
}

export function usePayments(contractId: string, options?: { enabled?: boolean }) {
  return useQuery({
    queryKey: queryKeys.contracts.payments(contractId),
    queryFn: () => apiFetch<PaymentView[]>(`/api/v1/contracts/${contractId}/payments`),
    enabled: (options?.enabled ?? true) && contractId.length > 0,
    retry: false,
  });
}

export function useCreatePayment(
  contractId: string,
  options?: {
    onSuccess?: (payment: PaymentView) => void | Promise<void>;
    onError?: (error: Error) => void | Promise<void>;
  },
) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (input: CreatePaymentInput) =>
      apiFetch<PaymentView>(`/api/v1/contracts/${contractId}/payments`, {
        method: 'POST',
        headers: { 'Idempotency-Key': createIdempotencyKey('payment') },
        body: input,
      }),
    onSuccess: async (payment) => {
      await options?.onSuccess?.(payment);
      await queryClient.invalidateQueries({ queryKey: queryKeys.contracts.payments(contractId) });
    },
    onError: async (error) => {
      await options?.onError?.(error);
    },
  });
}

export function useAllocatePayment(
  contractId: string,
  options?: {
    onSuccess?: (payment: PaymentView) => void | Promise<void>;
    onError?: (error: Error) => void | Promise<void>;
  },
) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (input: AllocatePaymentInput) =>
      apiFetch<PaymentView>(`/api/v1/payments/${input.paymentId}/allocations`, {
        method: 'POST',
        headers: { 'Idempotency-Key': createIdempotencyKey('payment-allocation') },
        body: { allocations: input.allocations },
      }),
    onSuccess: async (payment) => {
      await options?.onSuccess?.(payment);
      await invalidatePaymentEffects(queryClient, contractId);
    },
    onError: async (error) => {
      await options?.onError?.(error);
    },
  });
}

export function useVoidPayment(
  contractId: string,
  options?: {
    onSuccess?: (payment: PaymentView) => void | Promise<void>;
    onError?: (error: Error) => void | Promise<void>;
  },
) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (paymentId: string) =>
      apiFetch<PaymentView>(`/api/v1/payments/${paymentId}/void`, {
        method: 'POST',
        headers: { 'Idempotency-Key': createIdempotencyKey('payment-void') },
        body: {},
      }),
    onSuccess: async (payment) => {
      await options?.onSuccess?.(payment);
      await invalidatePaymentEffects(queryClient, contractId);
    },
    onError: async (error) => {
      await options?.onError?.(error);
    },
  });
}

export function useReverseAllocation(
  contractId: string,
  options?: {
    onSuccess?: (payment: PaymentView) => void | Promise<void>;
    onError?: (error: Error) => void | Promise<void>;
  },
) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (input: ReverseAllocationInput) =>
      apiFetch<PaymentView>(`/api/v1/payment-allocations/${input.allocationId}/reverse`, {
        method: 'POST',
        headers: { 'Idempotency-Key': createIdempotencyKey('payment-reversal') },
        body: { reason: input.reason },
      }),
    onSuccess: async (payment) => {
      await options?.onSuccess?.(payment);
      await invalidatePaymentEffects(queryClient, contractId);
    },
    onError: async (error) => {
      await options?.onError?.(error);
    },
  });
}
