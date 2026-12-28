import { Injectable } from '@nestjs/common';
import { Prisma, type BillingPeriodStatus } from '@prisma/client';
import { ApiError, type ErrorDetail } from '../../platform/http/api-error';
import { PrismaService } from '../../platform/prisma/prisma.service';
import { AuditService } from '../audit/audit.service';
import type { AuthContext } from '../identity/auth.types';
import type { ClosePeriodDto, CreatePeriodDto, UpdatePeriodDto } from './dto/periods.dto';

export interface BillingPeriodView {
  id: string;
  contractId: string;
  sequence: number;
  label: string;
  startDate: string;
  endDate: string;
  cutoffDate: string;
  status: BillingPeriodStatus;
  closedAt: Date | null;
  closedByUserId: string | null;
  createdByUserId: string | null;
  createdAt: Date;
  updatedAt: Date;
}

const ACTIVE_APPLICATION_STATUSES = [
  'DRAFT',
  'INTERNAL_REVIEW',
  'OWNER_REVIEW',
  'CHANGES_REQUESTED',
] as const;

function parseDateOnly(value: string, field: string): Date {
  const date = new Date(`${value}T00:00:00.000Z`);
  if (Number.isNaN(date.getTime()) || date.toISOString().slice(0, 10) !== value) {
    throw ApiError.validation('Tanggal tidak valid', [{ field, reason: 'invalid_date' }]);
  }
  return date;
}

function toDateOnly(date: Date): string {
  return date.toISOString().slice(0, 10);
}

/** Date-only "today" in GMT+7 (Asia/Jakarta). */
function todayGmt7(): string {
  return new Date(Date.now() + 7 * 60 * 60 * 1000).toISOString().slice(0, 10);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

@Injectable()
export class PeriodsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  async create(
    auth: AuthContext,
    contractId: string,
    dto: CreatePeriodDto,
  ): Promise<BillingPeriodView> {
    const startDate = parseDateOnly(dto.startDate, 'startDate');
    const endDate = parseDateOnly(dto.endDate, 'endDate');
    const cutoffDate =
      dto.cutoffDate !== undefined ? parseDateOnly(dto.cutoffDate, 'cutoffDate') : endDate;
    this.validateDates(startDate, endDate, cutoffDate);

    try {
      const period = await this.prisma.$transaction(async (tx) => {
        await tx.$queryRaw`
          SELECT id FROM contracts
          WHERE id = ${contractId}::uuid AND contractor_org_id = ${auth.organizationId}::uuid
          FOR UPDATE
        `;
        const contract = await tx.contract.findFirst({
          where: { id: contractId, contractorOrgId: auth.organizationId },
          select: { id: true, status: true },
        });
        if (!contract) {
          throw ApiError.notFound('Kontrak tidak ditemukan');
        }
        if (contract.status !== 'ACTIVE') {
          throw ApiError.conflict(
            'CONTRACT_NOT_ACTIVE',
            'Periode baru hanya dapat dibuat untuk kontrak aktif',
          );
        }
        const open = await tx.billingPeriod.findFirst({
          where: { contractId: contract.id, status: 'OPEN' },
          select: { id: true, label: true, sequence: true },
        });
        if (open) {
          throw ApiError.conflict(
            'PERIOD_ALREADY_OPEN',
            'Masih ada periode OPEN untuk kontrak ini',
            [
              {
                field: 'contractId',
                reason: 'period_already_open',
                periodId: open.id,
                label: open.label,
                sequence: open.sequence,
              },
            ],
          );
        }
        const latest = await tx.billingPeriod.findFirst({
          where: { contractId: contract.id },
          orderBy: { sequence: 'desc' },
          select: { id: true, sequence: true, endDate: true },
        });
        if (latest && startDate.getTime() <= latest.endDate.getTime()) {
          throw ApiError.conflict(
            'PERIOD_OVERLAP',
            'Periode baru harus mulai setelah tanggal selesai periode terakhir',
            [
              {
                field: 'startDate',
                reason: 'overlaps_previous_period',
                previousPeriodId: latest.id,
                previousEndDate: toDateOnly(latest.endDate),
              },
            ],
          );
        }
        const created = await tx.billingPeriod.create({
          data: {
            contractId: contract.id,
            sequence: (latest?.sequence ?? 0) + 1,
            label: dto.label.trim(),
            startDate,
            endDate,
            cutoffDate,
            status: 'OPEN',
            createdByUserId: auth.userId,
          },
        });
        await this.audit.record({
          auth,
          entityType: 'BillingPeriod',
          entityId: created.id,
          action: 'billing_period.created',
          summary: `Periode ${created.label} (${created.sequence}) dibuat untuk kontrak`,
          metadata: {
            contractId: contract.id,
            sequence: created.sequence,
            startDate: toDateOnly(startDate),
            endDate: toDateOnly(endDate),
            cutoffDate: toDateOnly(cutoffDate),
          },
          client: tx,
        });
        return created;
      });
      return this.toView(period);
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
        throw ApiError.conflict('PERIOD_ALREADY_OPEN', 'Masih ada periode OPEN untuk kontrak ini');
      }
      throw error;
    }
  }

  async list(auth: AuthContext, contractId: string): Promise<BillingPeriodView[]> {
    const contract = await this.findVisibleContract(auth, contractId);
    const periods = await this.prisma.billingPeriod.findMany({
      where: { contractId: contract.id },
      orderBy: { sequence: 'asc' },
    });
    return periods.map((period) => this.toView(period));
  }

  async get(auth: AuthContext, periodId: string): Promise<BillingPeriodView> {
    const period = await this.prisma.billingPeriod.findFirst({
      where: { id: periodId, contract: this.contractVisibilityWhere(auth) },
    });
    if (!period) {
      throw ApiError.notFound('Periode tidak ditemukan');
    }
    return this.toView(period);
  }

  async update(
    auth: AuthContext,
    periodId: string,
    dto: UpdatePeriodDto,
  ): Promise<BillingPeriodView> {
    if (
      dto.label === undefined &&
      dto.startDate === undefined &&
      dto.endDate === undefined &&
      dto.cutoffDate === undefined
    ) {
      throw ApiError.validation('Tidak ada perubahan yang dikirim', [
        { field: 'body', reason: 'empty_patch' },
      ]);
    }
    const updated = await this.prisma.$transaction(async (tx) => {
      const candidate = await tx.billingPeriod.findFirst({
        where: { id: periodId, contract: { contractorOrgId: auth.organizationId } },
        select: { id: true, contractId: true },
      });
      if (!candidate) {
        throw ApiError.notFound('Periode tidak ditemukan');
      }
      await tx.$queryRaw`
        SELECT id FROM billing_periods WHERE id = ${candidate.id}::uuid FOR UPDATE
      `;
      const period = await tx.billingPeriod.findUniqueOrThrow({ where: { id: candidate.id } });
      if (period.status !== 'OPEN') {
        throw ApiError.conflict('PERIOD_CLOSED', 'Periode yang sudah ditutup tidak dapat diubah');
      }
      const startDate =
        dto.startDate !== undefined ? parseDateOnly(dto.startDate, 'startDate') : period.startDate;
      const endDate =
        dto.endDate !== undefined ? parseDateOnly(dto.endDate, 'endDate') : period.endDate;
      const cutoffDate =
        dto.cutoffDate !== undefined
          ? parseDateOnly(dto.cutoffDate, 'cutoffDate')
          : period.cutoffDate;
      this.validateDates(startDate, endDate, cutoffDate);

      const previous = await tx.billingPeriod.findFirst({
        where: { contractId: period.contractId, sequence: { lt: period.sequence } },
        orderBy: { sequence: 'desc' },
        select: { id: true, endDate: true },
      });
      if (previous && startDate.getTime() <= previous.endDate.getTime()) {
        throw ApiError.conflict(
          'PERIOD_OVERLAP',
          'Tanggal mulai periode bertumpang tindih dengan periode sebelumnya',
          [
            {
              field: 'startDate',
              reason: 'overlaps_previous_period',
              previousPeriodId: previous.id,
              previousEndDate: toDateOnly(previous.endDate),
            },
          ],
        );
      }
      const next = await tx.billingPeriod.findFirst({
        where: { contractId: period.contractId, sequence: { gt: period.sequence } },
        orderBy: { sequence: 'asc' },
        select: { id: true, startDate: true },
      });
      if (next && endDate.getTime() >= next.startDate.getTime()) {
        throw ApiError.conflict(
          'PERIOD_OVERLAP',
          'Tanggal selesai periode bertumpang tindih dengan periode berikutnya',
          [
            {
              field: 'endDate',
              reason: 'overlaps_next_period',
              nextPeriodId: next.id,
              nextStartDate: toDateOnly(next.startDate),
            },
          ],
        );
      }

      const saved = await tx.billingPeriod.update({
        where: { id: period.id },
        data: {
          ...(dto.label !== undefined ? { label: dto.label.trim() } : {}),
          startDate,
          endDate,
          cutoffDate,
        },
      });
      await this.audit.record({
        auth,
        entityType: 'BillingPeriod',
        entityId: saved.id,
        action: 'billing_period.updated',
        summary: `Periode ${saved.label} diperbarui`,
        metadata: {
          contractId: saved.contractId,
          fields: Object.keys(dto).filter((key) => dto[key as keyof UpdatePeriodDto] !== undefined),
        },
        client: tx,
      });
      return saved;
    });
    return this.toView(updated);
  }

  async close(
    auth: AuthContext,
    periodId: string,
    dto: ClosePeriodDto,
  ): Promise<BillingPeriodView> {
    if (dto.confirm !== true) {
      throw ApiError.validation('Konfirmasi eksplisit diperlukan untuk menutup periode', [
        { field: 'confirm', reason: 'must_be_true' },
      ]);
    }
    const closed = await this.prisma.$transaction(async (tx) => {
      const candidate = await tx.billingPeriod.findFirst({
        where: { id: periodId, contract: { contractorOrgId: auth.organizationId } },
        select: { id: true, contractId: true },
      });
      if (!candidate) {
        throw ApiError.notFound('Periode tidak ditemukan');
      }
      await tx.$queryRaw`
        SELECT id FROM contracts WHERE id = ${candidate.contractId}::uuid FOR UPDATE
      `;
      await tx.$queryRaw`
        SELECT id FROM billing_periods WHERE id = ${candidate.id}::uuid FOR UPDATE
      `;
      const period = await tx.billingPeriod.findUniqueOrThrow({ where: { id: candidate.id } });
      if (period.status !== 'OPEN') {
        throw ApiError.conflict('PERIOD_CLOSED', 'Periode sudah ditutup');
      }

      const blockers: ErrorDetail[] = [];
      const activeApplications = await tx.paymentApplication.findMany({
        where: { periodId: period.id, status: { in: [...ACTIVE_APPLICATION_STATUSES] } },
        select: { id: true, number: true, status: true },
      });
      for (const application of activeApplications) {
        blockers.push({
          reason: 'active_payment_application',
          applicationId: application.id,
          number: application.number,
          status: application.status,
        });
      }

      const draftMeasurements = await tx.progressMeasurement.findMany({
        where: { periodId: period.id, status: 'DRAFT' },
        select: { id: true, revisionNo: true },
      });
      for (const measurement of draftMeasurements) {
        blockers.push({
          reason: 'draft_measurement',
          measurementId: measurement.id,
          revisionNo: measurement.revisionNo,
        });
      }

      const pendingJobs = await tx.job.findMany({
        where: { status: 'PENDING', type: 'DOCUMENT_RENDER' },
        select: { id: true, payload: true },
      });
      for (const job of pendingJobs) {
        if (
          isRecord(job.payload) &&
          job.payload.entityType === 'BILLING_PERIOD' &&
          job.payload.entityId === period.id
        ) {
          blockers.push({ reason: 'pending_document_job', jobId: job.id.toString() });
        }
      }

      if (blockers.length > 0) {
        throw ApiError.conflict(
          'PERIOD_CLOSE_BLOCKED',
          'Periode tidak dapat ditutup karena masih memiliki pekerjaan aktif',
          blockers,
        );
      }

      const now = new Date();
      const saved = await tx.billingPeriod.update({
        where: { id: period.id },
        data: { status: 'CLOSED', closedAt: now, closedByUserId: auth.userId },
      });
      await this.audit.record({
        auth,
        entityType: 'BillingPeriod',
        entityId: saved.id,
        action: 'billing_period.closed',
        summary: `Periode ${saved.label} ditutup`,
        metadata: {
          contractId: saved.contractId,
          sequence: saved.sequence,
          cutoffDate: toDateOnly(saved.cutoffDate),
        },
        client: tx,
      });
      return saved;
    });
    return this.toView(closed);
  }

  private validateDates(startDate: Date, endDate: Date, cutoffDate: Date): void {
    if (endDate.getTime() < startDate.getTime()) {
      throw ApiError.validation('Tanggal selesai periode tidak boleh sebelum tanggal mulai', [
        { field: 'endDate', reason: 'before_start_date' },
      ]);
    }
    if (cutoffDate.getTime() < startDate.getTime() || cutoffDate.getTime() > endDate.getTime()) {
      throw ApiError.conflict(
        'INVALID_PERIOD_CUTOFF',
        'cutoff_date harus di dalam rentang periode',
        [
          {
            field: 'cutoffDate',
            reason: 'outside_period_range',
            startDate: toDateOnly(startDate),
            endDate: toDateOnly(endDate),
            cutoffDate: toDateOnly(cutoffDate),
          },
        ],
      );
    }
    const today = todayGmt7();
    if (toDateOnly(cutoffDate) > today) {
      throw ApiError.conflict('INVALID_PERIOD_CUTOFF', 'cutoff_date tidak boleh di masa depan', [
        { field: 'cutoffDate', reason: 'in_future', cutoffDate: toDateOnly(cutoffDate), today },
      ]);
    }
  }

  private contractVisibilityWhere(auth: AuthContext): Prisma.ContractWhereInput {
    if (auth.organizationType === 'OWNER') {
      return {
        status: { in: ['ACTIVE', 'CLOSED'] },
        project: {
          ownerOrgId: auth.organizationId,
          ownerAccess: { some: { userId: auth.userId } },
        },
      };
    }
    return { contractorOrgId: auth.organizationId };
  }

  private async findVisibleContract(
    auth: AuthContext,
    contractId: string,
  ): Promise<{ id: string }> {
    const contract = await this.prisma.contract.findFirst({
      where: { id: contractId, ...this.contractVisibilityWhere(auth) },
      select: { id: true },
    });
    if (!contract) {
      throw ApiError.notFound('Kontrak tidak ditemukan');
    }
    return contract;
  }

  private toView(period: {
    id: string;
    contractId: string;
    sequence: number;
    label: string;
    startDate: Date;
    endDate: Date;
    cutoffDate: Date;
    status: BillingPeriodStatus;
    closedAt: Date | null;
    closedByUserId: string | null;
    createdByUserId: string | null;
    createdAt: Date;
    updatedAt: Date;
  }): BillingPeriodView {
    return {
      id: period.id,
      contractId: period.contractId,
      sequence: period.sequence,
      label: period.label,
      startDate: toDateOnly(period.startDate),
      endDate: toDateOnly(period.endDate),
      cutoffDate: toDateOnly(period.cutoffDate),
      status: period.status,
      closedAt: period.closedAt,
      closedByUserId: period.closedByUserId,
      createdByUserId: period.createdByUserId,
      createdAt: period.createdAt,
      updatedAt: period.updatedAt,
    };
  }
}
