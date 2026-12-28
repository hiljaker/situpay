import { useQuery } from '@tanstack/react-query';
import { apiFetch } from '@/lib/api';
import { queryKeys } from '../query-keys';

export type ApprovalStepRole = 'PROJECT_MANAGER' | 'FINANCE_AR';

export interface DashboardApprovalItem {
  requestId: string;
  entityType: 'PAYMENT_APPLICATION' | 'CHANGE_ORDER';
  entityId: string;
  label: string | null;
  title: string | null;
  contractId: string | null;
  contractNumber: string | null;
  amount: number | null;
  currentStepNo: number;
  requiredRole: ApprovalStepRole;
  revisionNo: number;
  createdAt: string;
}

export interface DashboardStaleApplicationItem {
  applicationId: string;
  number: string;
  status: string;
  contractId: string;
  contractNumber: string;
  periodLabel: string;
  staleFlags: string[];
  updatedAt: string;
}

export interface DashboardDraftApplicationItem {
  applicationId: string;
  number: string;
  status: string;
  contractId: string;
  contractNumber: string;
  periodLabel: string;
  updatedAt: string;
}

export interface DashboardOverdueCertificateItem {
  certificateId: string;
  certificateNo: string;
  invoiceNo: string | null;
  kind: 'PROGRESS' | 'RETENTION_RELEASE';
  contractId: string;
  contractNumber: string;
  dueDate: string;
  netPayable: number;
  paidAmount: number;
  outstanding: number;
  daysOverdue: number;
}

export interface DashboardRetentionReadyItem {
  contractId: string;
  contractNumber: string;
  contractTitle: string;
  milestone: 'PHO' | 'FHO';
  heldBalance: number;
  confirmedAt: string | null;
}

export interface DashboardPendingHandoverItem {
  eventId: string;
  contractId: string;
  contractNumber: string;
  kind: 'PHO' | 'FHO';
  eventDate: string;
  createdAt: string;
}

export interface DashboardView {
  asOf: string;
  organizationId: string;
  counts: {
    pendingApprovals: number;
    staleApplications: number;
    overdueCertificates: number;
    retentionReady: number;
    pendingHandoverEvents: number;
    draftApplications: number;
  };
  pendingApprovals: DashboardApprovalItem[];
  staleApplications: DashboardStaleApplicationItem[];
  overdueCertificates: DashboardOverdueCertificateItem[];
  retentionReady: DashboardRetentionReadyItem[];
  pendingHandoverEvents: DashboardPendingHandoverItem[];
  draftApplications: DashboardDraftApplicationItem[];
}

export function useDashboard(options?: { enabled?: boolean }) {
  return useQuery({
    queryKey: queryKeys.dashboard(),
    queryFn: () => apiFetch<DashboardView>('/api/v1/dashboard'),
    enabled: options?.enabled ?? true,
    retry: false,
  });
}
