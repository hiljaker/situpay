import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { proportionBasisPoints } from '../../domain/money';
import { ApiError } from '../../platform/http/api-error';
import { PrismaService } from '../../platform/prisma/prisma.service';
import { AuditService } from '../audit/audit.service';
import type { AuthContext } from '../identity/auth.types';
import {
  advancePercentBp,
  computeAdvanceAmount,
  evaluatePolicy,
  mergePolicyPatch,
  normalizePolicy,
} from '../../domain/policy';
import type { ContractPolicy, PolicyEvaluation } from '../../domain/policy';
import type {
  ActivateContractDto,
  CreateContractDto,
  UpdateContractDto,
  ValidatePolicyDto,
} from './dto/contracts.dto';

export interface VersionSovItemView {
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

export interface VersionSovView {
  contractId: string;
  versionNo: number;
  contractSum: number;
  totalAmount: number;
  itemCount: number;
  items: VersionSovItemView[];
}

export interface ContractVersionView {
  id: string;
  contractId: string;
  versionNo: number;
  contractSum: number;
  policy: unknown;
  sourceChangeOrderId: string | null;
  effectiveDate: string;
  approvedAt: Date | null;
  createdAt: Date;
}

export interface ContractView {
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
  activatedAt: Date | null;
  closedAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
  project: {
    id: string;
    code: string;
    name: string;
    ownerOrg: { id: string; name: string } | null;
  };
  versions: ContractVersionView[];
}

function toDateOnly(date: Date): string {
  return date.toISOString().slice(0, 10);
}

function parseDateOnly(value: string, field: string): Date {
  const date = new Date(`${value}T00:00:00.000Z`);
  if (Number.isNaN(date.getTime()) || date.toISOString().slice(0, 10) !== value) {
    throw ApiError.validation('Tanggal tidak valid', [{ field, reason: 'invalid_date' }]);
  }
  return date;
}

function toMoney(value: bigint): number {
  if (value > BigInt(Number.MAX_SAFE_INTEGER) || value < BigInt(Number.MIN_SAFE_INTEGER)) {
    throw new Error('Nominal di luar rentang aman JSON');
  }
  return Number(value);
}

// ContractPolicy is a plain JSON object; Prisma's InputJsonObject requires an index signature.
function policyJson(policy: ContractPolicy): Prisma.InputJsonObject {
  return policy as unknown as Prisma.InputJsonObject;
}

@Injectable()
export class ContractsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  async create(
    auth: AuthContext,
    projectId: string,
    dto: CreateContractDto,
  ): Promise<ContractView> {
    const project = await this.prisma.project.findFirst({
      where: { id: projectId, contractorOrgId: auth.organizationId },
    });
    if (!project) {
      throw ApiError.notFound('Proyek tidak ditemukan');
    }
    const existing = await this.prisma.contract.findFirst({ where: { projectId } });
    if (existing) {
      throw ApiError.conflict('PROJECT_ALREADY_HAS_CONTRACT', 'Proyek sudah memiliki kontrak');
    }

    const dates = this.validateDates(dto.startDate, dto.plannedCompletionDate);
    const policy = normalizePolicy(dto.policy ?? {}, {
      baselineContractSum: BigInt(dto.baselineContractSum),
    });

    try {
      const contract = await this.prisma.$transaction(async (tx) => {
        const created = await tx.contract.create({
          data: {
            projectId: projectId,
            contractorOrgId: auth.organizationId,
            number: dto.number.trim(),
            title: dto.title.trim(),
            status: 'DRAFT',
            baselineContractSum: BigInt(dto.baselineContractSum),
            startDate: dates.startDate,
            plannedCompletionDate: dates.plannedCompletionDate,
            defectLiabilityMonths: dto.defectLiabilityMonths ?? 0,
          },
        });
        const version = await tx.contractVersion.create({
          data: {
            contractId: created.id,
            versionNo: 0,
            contractSum: created.baselineContractSum,
            policy: policyJson(policy),
            effectiveDate: dates.startDate,
          },
        });
        return tx.contract.update({
          where: { id: created.id },
          data: { currentVersionId: version.id, currentVersionNo: 0 },
          include: this.includeView(),
        });
      });

      await this.audit.record({
        auth,
        entityType: 'Contract',
        entityId: contract.id,
        action: 'contract.created',
        summary: `Kontrak ${contract.number} dibuat (draft)`,
      });
      return this.toView(contract);
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
        throw ApiError.conflict('CONTRACT_NUMBER_CONFLICT', 'Nomor kontrak sudah dipakai');
      }
      throw error;
    }
  }

  async update(
    auth: AuthContext,
    contractId: string,
    dto: UpdateContractDto,
  ): Promise<ContractView> {
    const contract = await this.prisma.contract.findFirst({
      where: { id: contractId, contractorOrgId: auth.organizationId },
      include: { versions: { where: { versionNo: 0 } } },
    });
    if (!contract) {
      throw ApiError.notFound('Kontrak tidak ditemukan');
    }
    if (contract.status !== 'DRAFT') {
      throw ApiError.conflict('CONTRACT_NOT_DRAFT', 'Hanya kontrak draft yang dapat diubah');
    }
    const baseVersion = contract.versions[0];
    if (!baseVersion) {
      throw ApiError.conflict('CONTRACT_STATE_CONFLICT', 'Versi baseline kontrak tidak ditemukan');
    }

    const startDateValue = dto.startDate ?? toDateOnly(contract.startDate);
    const plannedValue = dto.plannedCompletionDate ?? toDateOnly(contract.plannedCompletionDate);
    const dates = this.validateDates(startDateValue, plannedValue);
    const baselineContractSum = BigInt(
      dto.baselineContractSum ?? toMoney(contract.baselineContractSum),
    );
    // Patch merges over the current snapshot so partial updates keep untouched fields
    // (e.g. government providerCategory). Re-validate the merged result against the new sum.
    const policyInput =
      dto.policy !== undefined
        ? mergePolicyPatch(
            normalizePolicy(baseVersion.policy, { allowIncompletePreset: true }),
            dto.policy,
          )
        : baseVersion.policy;
    const policy = normalizePolicy(policyInput, { baselineContractSum });

    const updated = await this.prisma.$transaction(async (tx) => {
      await tx.contractVersion.update({
        where: { id: baseVersion.id },
        data: {
          contractSum: baselineContractSum,
          policy: policyJson(policy),
          effectiveDate: dates.startDate,
        },
      });
      return tx.contract.update({
        where: { id: contract.id },
        data: {
          ...(dto.title !== undefined ? { title: dto.title.trim() } : {}),
          startDate: dates.startDate,
          plannedCompletionDate: dates.plannedCompletionDate,
          ...(dto.defectLiabilityMonths !== undefined
            ? { defectLiabilityMonths: dto.defectLiabilityMonths }
            : {}),
          baselineContractSum,
        },
        include: this.includeView(),
      });
    });

    await this.audit.record({
      auth,
      entityType: 'Contract',
      entityId: contract.id,
      action: 'contract.updated',
      summary: `Kontrak ${contract.number} diperbarui`,
      metadata: { fields: Object.keys(dto) },
    });
    return this.toView(updated);
  }

  async get(auth: AuthContext, contractId: string): Promise<ContractView> {
    const contract = await this.prisma.contract.findFirst({
      where: this.contractVisibilityWhere(auth, contractId),
      include: this.includeView(),
    });
    if (!contract) {
      throw ApiError.notFound('Kontrak tidak ditemukan');
    }
    return this.toView(contract);
  }

  async listVersions(auth: AuthContext, contractId: string): Promise<ContractVersionView[]> {
    const contract = await this.requireVisibleContract(auth, contractId);
    const versions = await this.prisma.contractVersion.findMany({
      where: { contractId: contract.id },
      orderBy: { versionNo: 'asc' },
    });
    return versions.map((version) => this.toVersionView(version));
  }

  async getVersion(
    auth: AuthContext,
    contractId: string,
    versionNo: number,
  ): Promise<ContractVersionView> {
    this.validateVersionNo(versionNo);
    const contract = await this.requireVisibleContract(auth, contractId);
    const version = await this.prisma.contractVersion.findUnique({
      where: { contractId_versionNo: { contractId: contract.id, versionNo } },
    });
    if (!version) {
      throw ApiError.notFound('Versi kontrak tidak ditemukan');
    }
    return this.toVersionView(version);
  }

  async getVersionSov(
    auth: AuthContext,
    contractId: string,
    versionNo: number,
  ): Promise<VersionSovView> {
    this.validateVersionNo(versionNo);
    const contract = await this.requireVisibleContract(auth, contractId);
    const version = await this.prisma.contractVersion.findUnique({
      where: { contractId_versionNo: { contractId: contract.id, versionNo } },
    });
    if (!version) {
      throw ApiError.notFound('Versi kontrak tidak ditemukan');
    }
    const items = await this.prisma.sovItem.findMany({
      where: { contractId: contract.id, addedInVersionNo: { lte: versionNo } },
      orderBy: [{ sortOrder: 'asc' }, { code: 'asc' }],
    });
    const total = items.reduce((sum, item) => sum + item.amount, 0n);
    return {
      contractId: contract.id,
      versionNo: version.versionNo,
      contractSum: toMoney(version.contractSum),
      totalAmount: toMoney(total),
      itemCount: items.length,
      items: items.map((item) => ({
        id: item.id,
        code: item.code,
        description: item.description,
        category: item.category,
        measurementMode: item.measurementMode,
        unit: item.unit,
        quantity: item.quantity?.toString() ?? null,
        unitRate: item.unitRate?.toString() ?? null,
        amount: toMoney(item.amount),
        weightBp: Number(proportionBasisPoints(item.amount, version.contractSum)),
        addedInVersionNo: item.addedInVersionNo,
        sourceChangeOrderId: item.sourceChangeOrderId,
        sortOrder: item.sortOrder,
      })),
    };
  }

  async activate(
    auth: AuthContext,
    contractId: string,
    dto: ActivateContractDto,
  ): Promise<ContractView> {
    await this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM contracts WHERE id = ${contractId}::uuid FOR UPDATE`;
      const contract = await tx.contract.findFirst({
        where: { id: contractId, contractorOrgId: auth.organizationId },
        include: {
          project: { select: { ownerOrgId: true } },
          sovItems: { select: { id: true, amount: true } },
          versions: { where: { versionNo: 0 } },
        },
      });
      if (!contract) {
        throw ApiError.notFound('Kontrak tidak ditemukan');
      }
      if (contract.status !== 'DRAFT') {
        throw ApiError.conflict('CONTRACT_NOT_DRAFT', 'Kontrak sudah tidak berstatus draft');
      }
      if (!contract.project.ownerOrgId) {
        throw ApiError.conflict(
          'OWNER_ORG_REQUIRED',
          'Proyek belum memiliki organisasi owner; atur owner org sebelum aktivasi',
        );
      }
      if (contract.sovItems.length === 0) {
        throw ApiError.conflict('SOV_REQUIRED', 'Kontrak membutuhkan minimal satu item SOV');
      }
      const totalSov = contract.sovItems.reduce((sum, item) => sum + item.amount, 0n);
      if (totalSov !== contract.baselineContractSum) {
        throw ApiError.conflict(
          'SOV_TOTAL_MISMATCH',
          'Total item SOV tidak sama dengan nilai kontrak',
          [
            {
              field: 'baselineContractSum',
              expected: contract.baselineContractSum.toString(),
              actual: totalSov.toString(),
            },
          ],
        );
      }
      if (BigInt(dto.expectedContractSum) !== contract.baselineContractSum) {
        throw ApiError.conflict(
          'CONTRACT_SUM_MISMATCH',
          'Nilai kontrak yang dikonfirmasi tidak cocok',
        );
      }
      const baseVersion = contract.versions[0];
      if (!baseVersion) {
        throw ApiError.conflict(
          'CONTRACT_STATE_CONFLICT',
          'Versi baseline kontrak tidak ditemukan',
        );
      }
      const policy = normalizePolicy(baseVersion.policy, {
        baselineContractSum: contract.baselineContractSum,
      });
      const percent = advancePercentBp(policy);
      const advanceAmount = computeAdvanceAmount(contract.baselineContractSum, percent);
      const now = new Date();

      await tx.contractVersion.update({
        where: { id: baseVersion.id },
        data: { approvedAt: now },
      });
      await tx.contract.update({
        where: { id: contract.id },
        data: { status: 'ACTIVE', activatedAt: now, activatedByUserId: auth.userId },
      });
      if (advanceAmount > 0n) {
        await tx.advanceLedgerEntry.create({
          data: {
            contractId: contract.id,
            entryType: 'ESTABLISHED',
            amount: advanceAmount,
            createdByUserId: auth.userId,
          },
        });
      }
      await this.audit.record({
        auth,
        entityType: 'Contract',
        entityId: contract.id,
        action: 'contract.activated',
        summary: `Kontrak ${contract.number} diaktivasi`,
        metadata: {
          advancePercentBp: percent,
          advanceAmount: advanceAmount.toString(),
          versionNo: 0,
        },
        client: tx,
      });
    });

    return this.get(auth, contractId);
  }

  async close(auth: AuthContext, contractId: string): Promise<ContractView> {
    await this.prisma.$transaction(async (tx) => {
      const candidate = await tx.contract.findFirst({
        where: { id: contractId, contractorOrgId: auth.organizationId },
        select: { id: true },
      });
      if (!candidate) {
        throw ApiError.notFound('Kontrak tidak ditemukan');
      }
      await tx.$queryRaw`
        SELECT id FROM contracts WHERE id = ${candidate.id}::uuid FOR UPDATE
      `;
      const contract = await tx.contract.findUniqueOrThrow({ where: { id: candidate.id } });
      if (contract.status === 'CLOSED') {
        throw ApiError.conflict('CONTRACT_STATE_CONFLICT', 'Kontrak sudah berstatus CLOSED');
      }
      if (contract.status !== 'ACTIVE') {
        throw ApiError.conflict(
          'CONTRACT_STATE_CONFLICT',
          `Hanya kontrak ACTIVE yang dapat ditutup (status ${contract.status})`,
        );
      }
      const blockers: { code: string; message: string; [key: string]: unknown }[] = [];
      const fho = await tx.handoverEvent.findFirst({
        where: { contractId: contract.id, kind: 'FHO', status: 'CONFIRMED' },
        select: { id: true },
      });
      if (!fho) {
        blockers.push({
          code: 'FHO_NOT_CONFIRMED',
          message: 'Event FHO belum dikonfirmasi owner',
        });
      }
      const openPeriods = await tx.billingPeriod.count({
        where: { contractId: contract.id, status: 'OPEN' },
      });
      if (openPeriods > 0) {
        blockers.push({
          code: 'PERIODS_NOT_CLOSED',
          message: `${openPeriods} periode termin masih OPEN`,
          count: openPeriods,
        });
      }
      const runningApplications = await tx.paymentApplication.count({
        where: {
          contractId: contract.id,
          status: { in: ['DRAFT', 'INTERNAL_REVIEW', 'CHANGES_REQUESTED', 'OWNER_REVIEW'] },
        },
      });
      if (runningApplications > 0) {
        blockers.push({
          code: 'PAYMENT_APPLICATIONS_IN_PROGRESS',
          message: `${runningApplications} pengajuan pembayaran masih berjalan`,
          count: runningApplications,
        });
      }
      const retentionEntries = await tx.retentionLedgerEntry.findMany({
        where: { contractId: contract.id },
        select: { entryType: true, amount: true },
      });
      let retentionBalance = 0n;
      for (const entry of retentionEntries) {
        retentionBalance += entry.entryType === 'WITHHELD' ? entry.amount : -entry.amount;
      }
      if (retentionBalance > 0n) {
        blockers.push({
          code: 'RETENTION_BALANCE_OUTSTANDING',
          message: `Saldo retensi masih ${toMoney(retentionBalance)}`,
          balance: toMoney(retentionBalance),
        });
      }
      if (blockers.length > 0) {
        throw ApiError.conflict(
          'CONTRACT_CLOSE_BLOCKED',
          'Prasyarat penutupan kontrak belum terpenuhi',
          blockers,
        );
      }
      const now = new Date();
      await tx.contract.update({
        where: { id: contract.id },
        data: { status: 'CLOSED', closedAt: now, closedByUserId: auth.userId },
      });
      await this.audit.record({
        auth,
        organizationId: contract.contractorOrgId,
        entityType: 'Contract',
        entityId: contract.id,
        action: 'contract.closed',
        summary: `Kontrak ${contract.number} ditutup`,
        metadata: {
          contractId: contract.id,
          contractNumber: contract.number,
          closedAt: now.toISOString(),
          fhoEventId: fho?.id ?? null,
        },
        client: tx,
      });
    });
    return this.get(auth, contractId);
  }

  async validateDraftPolicy(
    auth: AuthContext,
    contractId: string,
    dto: ValidatePolicyDto,
  ): Promise<PolicyEvaluation> {
    const contract = await this.prisma.contract.findFirst({
      where: { id: contractId, contractorOrgId: auth.organizationId },
      include: { versions: { where: { versionNo: 0 } } },
    });
    if (!contract) {
      throw ApiError.notFound('Kontrak tidak ditemukan');
    }
    if (contract.status !== 'DRAFT') {
      throw ApiError.conflict('CONTRACT_NOT_DRAFT', 'Hanya kontrak draft yang dapat divalidasi');
    }
    const baseVersion = contract.versions[0];
    if (!baseVersion) {
      throw ApiError.conflict('CONTRACT_STATE_CONFLICT', 'Versi baseline kontrak tidak ditemukan');
    }
    const baselineContractSum = BigInt(
      dto.baselineContractSum ?? toMoney(contract.baselineContractSum),
    );
    return evaluatePolicy(dto.policy !== undefined ? dto.policy : baseVersion.policy, {
      baselineContractSum,
    });
  }

  /** Owner portal sees only active/closed contracts of projects they have access to. */
  private contractVisibilityWhere(
    auth: AuthContext,
    contractId: string,
  ): Prisma.ContractWhereInput {
    if (auth.organizationType === 'OWNER') {
      return {
        id: contractId,
        status: { in: ['ACTIVE', 'CLOSED'] },
        project: {
          ownerOrgId: auth.organizationId,
          ownerAccess: { some: { userId: auth.userId } },
        },
      };
    }
    return { id: contractId, contractorOrgId: auth.organizationId };
  }

  private async requireVisibleContract(
    auth: AuthContext,
    contractId: string,
  ): Promise<{ id: string }> {
    const contract = await this.prisma.contract.findFirst({
      where: this.contractVisibilityWhere(auth, contractId),
      select: { id: true },
    });
    if (!contract) {
      throw ApiError.notFound('Kontrak tidak ditemukan');
    }
    return contract;
  }

  private validateVersionNo(versionNo: number): void {
    if (!Number.isInteger(versionNo) || versionNo < 0) {
      throw ApiError.validation('versionNo tidak valid', [
        { field: 'versionNo', reason: 'invalid' },
      ]);
    }
  }

  private validateDates(
    startDateRaw: string,
    plannedRaw: string,
  ): { startDate: Date; plannedCompletionDate: Date } {
    const startDate = parseDateOnly(startDateRaw, 'startDate');
    const plannedCompletionDate = parseDateOnly(plannedRaw, 'plannedCompletionDate');
    if (plannedCompletionDate.getTime() < startDate.getTime()) {
      throw ApiError.validation('Tanggal selesai tidak boleh sebelum tanggal mulai', [
        { field: 'plannedCompletionDate', reason: 'before_start_date' },
      ]);
    }
    return { startDate, plannedCompletionDate };
  }

  private includeView() {
    return {
      project: {
        select: {
          id: true,
          code: true,
          name: true,
          ownerOrg: { select: { id: true, name: true } },
        },
      },
      versions: { orderBy: { versionNo: 'asc' as const } },
    };
  }

  private toVersionView(version: {
    id: string;
    contractId: string;
    versionNo: number;
    contractSum: bigint;
    policy: Prisma.JsonValue;
    sourceChangeOrderId: string | null;
    effectiveDate: Date;
    approvedAt: Date | null;
    createdAt: Date;
  }): ContractVersionView {
    return {
      id: version.id,
      contractId: version.contractId,
      versionNo: version.versionNo,
      contractSum: toMoney(version.contractSum),
      policy: version.policy,
      sourceChangeOrderId: version.sourceChangeOrderId,
      effectiveDate: toDateOnly(version.effectiveDate),
      approvedAt: version.approvedAt,
      createdAt: version.createdAt,
    };
  }

  private toView(contract: {
    id: string;
    projectId: string;
    number: string;
    title: string;
    status: string;
    baselineContractSum: bigint;
    currentVersionNo: number;
    currentVersionId: string | null;
    startDate: Date;
    plannedCompletionDate: Date;
    defectLiabilityMonths: number;
    activatedAt: Date | null;
    closedAt: Date | null;
    createdAt: Date;
    updatedAt: Date;
    project: {
      id: string;
      code: string;
      name: string;
      ownerOrg: { id: string; name: string } | null;
    };
    versions: {
      id: string;
      contractId: string;
      versionNo: number;
      contractSum: bigint;
      policy: Prisma.JsonValue;
      sourceChangeOrderId: string | null;
      effectiveDate: Date;
      approvedAt: Date | null;
      createdAt: Date;
    }[];
  }): ContractView {
    return {
      id: contract.id,
      projectId: contract.projectId,
      number: contract.number,
      title: contract.title,
      status: contract.status,
      baselineContractSum: toMoney(contract.baselineContractSum),
      currentVersionNo: contract.currentVersionNo,
      currentVersionId: contract.currentVersionId,
      startDate: toDateOnly(contract.startDate),
      plannedCompletionDate: toDateOnly(contract.plannedCompletionDate),
      defectLiabilityMonths: contract.defectLiabilityMonths,
      activatedAt: contract.activatedAt,
      closedAt: contract.closedAt,
      createdAt: contract.createdAt,
      updatedAt: contract.updatedAt,
      project: contract.project,
      versions: contract.versions.map((version) => this.toVersionView(version)),
    };
  }
}
