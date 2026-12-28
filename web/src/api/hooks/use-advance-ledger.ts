import { useQuery } from '@tanstack/react-query';
import { apiFetch } from '@/lib/api';
import { queryKeys } from '../query-keys';

export interface AdvanceLedgerEntry {
  id: string;
  entryType: 'ESTABLISHED' | 'RECOVERED';
  amount: number;
  occurredAt: string;
  certificateId: string | null;
  certificateNo: string | null;
  invoiceNo: string | null;
  certificateIssueDate: string | null;
  runningBalance: number;
  createdByUserId: string | null;
}

export interface AdvanceLedger {
  contractId: string;
  advanceAmount: number;
  advanceRecovered: number;
  balance: number;
  entryCount: number;
  entries: AdvanceLedgerEntry[];
}

export function useAdvanceLedger(contractId: string, options?: { enabled?: boolean }) {
  return useQuery({
    queryKey: queryKeys.contracts.advanceLedger(contractId),
    queryFn: () => apiFetch<AdvanceLedger>(`/api/v1/contracts/${contractId}/advance-ledger`),
    enabled: (options?.enabled ?? true) && contractId.length > 0,
    retry: false,
  });
}
