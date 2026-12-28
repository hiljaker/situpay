import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { apiFetch, createIdempotencyKey } from '@/lib/api';
import type { Certificate } from '@/lib/certificates';
import { queryKeys } from '../query-keys';

export type RetentionEntryType = 'WITHHELD' | 'RELEASED';
export type RetentionMilestone = 'PHO' | 'FHO';

export interface RetentionLedgerEntry {
  id: string;
  entryType: RetentionEntryType;
  amount: number;
  occurredAt: string;
  certificateId: string | null;
  certificateNo: string | null;
  invoiceNo: string | null;
  certificateKind: 'PROGRESS' | 'RETENTION_RELEASE' | null;
  certificateIssueDate: string | null;
  releaseMilestone: RetentionMilestone | null;
  runningBalance: number;
  createdByUserId: string | null;
}

export interface RetentionLedger {
  contractId: string;
  retentionRateBp: number;
  capPercentBp: number;
  capBasisContractSum: number;
  capAmount: number;
  withheldTotal: number;
  releasedTotal: number;
  heldBalance: number;
  remainingCap: number;
  entryCount: number;
  entries: RetentionLedgerEntry[];
}

export function useRetentionLedger(contractId: string, options?: { enabled?: boolean }) {
  return useQuery({
    queryKey: queryKeys.contracts.retentionLedger(contractId),
    queryFn: () => apiFetch<RetentionLedger>(`/api/v1/contracts/${contractId}/retention-ledger`),
    enabled: (options?.enabled ?? true) && contractId.length > 0,
    retry: false,
  });
}

export function useIssueRetentionRelease(
  contractId: string,
  options?: {
    onSuccess?: (certificate: Certificate) => void | Promise<void>;
    onError?: (error: Error) => void | Promise<void>;
  },
) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (milestone: RetentionMilestone) =>
      apiFetch<Certificate>(`/api/v1/contracts/${contractId}/retention-releases`, {
        method: 'POST',
        headers: { 'Idempotency-Key': createIdempotencyKey('retention-release') },
        body: { milestone },
      }),
    onSuccess: async (certificate) => {
      await options?.onSuccess?.(certificate);
      await Promise.all([
        queryClient.invalidateQueries({
          queryKey: queryKeys.contracts.retentionLedger(contractId),
        }),
        queryClient.invalidateQueries({
          queryKey: queryKeys.contracts.certificates(contractId),
        }),
      ]);
    },
    onError: async (error) => {
      await options?.onError?.(error);
    },
  });
}
