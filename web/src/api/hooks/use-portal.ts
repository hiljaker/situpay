import { useQuery } from '@tanstack/react-query';
import { apiFetch } from '@/lib/api';
import type { ChangeOrder } from '@/lib/change-orders';
import type { PaymentApplicationView } from './use-payment-applications';
import type { HandoverEventView } from './use-handover-events';
import { queryKeys } from '../query-keys';

export interface ProjectContractSummary {
  id: string;
  number: string;
  title: string;
  status: string;
  currentVersionNo: number;
  baselineContractSum: number;
}

export interface ProjectView {
  id: string;
  code: string;
  name: string;
  location: string | null;
  status: string;
  ownerOrg: { id: string; name: string } | null;
  contracts: ProjectContractSummary[];
}

export interface PendingAddendumItem {
  order: ChangeOrder;
  contractId: string;
  contractNumber: string;
  contractTitle: string;
}

export interface PendingApplicationItem {
  application: PaymentApplicationView;
  contractId: string;
  contractNumber: string;
  contractTitle: string;
}

export interface PendingHandoverItem {
  event: HandoverEventView;
  contractId: string;
  contractNumber: string;
  contractTitle: string;
}

export interface PortalActivityItem {
  id: string;
  occurredAt: string;
  action: string;
  summary: string;
  entityType: string;
  entityId: string;
  contractId: string;
  contractNumber: string;
}

export function usePortalActivity(options?: { enabled?: boolean; contractId?: string }) {
  const contractId = options?.contractId ?? '';
  return useQuery({
    queryKey: queryKeys.portal.activity(contractId),
    queryFn: () =>
      apiFetch<PortalActivityItem[]>(
        `/api/v1/portal/activity${contractId ? `?contractId=${encodeURIComponent(contractId)}` : ''}`,
      ),
    enabled: options?.enabled ?? true,
    retry: false,
  });
}

type ProjectSubscriptionOptions = { enabled?: boolean };

function projectIdsKey(projects: ProjectView[] | undefined): string {
  return projects?.map((project) => project.id).join(',') ?? '';
}

function flatContracts(projects: ProjectView[] | undefined) {
  return (projects ?? []).flatMap((project) =>
    project.contracts.map((contract) => ({ ...contract, projectName: project.name })),
  );
}

export function useOwnerProjects(options?: { enabled?: boolean }) {
  return useQuery({
    queryKey: queryKeys.projects.ownerList(),
    queryFn: () => apiFetch<ProjectView[]>('/api/v1/projects'),
    enabled: options?.enabled ?? true,
    retry: false,
  });
}

export function usePendingAddenda(
  projects: ProjectView[] | undefined,
  options?: ProjectSubscriptionOptions,
) {
  return useQuery({
    queryKey: queryKeys.portal.pendingAddenda(projectIdsKey(projects)),
    queryFn: async (): Promise<PendingAddendumItem[]> => {
      const contracts = flatContracts(projects);
      const groups = await Promise.all(
        contracts.map(async (contract) => {
          const orders = await apiFetch<ChangeOrder[]>(
            `/api/v1/contracts/${contract.id}/change-orders`,
          );
          return orders
            .filter((order) => order.status === 'OWNER_REVIEW')
            .map((order) => ({
              order,
              contractId: contract.id,
              contractNumber: contract.number,
              contractTitle: contract.title,
            }));
        }),
      );
      return groups.flat();
    },
    enabled: options?.enabled ?? true,
    retry: false,
  });
}

export function usePendingApplications(
  projects: ProjectView[] | undefined,
  options?: ProjectSubscriptionOptions,
) {
  return useQuery({
    queryKey: queryKeys.portal.pendingApplications(projectIdsKey(projects)),
    queryFn: async (): Promise<PendingApplicationItem[]> => {
      const contracts = flatContracts(projects);
      const groups = await Promise.all(
        contracts.map(async (contract) => {
          const applications = await apiFetch<PaymentApplicationView[]>(
            `/api/v1/contracts/${contract.id}/payment-applications?status=OWNER_REVIEW`,
          );
          return applications.map((application) => ({
            application,
            contractId: contract.id,
            contractNumber: contract.number,
            contractTitle: contract.title,
          }));
        }),
      );
      return groups.flat();
    },
    enabled: options?.enabled ?? true,
    retry: false,
  });
}

export function usePendingHandovers(
  projects: ProjectView[] | undefined,
  options?: ProjectSubscriptionOptions,
) {
  return useQuery({
    queryKey: queryKeys.portal.pendingHandovers(projectIdsKey(projects)),
    queryFn: async (): Promise<PendingHandoverItem[]> => {
      const contracts = flatContracts(projects);
      const groups = await Promise.all(
        contracts.map(async (contract) => {
          const events = await apiFetch<HandoverEventView[]>(
            `/api/v1/contracts/${contract.id}/handover-events`,
          );
          return events
            .filter((event) => event.status === 'PENDING_OWNER')
            .map((event) => ({
              event,
              contractId: contract.id,
              contractNumber: contract.number,
              contractTitle: contract.title,
            }));
        }),
      );
      return groups.flat();
    },
    enabled: options?.enabled ?? true,
    retry: false,
  });
}
