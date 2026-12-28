import { useQuery } from '@tanstack/react-query';
import { apiFetch } from '@/lib/api';
import { queryKeys } from '../query-keys';

export type AgingBucket = 'CURRENT' | 'D1_30' | 'D31_60' | 'D61_90' | 'D90_PLUS';

export interface ReceivableItem {
  certificateId: string;
  certificateNo: string;
  invoiceNo: string | null;
  kind: 'PROGRESS' | 'RETENTION_RELEASE';
  releaseMilestone: 'PHO' | 'FHO' | null;
  issueDate: string;
  dueDate: string;
  netPayable: number;
  paidAmount: number;
  outstanding: number;
  paymentStatus: 'UNPAID' | 'PARTIALLY_PAID' | 'PAID';
  daysOverdue: number;
  agingBucket: AgingBucket;
}

export interface ReceivablesView {
  contractId: string;
  contractNumber: string;
  asOf: string;
  currency: 'IDR';
  totals: {
    netPayable: number;
    paid: number;
    outstanding: number;
  };
  items: ReceivableItem[];
}

export interface ArAgingBucket {
  bucket: AgingBucket;
  count: number;
  amount: number;
}

export interface ArAgingView {
  contractId: string;
  contractNumber: string;
  asOf: string;
  currency: 'IDR';
  scope: 'full' | 'summary';
  totals: {
    netPayable: number;
    paid: number;
    outstanding: number;
  };
  buckets: ArAgingBucket[];
  certificates: ReceivableItem[];
}

function asOfQuery(asOf: string): string {
  const trimmed = asOf.trim();
  return trimmed.length > 0 ? `?asOf=${encodeURIComponent(trimmed)}` : '';
}

export function useReceivables(contractId: string, asOf: string, options?: { enabled?: boolean }) {
  return useQuery({
    queryKey: queryKeys.contracts.receivables(contractId, asOf.trim()),
    queryFn: () =>
      apiFetch<ReceivablesView>(`/api/v1/contracts/${contractId}/receivables${asOfQuery(asOf)}`),
    enabled: (options?.enabled ?? true) && contractId.length > 0,
    retry: false,
  });
}

export function useArAging(contractId: string, asOf: string, options?: { enabled?: boolean }) {
  return useQuery({
    queryKey: queryKeys.contracts.arAging(contractId, asOf.trim()),
    queryFn: () =>
      apiFetch<ArAgingView>(`/api/v1/contracts/${contractId}/ar-aging${asOfQuery(asOf)}`),
    enabled: (options?.enabled ?? true) && contractId.length > 0,
    retry: false,
  });
}
