import { useQuery } from '@tanstack/react-query';
import { apiFetch } from '@/lib/api';
import { queryKeys } from '../query-keys';

export interface PositionItem {
  sovItemId: string;
  code: string;
  description: string;
  measurementMode: 'QUANTITY' | 'WEIGHT';
  unit: string | null;
  itemAmount: number;
  earnedProgress: string | number;
  certifiedProgress: string | number;
  progressGap: string | number;
  claimedProgress: string | number | null;
  earnedCumValue: number;
  certifiedCumValue: number;
  claimedCumValue: number;
  unbilledValueSigned: number;
  underbilling: number;
  unbilledDeduction: number;
  overbillingValue: number;
  overbillingProgress: string | number;
}

export interface ContractPosition {
  contractId: string;
  asOf: string;
  contractVersionNo: number;
  contractSum: number;
  earnedCum: number;
  certifiedCum: number;
  claimedCum: number;
  paidCum: number;
  retentionHeld: number;
  advanceAmount: number;
  advanceRecovered: number;
  dpRemaining: number;
  arOutstanding: number;
  unbilledWorkTotal: number;
  unbilledDeductionTotal: number;
  netUnbilled: number;
  overbillingTotal: number;
  latestMeasurement: {
    id: string;
    periodLabel: string;
    periodSequence: number;
    revisionNo: number;
    confirmedAt: string | null;
  } | null;
  latestCertificate: {
    id: string;
    certificateNo: string;
    issueDate: string;
    netPayable: number;
  } | null;
  latestApplication: {
    id: string;
    number: string;
    status: string;
    submittedAt: string | null;
  } | null;
  items: PositionItem[];
}

export function useContractPosition(
  contractId: string,
  asOf: string,
  options?: { enabled?: boolean },
) {
  return useQuery({
    queryKey: queryKeys.contracts.position(contractId, asOf),
    queryFn: () =>
      apiFetch<ContractPosition>(
        `/api/v1/contracts/${contractId}/position${
          asOf.trim().length > 0 ? `?asOf=${encodeURIComponent(asOf.trim())}` : ''
        }`,
      ),
    enabled: (options?.enabled ?? true) && contractId.length > 0,
    retry: false,
  });
}
