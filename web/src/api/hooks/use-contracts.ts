import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { apiFetch, apiUpload, createIdempotencyKey } from '@/lib/api';
import type {
  BuiltinPresetCode,
  ContractPolicy,
  PolicyEvaluation,
  PolicyPreset,
} from '@/lib/policy';
import { queryKeys } from '../query-keys';

export interface ContractVersionDetail {
  id: string;
  versionNo: number;
  contractSum: number;
  policy: ContractPolicy;
  sourceChangeOrderId: string | null;
  effectiveDate: string;
  approvedAt: string | null;
  createdAt: string;
}

export interface ContractDetail {
  id: string;
  projectId: string;
  number: string;
  title: string;
  status: string;
  baselineContractSum: number;
  currentVersionNo: number;
  currentVersionId: string | null;
  startDate: string;
  plannedCompletionDate: string;
  defectLiabilityMonths: number;
  activatedAt: string | null;
  closedAt: string | null;
  project: {
    id: string;
    code: string;
    name: string;
    ownerOrg: { id: string; name: string } | null;
  };
  versions: ContractVersionDetail[];
}

export interface ContractVersionSovItem {
  id: string;
  code: string;
  description: string;
  category: string | null;
  measurementMode: 'QUANTITY' | 'WEIGHT';
  unit: string | null;
  quantity: string | null;
  unitRate: string | null;
  amount: number;
  weightBp: number;
  addedInVersionNo: number;
  sourceChangeOrderId: string | null;
  sortOrder: number;
}

export interface ContractVersionSov {
  contractId: string;
  versionNo: number;
  contractSum: number;
  totalAmount: number;
  itemCount: number;
  items: ContractVersionSovItem[];
}

export interface SovItem {
  id: string;
  code: string;
  description: string;
  category: string | null;
  measurementMode: 'QUANTITY' | 'WEIGHT';
  unit: string | null;
  quantity: string | null;
  unitRate: string | null;
  amount: number;
  weightBp: number;
}

export interface SovDraft {
  contractId: string;
  baselineContractSum: number;
  totalAmount: number;
  difference: number;
  itemCount: number;
  items: SovItem[];
}

export interface SovImportPreview {
  importId: string;
  fileName: string;
  fileHash: string;
  locale: 'id' | 'en';
  totalRows: number;
  validRows: number;
  errorRows: number;
  totalAmount: number;
  rows: {
    rowNumber: number;
    code: string;
    description: string;
    measurementMode: string;
    amount: number;
  }[];
  errors: { rowNumber: number; field?: string; code: string; message: string }[];
  expiresAt: string;
}

export interface SovImportResult {
  importId: string;
  imported: number;
  totalAmount: number;
}

export interface SaveContractPolicyInput {
  policy: ContractPolicy;
}

export interface ContractVersionSummary {
  versionNo: number;
  contractSum: number;
}

export interface BillingSummary {
  contractId: string;
  contractNumber: string;
  asOf: string;
  scope: 'full' | 'summary';
  contractVersionNo: number;
  contractSum: number;
  totals: {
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
  };
  latestMeasurement: {
    id: string;
    periodId: string;
    periodLabel: string;
    periodSequence: number;
    revisionNo: number;
    confirmedAt: string | null;
  } | null;
  latestCertificate: {
    id: string;
    certificateNo: string;
    kind: 'PROGRESS' | 'RETENTION_RELEASE';
    issueDate: string;
    netPayable: number;
  } | null;
  latestApplication: {
    id: string;
    number: string;
    status: string;
    submittedAt: string | null;
  } | null;
  items: unknown[];
}

export function useContract(contractId: string, options?: { enabled?: boolean }) {
  return useQuery({
    queryKey: queryKeys.contracts.detail(contractId),
    queryFn: () => apiFetch<ContractDetail>(`/api/v1/contracts/${contractId}`),
    enabled: (options?.enabled ?? true) && contractId.length > 0,
    retry: false,
  });
}

export function useContractVersion(contractId: string, versionNo: number | undefined) {
  return useQuery({
    queryKey: queryKeys.contracts.version(contractId, versionNo ?? 0),
    queryFn: () =>
      apiFetch<ContractVersionSummary>(`/api/v1/contracts/${contractId}/versions/${versionNo}`),
    enabled: versionNo !== undefined && contractId.length > 0,
    retry: false,
  });
}

export function useContractVersionSov(
  contractId: string,
  versionNo: number,
  options?: { enabled?: boolean },
) {
  return useQuery({
    queryKey: queryKeys.contracts.versionSov(contractId, versionNo),
    queryFn: () =>
      apiFetch<ContractVersionSov>(`/api/v1/contracts/${contractId}/versions/${versionNo}/sov`),
    enabled: options?.enabled ?? true,
    retry: false,
  });
}

export function useDraftSov(contractId: string, options?: { enabled?: boolean }) {
  return useQuery({
    queryKey: queryKeys.contracts.draftSov(contractId),
    queryFn: () => apiFetch<SovDraft>(`/api/v1/contracts/${contractId}/draft/sov-items`),
    enabled: (options?.enabled ?? true) && contractId.length > 0,
    retry: false,
  });
}

export function useSaveSovItem(
  contractId: string,
  options?: {
    onSuccess?: () => void | Promise<void>;
    onError?: (error: Error) => void | Promise<void>;
  },
) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (input: { itemId: string | null; payload: Record<string, unknown> }) =>
      input.itemId
        ? apiFetch<SovItem>(`/api/v1/contracts/${contractId}/draft/sov-items/${input.itemId}`, {
            method: 'PATCH',
            body: input.payload,
          })
        : apiFetch<SovItem>(`/api/v1/contracts/${contractId}/draft/sov-items`, {
            method: 'POST',
            body: input.payload,
          }),
    onSuccess: async () => {
      await options?.onSuccess?.();
      await queryClient.invalidateQueries({
        queryKey: queryKeys.contracts.draftSov(contractId),
      });
    },
    onError: async (error) => {
      await options?.onError?.(error);
    },
  });
}

export function useDeleteSovItem(
  contractId: string,
  options?: {
    onSuccess?: () => void | Promise<void>;
    onError?: (error: Error) => void | Promise<void>;
  },
) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (itemId: string) =>
      apiFetch<void>(`/api/v1/contracts/${contractId}/draft/sov-items/${itemId}`, {
        method: 'DELETE',
      }),
    onSuccess: async () => {
      await options?.onSuccess?.();
      await queryClient.invalidateQueries({
        queryKey: queryKeys.contracts.draftSov(contractId),
      });
    },
    onError: async (error) => {
      await options?.onError?.(error);
    },
  });
}

export function useUploadSovImport(
  contractId: string,
  options?: {
    onSuccess?: (preview: SovImportPreview) => void | Promise<void>;
    onError?: (error: Error) => void | Promise<void>;
  },
) {
  return useMutation({
    mutationFn: (input: { file: File; locale: 'id' | 'en' }) => {
      const formData = new FormData();
      formData.append('file', input.file);
      formData.append('locale', input.locale);
      return apiUpload<SovImportPreview>(
        `/api/v1/contracts/${contractId}/draft/sov-import`,
        formData,
      );
    },
    onSuccess: async (preview) => {
      await options?.onSuccess?.(preview);
    },
    onError: async (error) => {
      await options?.onError?.(error);
    },
  });
}

export function useCommitSovImport(
  contractId: string,
  options?: {
    onSuccess?: (result: SovImportResult) => void | Promise<void>;
    onError?: (error: Error) => void | Promise<void>;
  },
) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (importId: string) =>
      apiFetch<SovImportResult>(
        `/api/v1/contracts/${contractId}/draft/sov-import/${importId}/commit`,
        { method: 'POST' },
      ),
    onSuccess: async (result) => {
      await options?.onSuccess?.(result);
      await queryClient.invalidateQueries({
        queryKey: queryKeys.contracts.draftSov(contractId),
      });
    },
    onError: async (error) => {
      await options?.onError?.(error);
    },
  });
}

export function useValidateContractPolicy(
  contractId: string,
  baselineContractSum: number | undefined,
  options?: {
    onSuccess?: (evaluation: PolicyEvaluation) => void | Promise<void>;
    onError?: (error: Error) => void | Promise<void>;
  },
) {
  return useMutation({
    mutationFn: (policy: ContractPolicy) =>
      apiFetch<PolicyEvaluation>(`/api/v1/contracts/${contractId}/draft/policy-validation`, {
        method: 'POST',
        body: { policy, baselineContractSum },
      }),
    onSuccess: async (evaluation) => {
      await options?.onSuccess?.(evaluation);
    },
    onError: async (error) => {
      await options?.onError?.(error);
    },
  });
}

export function useSaveContractPolicy(
  contractId: string,
  options?: {
    onSuccess?: (updated: ContractDetail) => void | Promise<void>;
    onError?: (error: Error) => void | Promise<void>;
  },
) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (policy: ContractPolicy) =>
      apiFetch<ContractDetail>(`/api/v1/contracts/${contractId}`, {
        method: 'PATCH',
        body: { policy },
      }),
    onSuccess: async (updated) => {
      queryClient.setQueryData(queryKeys.contracts.detail(contractId), updated);
      await options?.onSuccess?.(updated);
      await queryClient.invalidateQueries({
        queryKey: queryKeys.contracts.detail(contractId),
      });
    },
    onError: async (error) => {
      await options?.onError?.(error);
    },
  });
}

export function useCloseContract(
  contractId: string,
  options?: {
    onSuccess?: (contract: ContractDetail) => void | Promise<void>;
    onError?: (error: Error) => void | Promise<void>;
  },
) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: () =>
      apiFetch<ContractDetail>(`/api/v1/contracts/${contractId}/close`, {
        method: 'POST',
        headers: { 'Idempotency-Key': createIdempotencyKey('close-contract') },
        body: {},
      }),
    onSuccess: async (updated) => {
      queryClient.setQueryData(queryKeys.contracts.detail(contractId), updated);
      await options?.onSuccess?.(updated);
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: queryKeys.contracts.detail(contractId) }),
        queryClient.invalidateQueries({ queryKey: queryKeys.dashboard() }),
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

export function usePolicyPresets(options?: { enabled?: boolean }) {
  return useQuery({
    queryKey: queryKeys.policyPresets.list(),
    queryFn: () => apiFetch<PolicyPreset[]>('/api/v1/policy-presets'),
    enabled: options?.enabled ?? true,
    retry: false,
  });
}

export interface SavePolicyPresetInput {
  presetId: string | null;
  code?: string;
  name: string;
  basePresetCode?: BuiltinPresetCode;
  policy: ContractPolicy;
}

export function useSavePolicyPreset(options?: {
  onSuccess?: (saved: PolicyPreset) => void | Promise<void>;
  onError?: (error: Error) => void | Promise<void>;
}) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (input: SavePolicyPresetInput) =>
      input.presetId === null
        ? apiFetch<PolicyPreset>('/api/v1/policy-presets', {
            method: 'POST',
            body: {
              code: input.code,
              name: input.name,
              basePresetCode: input.basePresetCode,
              policy: input.policy,
            },
          })
        : apiFetch<PolicyPreset>(`/api/v1/policy-presets/${input.presetId}`, {
            method: 'PATCH',
            body: { name: input.name, policy: input.policy },
          }),
    onSuccess: async (saved) => {
      await options?.onSuccess?.(saved);
      await queryClient.invalidateQueries({ queryKey: queryKeys.policyPresets.list() });
    },
    onError: async (error) => {
      await options?.onError?.(error);
    },
  });
}

export function useDeletePolicyPreset(options?: {
  onSuccess?: () => void | Promise<void>;
  onError?: (error: Error) => void | Promise<void>;
}) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (presetId: string) =>
      apiFetch<void>(`/api/v1/policy-presets/${presetId}`, { method: 'DELETE' }),
    onSuccess: async () => {
      await options?.onSuccess?.();
      await queryClient.invalidateQueries({ queryKey: queryKeys.policyPresets.list() });
    },
    onError: async (error) => {
      await options?.onError?.(error);
    },
  });
}

export function useBillingSummary(contractId: string, options?: { enabled?: boolean }) {
  return useQuery({
    queryKey: queryKeys.contracts.billingSummary(contractId),
    queryFn: () => apiFetch<BillingSummary>(`/api/v1/contracts/${contractId}/billing-summary`),
    enabled: (options?.enabled ?? true) && contractId.length > 0,
    retry: false,
  });
}
