import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ApiClientError, apiFetch, createIdempotencyKey } from '@/lib/api';
import { queryKeys } from '../query-keys';

export type ApprovalDecision = 'APPROVE' | 'REQUEST_CHANGES' | 'REJECT';

export interface ApprovalStep {
  id: string;
  stepNo: number;
  requiredRole: 'PROJECT_MANAGER' | 'FINANCE_AR';
  status: 'PENDING' | 'APPROVED' | 'CHANGES_REQUESTED' | 'REJECTED' | 'SKIPPED';
  decidedByUserId: string | null;
  decidedAt: string | null;
  comment: string | null;
}

export interface ApprovalRequest {
  id: string;
  entityType: 'PAYMENT_APPLICATION' | 'CHANGE_ORDER';
  entityId: string;
  status: string;
  currentStepNo: number;
  revisionNo: number;
  createdAt: string;
  closedAt: string | null;
  steps: ApprovalStep[];
  entity: {
    label: string;
    title: string;
    contractId: string | null;
    contractNumber: string | null;
    amount: number | null;
  } | null;
}

export interface DecideApprovalStepInput {
  requestId: string;
  stepNo: number;
  decision: ApprovalDecision;
  comment: string;
}

export function usePendingApprovals(options?: { enabled?: boolean }) {
  return useQuery({
    queryKey: queryKeys.approvals.pending(),
    queryFn: () => apiFetch<ApprovalRequest[]>('/api/v1/approvals?status=pending'),
    enabled: options?.enabled ?? true,
    retry: false,
  });
}

export function useDecideApprovalStep(options?: {
  onSuccess?: (updated: ApprovalRequest) => void | Promise<void>;
  onError?: (error: Error) => void | Promise<void>;
}) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (input: DecideApprovalStepInput) =>
      apiFetch<ApprovalRequest>(
        `/api/v1/approvals/${input.requestId}/steps/${input.stepNo}/decision`,
        {
          method: 'POST',
          headers: { 'Idempotency-Key': createIdempotencyKey('approval') },
          body: { decision: input.decision, comment: input.comment },
        },
      ),
    onSuccess: async (updated) => {
      await options?.onSuccess?.(updated);
      await queryClient.invalidateQueries({ queryKey: queryKeys.approvals.pending() });
    },
    onError: async (error) => {
      if (error instanceof ApiClientError && error.code === 'APPROVAL_STALE') {
        await queryClient.invalidateQueries({ queryKey: queryKeys.approvals.pending() });
      }
      await options?.onError?.(error);
    },
  });
}
