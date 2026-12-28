import { Injectable } from '@nestjs/common';
import type { ApprovalEntityType, ApprovalStepRole, HandoverKind } from '@prisma/client';
import { PrismaService } from '../../platform/prisma/prisma.service';
import { ApprovalsService } from '../approvals/approvals.service';
import type { AuthContext } from '../identity/auth.types';

export interface DashboardApprovalItem {
  requestId: string;
  entityType: ApprovalEntityType;
  entityId: string;
  label: string | null;
  title: string | null;
  contractId: string | null;
  contractNumber: string | null;
  amount: number | null;
  currentStepNo: number;
  requiredRole: ApprovalStepRole;
  revisionNo: number;
  createdAt: Date;
}

export interface DashboardStaleApplicationItem {
  applicationId: string;
  number: string;
  status: string;
  contractId: string;
  contractNumber: string;
  periodLabel: string;
  staleFlags: string[];
  updatedAt: Date;
}

export interface DashboardDraftApplicationItem {
  applicationId: string;
  number: string;
  status: string;
  contractId: string;
  contractNumber: string;
  periodLabel: string;
  updatedAt: Date;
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
  milestone: HandoverKind;
  heldBalance: number;
  confirmedAt: Date | null;
}

export interface DashboardPendingHandoverItem {
  eventId: string;
  contractId: string;
  contractNumber: string;
  kind: HandoverKind;
  eventDate: string;
  createdAt: Date;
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

const DAY_MS = 24 * 60 * 60 * 1000;

function toMoney(value: bigint): number {
  if (value > BigInt(Number.MAX_SAFE_INTEGER) || value < BigInt(Number.MIN_SAFE_INTEGER)) {
    throw new Error('Nominal di luar rentang aman JSON');
  }
  return Number(value);
}

@Injectable()
export class DashboardService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly approvals: ApprovalsService,
  ) {}

  async getDashboard(auth: AuthContext): Promise<DashboardView> {
    const today = new Date(Date.now() + 7 * 60 * 60 * 1000).toISOString().slice(0, 10);
    const todayStart = new Date(`${today}T00:00:00.000Z`);
    const [
      pendingApprovals,
      draftApplications,
      staleApplications,
      overdueCertificates,
      retentionReady,
      pendingHandoverEvents,
    ] = await Promise.all([
      this.getPendingApprovals(auth),
      this.getDraftApplications(auth),
      this.getStaleApplications(auth),
      this.getOverdueCertificates(auth, todayStart),
      this.getRetentionReady(auth),
      this.getPendingHandoverEvents(auth),
    ]);
    return {
      asOf: today,
      organizationId: auth.organizationId,
      counts: {
        pendingApprovals: pendingApprovals.length,
        staleApplications: staleApplications.length,
        overdueCertificates: overdueCertificates.length,
        retentionReady: retentionReady.length,
        pendingHandoverEvents: pendingHandoverEvents.length,
        draftApplications: draftApplications.length,
      },
      pendingApprovals,
      staleApplications,
      overdueCertificates,
      retentionReady,
      pendingHandoverEvents,
      draftApplications,
    };
  }

  private async getPendingApprovals(auth: AuthContext): Promise<DashboardApprovalItem[]> {
    const queue = await this.approvals.list(auth, { status: 'pending' });
    const items: DashboardApprovalItem[] = [];
    for (const request of queue) {
      const currentStep = request.steps.find((step) => step.stepNo === request.currentStepNo);
      if (!currentStep) {
        continue;
      }
      items.push({
        requestId: request.id,
        entityType: request.entityType,
        entityId: request.entityId,
        label: request.entity?.label ?? null,
        title: request.entity?.title ?? null,
        contractId: request.entity?.contractId ?? null,
        contractNumber: request.entity?.contractNumber ?? null,
        amount: request.entity?.amount ?? null,
        currentStepNo: request.currentStepNo,
        requiredRole: currentStep.requiredRole,
        revisionNo: request.revisionNo,
        createdAt: request.createdAt,
      });
    }
    return items;
  }

  private async getDraftApplications(auth: AuthContext): Promise<DashboardDraftApplicationItem[]> {
    const applications = await this.prisma.paymentApplication.findMany({
      where: {
        contract: { contractorOrgId: auth.organizationId },
        status: { in: ['DRAFT', 'CHANGES_REQUESTED'] },
      },
      orderBy: { updatedAt: 'desc' },
      include: {
        period: { select: { label: true } },
        contract: { select: { id: true, number: true } },
      },
    });
    return applications.map((application) => ({
      applicationId: application.id,
      number: application.number,
      status: application.status,
      contractId: application.contractId,
      contractNumber: application.contract.number,
      periodLabel: application.period.label,
      updatedAt: application.updatedAt,
    }));
  }

  private async getStaleApplications(auth: AuthContext): Promise<DashboardStaleApplicationItem[]> {
    const applications = await this.prisma.paymentApplication.findMany({
      where: {
        contract: { contractorOrgId: auth.organizationId },
        status: { in: ['DRAFT', 'CHANGES_REQUESTED'] },
        currentRevisionId: { not: null },
      },
      orderBy: { updatedAt: 'desc' },
      include: {
        period: { select: { label: true } },
        contract: { select: { id: true, number: true, currentVersionId: true } },
      },
    });
    if (applications.length === 0) {
      return [];
    }
    const revisionIds = applications
      .map((application) => application.currentRevisionId)
      .filter((id): id is string => id !== null);
    const revisions = await this.prisma.paymentApplicationRevision.findMany({
      where: { id: { in: revisionIds } },
      select: { id: true, contractVersionId: true, measurementId: true },
    });
    const revisionById = new Map(revisions.map((revision) => [revision.id, revision] as const));
    const periodIds = [...new Set(applications.map((application) => application.periodId))];
    const confirmedMeasurements = await this.prisma.progressMeasurement.findMany({
      where: { periodId: { in: periodIds }, status: 'CONFIRMED' },
      orderBy: { revisionNo: 'desc' },
      select: { id: true, periodId: true },
    });
    const latestConfirmedByPeriod = new Map<string, string>();
    for (const measurement of confirmedMeasurements) {
      if (!latestConfirmedByPeriod.has(measurement.periodId)) {
        latestConfirmedByPeriod.set(measurement.periodId, measurement.id);
      }
    }
    const items: DashboardStaleApplicationItem[] = [];
    for (const application of applications) {
      if (!application.currentRevisionId) {
        continue;
      }
      const revision = revisionById.get(application.currentRevisionId);
      if (!revision) {
        continue;
      }
      const staleFlags: string[] = [];
      if (latestConfirmedByPeriod.get(application.periodId) !== revision.measurementId) {
        staleFlags.push('MEASUREMENT_STALE');
      }
      if (
        application.contract.currentVersionId !== null &&
        application.contract.currentVersionId !== revision.contractVersionId
      ) {
        staleFlags.push('SOV_VERSION_STALE');
      }
      if (staleFlags.length === 0) {
        continue;
      }
      items.push({
        applicationId: application.id,
        number: application.number,
        status: application.status,
        contractId: application.contractId,
        contractNumber: application.contract.number,
        periodLabel: application.period.label,
        staleFlags,
        updatedAt: application.updatedAt,
      });
    }
    return items;
  }

  private async getOverdueCertificates(
    auth: AuthContext,
    todayStart: Date,
  ): Promise<DashboardOverdueCertificateItem[]> {
    const certificates = await this.prisma.paymentCertificate.findMany({
      where: {
        contract: { contractorOrgId: auth.organizationId },
        dueDate: { lt: todayStart },
      },
      orderBy: [{ dueDate: 'asc' }, { createdAt: 'asc' }],
      select: {
        id: true,
        certificateNo: true,
        invoiceNo: true,
        kind: true,
        dueDate: true,
        netPayable: true,
        contractId: true,
        contract: { select: { number: true } },
      },
    });
    if (certificates.length === 0) {
      return [];
    }
    const allocations = await this.prisma.paymentAllocation.findMany({
      where: {
        certificateId: { in: certificates.map((certificate) => certificate.id) },
        payment: { status: 'ACTIVE' },
      },
      select: { certificateId: true, direction: true, amount: true },
    });
    const paidByCertificate = new Map<string, bigint>();
    for (const allocation of allocations) {
      const signed = allocation.direction === 'ALLOCATE' ? allocation.amount : -allocation.amount;
      paidByCertificate.set(
        allocation.certificateId,
        (paidByCertificate.get(allocation.certificateId) ?? 0n) + signed,
      );
    }
    const items: DashboardOverdueCertificateItem[] = [];
    for (const certificate of certificates) {
      if (!certificate.dueDate) {
        continue;
      }
      const paidRaw = paidByCertificate.get(certificate.id) ?? 0n;
      const paid = paidRaw > 0n ? paidRaw : 0n;
      const outstandingRaw = certificate.netPayable - paid;
      if (outstandingRaw <= 0n) {
        continue;
      }
      const daysOverdue = Math.max(
        1,
        Math.floor((todayStart.getTime() - certificate.dueDate.getTime()) / DAY_MS),
      );
      items.push({
        certificateId: certificate.id,
        certificateNo: certificate.certificateNo,
        invoiceNo: certificate.invoiceNo,
        kind: certificate.kind,
        contractId: certificate.contractId,
        contractNumber: certificate.contract.number,
        dueDate: certificate.dueDate.toISOString().slice(0, 10),
        netPayable: toMoney(certificate.netPayable),
        paidAmount: toMoney(paid),
        outstanding: toMoney(outstandingRaw),
        daysOverdue,
      });
    }
    return items;
  }

  private async getRetentionReady(auth: AuthContext): Promise<DashboardRetentionReadyItem[]> {
    const contracts = await this.prisma.contract.findMany({
      where: { contractorOrgId: auth.organizationId },
      select: { id: true, number: true, title: true },
    });
    if (contracts.length === 0) {
      return [];
    }
    const contractIds = contracts.map((contract) => contract.id);
    const entries = await this.prisma.retentionLedgerEntry.findMany({
      where: { contractId: { in: contractIds } },
      select: { contractId: true, entryType: true, amount: true },
    });
    const heldByContract = new Map<string, bigint>();
    for (const entry of entries) {
      const signed = entry.entryType === 'WITHHELD' ? entry.amount : -entry.amount;
      heldByContract.set(entry.contractId, (heldByContract.get(entry.contractId) ?? 0n) + signed);
    }
    const heldContracts = contracts.filter(
      (contract) => (heldByContract.get(contract.id) ?? 0n) > 0n,
    );
    if (heldContracts.length === 0) {
      return [];
    }
    const heldIds = heldContracts.map((contract) => contract.id);
    const [events, releases] = await Promise.all([
      this.prisma.handoverEvent.findMany({
        where: { contractId: { in: heldIds }, status: 'CONFIRMED' },
        select: { contractId: true, kind: true, confirmedAt: true },
      }),
      this.prisma.paymentCertificate.findMany({
        where: { contractId: { in: heldIds }, kind: 'RETENTION_RELEASE' },
        select: { contractId: true, releaseMilestone: true },
      }),
    ]);
    const releasedKeys = new Set(
      releases
        .filter((release) => release.releaseMilestone !== null)
        .map((release) => `${release.contractId}:${release.releaseMilestone}`),
    );
    const contractById = new Map(heldContracts.map((contract) => [contract.id, contract] as const));
    const items: DashboardRetentionReadyItem[] = [];
    for (const event of events) {
      const contract = contractById.get(event.contractId);
      if (!contract) {
        continue;
      }
      if (releasedKeys.has(`${event.contractId}:${event.kind}`)) {
        continue;
      }
      items.push({
        contractId: contract.id,
        contractNumber: contract.number,
        contractTitle: contract.title,
        milestone: event.kind,
        heldBalance: toMoney(heldByContract.get(contract.id) ?? 0n),
        confirmedAt: event.confirmedAt,
      });
    }
    items.sort((a, b) => {
      if (a.contractNumber !== b.contractNumber) {
        return a.contractNumber.localeCompare(b.contractNumber);
      }
      return a.milestone.localeCompare(b.milestone);
    });
    return items;
  }

  private async getPendingHandoverEvents(
    auth: AuthContext,
  ): Promise<DashboardPendingHandoverItem[]> {
    const events = await this.prisma.handoverEvent.findMany({
      where: {
        contract: { contractorOrgId: auth.organizationId },
        status: 'PENDING_OWNER',
      },
      orderBy: { createdAt: 'asc' },
      include: { contract: { select: { number: true } } },
    });
    return events.map((event) => ({
      eventId: event.id,
      contractId: event.contractId,
      contractNumber: event.contract.number,
      kind: event.kind,
      eventDate: event.eventDate.toISOString().slice(0, 10),
      createdAt: event.createdAt,
    }));
  }
}
