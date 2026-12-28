import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ApiClientError, apiFetch, createIdempotencyKey } from '@/lib/api';
import type { CertificateSummary } from '@/lib/certificates';
import { queryKeys, type PaymentApplicationListFilter } from '../query-keys';

export interface PaymentApplicationLine {
  id: string;
  sovItemId: string;
  code: string;
  description: string;
  category: string | null;
  measurementMode: 'QUANTITY' | 'WEIGHT';
  unit: string | null;
  quantity: string | null;
  unitRate: string | null;
  itemAmount: number;
  claimedCumQty: string | null;
  claimedCumBp: number | null;
  claimedCumValue: number;
  prevCertifiedCumQty: string | null;
  prevCertifiedCumBp: number | null;
  prevCertifiedCumValue: number;
  earnedCumQty: string | null;
  earnedCumBp: number | null;
  earnedCumValue: number;
  sortOrder: number;
}

export interface ApplicationAdjustment {
  id: string;
  category: 'CORRECTION' | 'PENALTY' | 'OTHER';
  description: string;
  amount: number;
  affectsInvoiceDpp: boolean;
  referenceCertificateId: string | null;
  metadata: unknown;
  sortOrder: number;
}

export interface ApplicationRevision {
  id: string;
  revisionNo: number;
  contractVersionId: string;
  contractVersionNo: number;
  measurementId: string;
  measurementRevisionNo: number;
  changeReason: string | null;
  staleFlags: string[];
  isStale: boolean;
  createdAt: string;
  lines: PaymentApplicationLine[];
  adjustments: ApplicationAdjustment[];
}

export interface CertifiedLine {
  sovItemId: string;
  certifiedCumQty: string | null;
  certifiedCumBp: number | null;
  certifiedCumValue: number;
  note: string | null;
}

export interface PaymentApplicationView {
  id: string;
  contractId: string;
  periodId: string;
  periodLabel: string;
  periodSequence: number;
  periodStatus: string;
  number: string;
  kind: string;
  status: string;
  currentRevisionId: string | null;
  currentRevisionNo: number;
  createdByUserId: string | null;
  createdAt: string;
  updatedAt: string;
  submittedAt: string | null;
  certifiedAt: string | null;
  currentRevision: ApplicationRevision | null;
  revisionHistory: {
    id: string;
    revisionNo: number;
    contractVersionId: string;
    measurementId: string;
    changeReason: string | null;
    staleFlags: string[];
    createdAt: string;
  }[];
  totals: {
    claimedCumValue: number;
    prevCertifiedCumValue: number;
    claimedCurrentValue: number;
  };
  latestDecision: {
    status: string;
    comment: string | null;
    decidedAt: string | null;
  } | null;
  ownerDecision: string | null;
  ownerDecisionComment: string | null;
  ownerDecidedAt: string | null;
  ownerDecidedByUserId: string | null;
  certifiedByUserId: string | null;
  certifiedLines: CertifiedLine[] | null;
  certificate: CertificateSummary | null;
}

export interface ApplicationPreview {
  applicationId: string;
  revisionId: string;
  revisionNo: number;
  status: string;
  isEstimate: boolean;
  estimateLabel: string;
  taxPointDate: string;
  taxRuleSet: {
    id: string;
    code: string;
    name: string;
    ppnRateBp: number;
    ppnDppFactorNum: number;
    ppnDppFactorDen: number;
  };
  staleFlags: string[];
  isStale: boolean;
  currentWorkValue: number;
  advanceRecovery: number;
  retentionWithheld: number;
  retentionCapBasisContractSum: number;
  retentionCapAmount: number;
  remainingRetentionCap: number;
  adjustmentsInDpp: number;
  adjustmentsPostTax: number;
  invoiceDpp: number;
  ppnBase: number;
  ppnAmount: number;
  ppnChargedToOwner: number;
  pphCategory: string;
  pphRateBp: number;
  pphBase: number;
  pphAmount: number;
  pphDeducted: number;
  netPayable: number;
  cumulativeCertifiedWorkValue: number;
  lines: {
    sovItemId: string;
    code: string;
    description: string;
    measurementMode: 'QUANTITY' | 'WEIGHT';
    previousCertifiedCumValue: number;
    claimedCumValue: number;
    currentValue: number;
  }[];
  adjustments: ApplicationAdjustment[];
}

export interface ApplicationDraftLineInput {
  sovItemId: string;
  claimedCumQty?: string;
  claimedCumBp?: number;
}

export interface ApplicationAdjustmentInput {
  category: 'CORRECTION' | 'PENALTY' | 'OTHER';
  description: string;
  amount: number;
  affectsInvoiceDpp: boolean;
  referenceCertificateId?: string;
}

export interface UpdateApplicationDraftInput {
  lines?: ApplicationDraftLineInput[];
  adjustments?: ApplicationAdjustmentInput[];
}

export interface SubmitApplicationResult {
  id: string;
  revisionNo: number;
}

export type OwnerDecision = 'CERTIFY' | 'REQUEST_CHANGES' | 'REJECT';

export interface OwnerDecisionLineInput {
  sovItemId: string;
  certifiedCumQty?: string;
  certifiedCumBp?: number;
  note?: string;
}

export interface OwnerDecisionInput {
  decision: OwnerDecision;
  comment?: string;
  certifiedLines?: OwnerDecisionLineInput[];
}

type QueryOptions = { enabled?: boolean };

export function usePaymentApplications(
  contractId: string,
  filter: PaymentApplicationListFilter = {},
  options?: QueryOptions,
) {
  return useQuery({
    queryKey: queryKeys.paymentApplications.list(contractId, filter),
    queryFn: () => {
      const params = new URLSearchParams();
      if (filter.status) {
        params.set('status', filter.status);
      }
      if (filter.periodId) {
        params.set('periodId', filter.periodId);
      }
      const query = params.toString();
      return apiFetch<PaymentApplicationView[]>(
        `/api/v1/contracts/${contractId}/payment-applications${query.length > 0 ? `?${query}` : ''}`,
      );
    },
    enabled: (options?.enabled ?? true) && contractId.length > 0,
    retry: false,
  });
}

export function usePaymentApplication(applicationId: string, options?: QueryOptions) {
  return useQuery({
    queryKey: queryKeys.paymentApplications.detail(applicationId),
    queryFn: () =>
      apiFetch<PaymentApplicationView>(`/api/v1/payment-applications/${applicationId}`),
    enabled: (options?.enabled ?? true) && applicationId.length > 0,
    retry: false,
  });
}

export function usePaymentApplicationPreview(
  applicationId: string,
  updatedAt: string | undefined,
  options?: QueryOptions,
) {
  return useQuery({
    queryKey: queryKeys.paymentApplications.preview(applicationId, updatedAt),
    queryFn: () =>
      apiFetch<ApplicationPreview>(`/api/v1/payment-applications/${applicationId}/preview`),
    enabled: (options?.enabled ?? true) && applicationId.length > 0,
    retry: false,
  });
}

export function usePaymentApplicationRevisions(applicationId: string, options?: QueryOptions) {
  return useQuery({
    queryKey: queryKeys.paymentApplications.revisions(applicationId),
    queryFn: () =>
      apiFetch<ApplicationRevision[]>(`/api/v1/payment-applications/${applicationId}/revisions`),
    enabled: (options?.enabled ?? true) && applicationId.length > 0,
    retry: false,
  });
}

export function useCreatePaymentApplication(
  periodId: string,
  contractId: string,
  options?: {
    onSuccess?: (created: PaymentApplicationView) => void | Promise<void>;
    onError?: (error: Error) => void | Promise<void>;
  },
) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: () =>
      apiFetch<PaymentApplicationView>(`/api/v1/periods/${periodId}/payment-applications`, {
        method: 'POST',
        body: {},
      }),
    onSuccess: async (created) => {
      await queryClient.invalidateQueries({
        queryKey: queryKeys.paymentApplications.listPrefix(contractId),
      });
      await options?.onSuccess?.(created);
    },
    onError: async (error) => {
      await queryClient.invalidateQueries({
        queryKey: queryKeys.paymentApplications.listPrefix(contractId),
      });
      await options?.onError?.(error);
    },
  });
}

export function useUpdatePaymentApplicationDraft(
  applicationId: string,
  options?: {
    onSuccess?: (saved: PaymentApplicationView) => void | Promise<void>;
    onError?: (error: Error) => void | Promise<void>;
  },
) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (input: UpdateApplicationDraftInput) =>
      apiFetch<PaymentApplicationView>(`/api/v1/payment-applications/${applicationId}/draft`, {
        method: 'PUT',
        body: input,
      }),
    onSuccess: async (saved) => {
      queryClient.setQueryData(queryKeys.paymentApplications.detail(applicationId), saved);
      await options?.onSuccess?.(saved);
      await Promise.all([
        queryClient.invalidateQueries({
          queryKey: queryKeys.paymentApplications.detail(applicationId),
        }),
        queryClient.invalidateQueries({
          queryKey: queryKeys.paymentApplications.previewPrefix(applicationId),
        }),
      ]);
    },
    onError: async (error) => {
      await options?.onError?.(error);
    },
  });
}

export function useSubmitPaymentApplication(
  applicationId: string,
  contractId: string,
  options?: {
    onSuccess?: (approval: SubmitApplicationResult) => void | Promise<void>;
    onError?: (error: Error) => void | Promise<void>;
  },
) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: () =>
      apiFetch<SubmitApplicationResult>(`/api/v1/payment-applications/${applicationId}/submit`, {
        method: 'POST',
        headers: { 'Idempotency-Key': createIdempotencyKey('submit-pa') },
        body: {},
      }),
    onSuccess: async (approval) => {
      await options?.onSuccess?.(approval);
      await Promise.all([
        queryClient.invalidateQueries({
          queryKey: queryKeys.paymentApplications.detail(applicationId),
        }),
        queryClient.invalidateQueries({
          queryKey: queryKeys.paymentApplications.listPrefix(contractId),
        }),
        queryClient.invalidateQueries({
          queryKey: queryKeys.paymentApplications.previewPrefix(applicationId),
        }),
        queryClient.invalidateQueries({ queryKey: queryKeys.approvals.pending() }),
      ]);
    },
    onError: async (error) => {
      await options?.onError?.(error);
    },
  });
}

export function useCreateApplicationRevision(
  applicationId: string,
  options?: {
    onSuccess?: (revised: PaymentApplicationView) => void | Promise<void>;
    onError?: (error: Error) => void | Promise<void>;
  },
) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (reason: string) =>
      apiFetch<PaymentApplicationView>(`/api/v1/payment-applications/${applicationId}/revisions`, {
        method: 'POST',
        headers: { 'Idempotency-Key': createIdempotencyKey('revision-pa') },
        body: { reason },
      }),
    onSuccess: async (revised) => {
      queryClient.setQueryData(queryKeys.paymentApplications.detail(applicationId), revised);
      await options?.onSuccess?.(revised);
      await queryClient.invalidateQueries({
        queryKey: queryKeys.paymentApplications.detail(applicationId),
      });
    },
    onError: async (error) => {
      await options?.onError?.(error);
    },
  });
}

export function useCancelPaymentApplication(
  applicationId: string,
  contractId: string,
  options?: {
    onSuccess?: (cancelled: PaymentApplicationView) => void | Promise<void>;
    onError?: (error: Error) => void | Promise<void>;
  },
) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: () =>
      apiFetch<PaymentApplicationView>(`/api/v1/payment-applications/${applicationId}/cancel`, {
        method: 'POST',
        headers: { 'Idempotency-Key': createIdempotencyKey('cancel-pa') },
        body: {},
      }),
    onSuccess: async (cancelled) => {
      queryClient.setQueryData(queryKeys.paymentApplications.detail(applicationId), cancelled);
      await options?.onSuccess?.(cancelled);
      await Promise.all([
        queryClient.invalidateQueries({
          queryKey: queryKeys.paymentApplications.detail(applicationId),
        }),
        queryClient.invalidateQueries({
          queryKey: queryKeys.paymentApplications.listPrefix(contractId),
        }),
        queryClient.invalidateQueries({ queryKey: queryKeys.approvals.pending() }),
      ]);
    },
    onError: async (error) => {
      await options?.onError?.(error);
    },
  });
}

export function useOwnerDecidePaymentApplication(
  applicationId: string,
  contractId: string,
  options?: {
    onSuccess?: (updated: PaymentApplicationView) => void | Promise<void>;
    onError?: (error: Error) => void | Promise<void>;
  },
) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (input: OwnerDecisionInput) =>
      apiFetch<PaymentApplicationView>(
        `/api/v1/payment-applications/${applicationId}/owner-decision`,
        {
          method: 'POST',
          headers: { 'Idempotency-Key': createIdempotencyKey('owner-decision') },
          body: input,
        },
      ),
    onSuccess: async (updated) => {
      queryClient.setQueryData(queryKeys.paymentApplications.detail(applicationId), updated);
      await options?.onSuccess?.(updated);
      await Promise.all([
        queryClient.invalidateQueries({
          queryKey: queryKeys.paymentApplications.detail(applicationId),
        }),
        queryClient.invalidateQueries({
          queryKey: queryKeys.paymentApplications.listPrefix(contractId),
        }),
        queryClient.invalidateQueries({
          queryKey: queryKeys.paymentApplications.previewPrefix(applicationId),
        }),
        queryClient.invalidateQueries({ queryKey: queryKeys.portal.pendingApplicationsAll() }),
        queryClient.invalidateQueries({
          queryKey: queryKeys.contracts.certificates(contractId),
        }),
      ]);
    },
    onError: async (error) => {
      if (error instanceof ApiClientError && error.code === 'APPLICATION_NOT_IN_OWNER_REVIEW') {
        await queryClient.invalidateQueries({
          queryKey: queryKeys.paymentApplications.detail(applicationId),
        });
      }
      await options?.onError?.(error);
    },
  });
}
