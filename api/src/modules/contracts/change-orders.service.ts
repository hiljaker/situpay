import { Injectable } from '@nestjs/common';
import { Prisma, type ChangeOrderStatus } from '@prisma/client';
import { quantityTimesRateToRupiah, roundDivHalfUp } from '../../domain/money';
import { normalizePolicy } from '../../domain/policy';
import { ApiError, type ErrorDetail } from '../../platform/http/api-error';
import { PrismaService } from '../../platform/prisma/prisma.service';
import { ApprovalsService } from '../approvals/approvals.service';
import type { ApprovalRequestView } from '../approvals/approvals.service';
import { AuditService } from '../audit/audit.service';
import { DocumentsService } from '../documents/documents.service';
import { NotificationsService } from '../notifications/notifications.service';
import type { AuthContext } from '../identity/auth.types';
import type {
  ChangeOrderLineDto,
  CreateChangeOrderDto,
  OwnerDecisionDto,
  UpdateChangeOrderDto,
} from './dto/change-orders.dto';
import { NumberSequenceService } from './number-sequence.service';

export interface ChangeOrderLineView {
  id: string;
  sovCode: string;
  description: string;
  category: string | null;
  measurementMode: 'QUANTITY' | 'WEIGHT';
  unit: string | null;
  quantity: string | null;
  unitRate: string | null;
  amount: number;
  sortOrder: number;
}

export interface ChangeOrderView {
  id: string;
  contractId: string;
  number: string;
  title: string;
  reason: string;
  status: ChangeOrderStatus;
  revisionNo: number;
  effectiveDate: string | null;
  createdByUserId: string | null;
  submittedAt: Date | null;
  approvedAt: Date | null;
  rejectedAt: Date | null;
  cancelledAt: Date | null;
  ownerDecidedAt: Date | null;
  ownerDecidedByUserId: string | null;
  ownerDecisionComment: string | null;
  totalAmount: number;
  createdAt: Date;
  updatedAt: Date;
  lines: ChangeOrderLineView[];
}

export interface VariationPreviewView {
  changeOrderId: string;
  contractId: string;
  contractVersionNo: number;
  baselineContractSum: number;
  currentContractSum: number;
  addendumAmount: number;
  proposedContractSum: number;
  approvedVariationAmount: number;
  cumulativeVariationAmount: number;
  variationRatioBp: number;
  variationCap: { capPercentBp: number | null; enforcement: 'BLOCK' | 'WARN' | 'NONE' };
  exceedsCap: boolean;
  outcome: 'OK' | 'WARN' | 'BLOCK';
  warning: string | null;
}

interface NormalizedLine {
  sovCode: string;
  description: string;
  category: string | null;
  measurementMode: 'QUANTITY' | 'WEIGHT';
  unit: string | null;
  quantity: string | null;
  unitRate: string | null;
  amount: bigint;
  sortOrder: number;
}

const LINE_ORDER = [{ sortOrder: 'asc' as const }, { sovCode: 'asc' as const }];
const CANCELLABLE_STATUSES: ChangeOrderStatus[] = [
  'DRAFT',
  'CHANGES_REQUESTED',
  'INTERNAL_REVIEW',
  'OWNER_REVIEW',
];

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

function normalizeLine(raw: ChangeOrderLineDto, index: number): NormalizedLine {
  const sovCode = raw.sovCode.trim();
  const description = raw.description.trim();
  if (sovCode.length === 0 || description.length === 0) {
    throw ApiError.validation('Kode dan uraian baris addendum wajib diisi', [
      { field: `lines.${index}.sovCode`, reason: 'required' },
      { field: `lines.${index}.description`, reason: 'required' },
    ]);
  }
  const category = raw.category?.trim() ? raw.category.trim() : null;
  const unit = raw.unit?.trim() ? raw.unit.trim() : null;
  const sortOrder = raw.sortOrder ?? index;

  if (raw.measurementMode === 'QUANTITY') {
    if (raw.quantity === undefined || raw.unitRate === undefined) {
      throw ApiError.conflict(
        'SOV_ITEM_INVALID',
        'Baris QUANTITY membutuhkan quantity dan unitRate',
        [
          { field: `lines.${index}.quantity`, reason: 'required_for_quantity_mode' },
          { field: `lines.${index}.unitRate`, reason: 'required_for_quantity_mode' },
        ],
      );
    }
    let computed: bigint;
    try {
      computed = quantityTimesRateToRupiah(raw.quantity, raw.unitRate);
    } catch {
      throw ApiError.conflict('SOV_ITEM_INVALID', 'Format quantity atau unitRate tidak valid', [
        { field: `lines.${index}.quantity`, reason: 'invalid_decimal' },
        { field: `lines.${index}.unitRate`, reason: 'invalid_decimal' },
      ]);
    }
    if (computed <= 0n) {
      throw ApiError.conflict('SOV_ITEM_INVALID', 'Amount baris QUANTITY harus lebih dari 0', [
        { field: `lines.${index}.amount`, reason: 'must_be_positive' },
      ]);
    }
    if (raw.amount !== undefined && BigInt(raw.amount) !== computed) {
      const details: ErrorDetail[] = [
        {
          field: `lines.${index}.amount`,
          reason: 'must_equal_quantity_times_rate',
          expected: computed.toString(),
          actual: String(raw.amount),
        },
      ];
      throw ApiError.conflict(
        'SOV_ITEM_INVALID',
        'Amount tidak sama dengan quantity × unitRate',
        details,
      );
    }
    return {
      sovCode,
      description,
      category,
      measurementMode: 'QUANTITY',
      unit,
      quantity: raw.quantity,
      unitRate: raw.unitRate,
      amount: computed,
      sortOrder,
    };
  }

  if (raw.quantity !== undefined || raw.unitRate !== undefined) {
    const details: ErrorDetail[] = [];
    if (raw.quantity !== undefined) {
      details.push({ field: `lines.${index}.quantity`, reason: 'forbidden_for_weight_mode' });
    }
    if (raw.unitRate !== undefined) {
      details.push({ field: `lines.${index}.unitRate`, reason: 'forbidden_for_weight_mode' });
    }
    throw ApiError.conflict(
      'SOV_ITEM_INVALID',
      'Baris WEIGHT tidak boleh memiliki quantity atau unitRate',
      details,
    );
  }
  if (raw.amount === undefined) {
    throw ApiError.conflict('SOV_ITEM_INVALID', 'Baris WEIGHT membutuhkan amount', [
      { field: `lines.${index}.amount`, reason: 'required_for_weight_mode' },
    ]);
  }
  const amount = BigInt(raw.amount);
  if (amount === 0n) {
    throw ApiError.conflict('SOV_ITEM_INVALID', 'Amount baris WEIGHT tidak boleh nol', [
      { field: `lines.${index}.amount`, reason: 'must_not_be_zero' },
    ]);
  }
  return {
    sovCode,
    description,
    category,
    measurementMode: 'WEIGHT',
    unit,
    quantity: null,
    unitRate: null,
    amount,
    sortOrder,
  };
}

function normalizeLines(lines: ChangeOrderLineDto[]): NormalizedLine[] {
  const normalized: NormalizedLine[] = [];
  const seen = new Set<string>();
  lines.forEach((raw, index) => {
    const line = normalizeLine(raw, index);
    if (seen.has(line.sovCode)) {
      throw ApiError.conflict(
        'SOV_CODE_CONFLICT',
        'Kode item addendum duplikat dalam addendum yang sama',
        [
          {
            field: `lines.${index}.sovCode`,
            reason: 'duplicate_within_addendum',
            code: line.sovCode,
          },
        ],
      );
    }
    seen.add(line.sovCode);
    normalized.push(line);
  });
  return normalized;
}

function lineCreateData(line: NormalizedLine) {
  return {
    sovCode: line.sovCode,
    description: line.description,
    category: line.category,
    measurementMode: line.measurementMode,
    unit: line.unit,
    quantity: line.quantity === null ? null : new Prisma.Decimal(line.quantity),
    unitRate: line.unitRate === null ? null : new Prisma.Decimal(line.unitRate),
    amount: line.amount,
    sortOrder: line.sortOrder,
  };
}

@Injectable()
export class ChangeOrdersService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly sequences: NumberSequenceService,
    private readonly approvals: ApprovalsService,
    private readonly documents: DocumentsService,
    private readonly notifications: NotificationsService,
  ) {}

  async create(
    auth: AuthContext,
    contractId: string,
    dto: CreateChangeOrderDto,
  ): Promise<ChangeOrderView> {
    const contract = await this.prisma.contract.findFirst({
      where: { id: contractId, contractorOrgId: auth.organizationId },
    });
    if (!contract) {
      throw ApiError.notFound('Kontrak tidak ditemukan');
    }
    if (contract.status !== 'ACTIVE') {
      throw ApiError.conflict(
        'CONTRACT_NOT_ACTIVE',
        'Addendum hanya dapat dibuat untuk kontrak yang sudah aktif',
      );
    }
    const normalized = normalizeLines(dto.lines ?? []);
    const effectiveDate =
      dto.effectiveDate !== undefined ? parseDateOnly(dto.effectiveDate, 'effectiveDate') : null;

    const created = await this.prisma.$transaction(async (tx) => {
      await this.assertCodesAvailable(contract.id, normalized, tx);
      const sequence = await this.sequences.next(contract.id, 'CO', tx);
      const changeOrder = await tx.changeOrder.create({
        data: {
          contractId: contract.id,
          number: `CO-${contract.number}-${sequence}`,
          title: dto.title.trim(),
          reason: dto.reason.trim(),
          status: 'DRAFT',
          revisionNo: 1,
          effectiveDate,
          createdByUserId: auth.userId,
          lines: { create: normalized.map((line) => lineCreateData(line)) },
        },
        include: { lines: { orderBy: LINE_ORDER } },
      });
      const total = normalized.reduce((sum, line) => sum + line.amount, 0n);
      await this.audit.record({
        auth,
        entityType: 'ChangeOrder',
        entityId: changeOrder.id,
        action: 'change_order.created',
        summary: `Addendum ${changeOrder.number} dibuat (draft)`,
        metadata: {
          contractId: contract.id,
          totalAmount: total.toString(),
          lineCount: normalized.length,
          revisionNo: 1,
        },
        client: tx,
      });
      return changeOrder;
    });
    return this.toView(created);
  }

  async list(auth: AuthContext, contractId: string): Promise<ChangeOrderView[]> {
    const isOwner = auth.organizationType === 'OWNER';
    const contract = await this.prisma.contract.findFirst({
      where: isOwner
        ? {
            id: contractId,
            status: { in: ['ACTIVE', 'CLOSED'] },
            project: {
              ownerOrgId: auth.organizationId,
              ownerAccess: { some: { userId: auth.userId } },
            },
          }
        : { id: contractId, contractorOrgId: auth.organizationId },
      select: { id: true },
    });
    if (!contract) {
      throw ApiError.notFound('Kontrak tidak ditemukan');
    }
    const orders = await this.prisma.changeOrder.findMany({
      where: {
        contractId: contract.id,
        ...(isOwner ? { status: { notIn: ['DRAFT', 'INTERNAL_REVIEW'] as const } } : {}),
      },
      orderBy: { createdAt: 'asc' },
      include: { lines: { orderBy: LINE_ORDER } },
    });
    return orders.map((order) => this.toView(order));
  }

  async get(auth: AuthContext, changeOrderId: string): Promise<ChangeOrderView> {
    if (auth.organizationType === 'OWNER') {
      const order = await this.prisma.changeOrder.findFirst({
        where: {
          id: changeOrderId,
          status: { notIn: ['DRAFT', 'INTERNAL_REVIEW'] },
          contract: {
            status: { in: ['ACTIVE', 'CLOSED'] },
            project: {
              ownerOrgId: auth.organizationId,
              ownerAccess: { some: { userId: auth.userId } },
            },
          },
        },
        select: { id: true },
      });
      if (!order) {
        throw ApiError.notFound('Addendum tidak ditemukan');
      }
      const full = await this.prisma.changeOrder.findUniqueOrThrow({
        where: { id: order.id },
        include: { lines: { orderBy: LINE_ORDER } },
      });
      return this.toView(full);
    }
    const order = await this.findAccessible(auth, changeOrderId);
    const full = await this.prisma.changeOrder.findUniqueOrThrow({
      where: { id: order.id },
      include: { lines: { orderBy: LINE_ORDER } },
    });
    return this.toView(full);
  }

  async update(
    auth: AuthContext,
    changeOrderId: string,
    dto: UpdateChangeOrderDto,
  ): Promise<ChangeOrderView> {
    const existing = await this.findAccessible(auth, changeOrderId);
    if (existing.status !== 'DRAFT' && existing.status !== 'CHANGES_REQUESTED') {
      throw ApiError.conflict(
        'CHANGE_ORDER_NOT_EDITABLE',
        `Addendum berstatus ${existing.status} tidak dapat diubah`,
      );
    }
    if (
      dto.title === undefined &&
      dto.reason === undefined &&
      dto.effectiveDate === undefined &&
      dto.lines === undefined
    ) {
      throw ApiError.validation('Tidak ada perubahan yang dikirim', [
        { field: 'body', reason: 'empty_patch' },
      ]);
    }
    const normalized = dto.lines !== undefined ? normalizeLines(dto.lines) : null;
    let effectiveDate: Date | null | undefined;
    if (dto.effectiveDate !== undefined) {
      effectiveDate =
        dto.effectiveDate === null ? null : parseDateOnly(dto.effectiveDate, 'effectiveDate');
    }

    const updated = await this.prisma.$transaction(async (tx) => {
      if (normalized !== null) {
        await this.assertCodesAvailable(existing.contractId, normalized, tx);
      }
      const order = await tx.changeOrder.update({
        where: { id: existing.id },
        data: {
          ...(dto.title !== undefined ? { title: dto.title.trim() } : {}),
          ...(dto.reason !== undefined ? { reason: dto.reason.trim() } : {}),
          ...(effectiveDate !== undefined ? { effectiveDate } : {}),
          revisionNo: { increment: 1 },
          ...(existing.status === 'CHANGES_REQUESTED' ? { status: 'DRAFT' } : {}),
          ...(normalized !== null
            ? {
                lines: {
                  deleteMany: {},
                  create: normalized.map((line) => lineCreateData(line)),
                },
              }
            : {}),
        },
        include: { lines: { orderBy: LINE_ORDER } },
      });
      await this.audit.record({
        auth,
        entityType: 'ChangeOrder',
        entityId: order.id,
        action: 'change_order.updated',
        summary: `Addendum ${order.number} direvisi ke revisi ${order.revisionNo}`,
        metadata: {
          contractId: order.contractId,
          revisionNo: order.revisionNo,
          fields: Object.keys(dto).filter(
            (key) => dto[key as keyof UpdateChangeOrderDto] !== undefined,
          ),
          lineCount: order.lines.length,
        },
        client: tx,
      });
      return order;
    });
    return this.toView(updated);
  }

  async submit(auth: AuthContext, changeOrderId: string): Promise<ApprovalRequestView> {
    const existing = await this.findAccessible(auth, changeOrderId);
    if (existing.status !== 'DRAFT' && existing.status !== 'CHANGES_REQUESTED') {
      throw ApiError.conflict(
        'CHANGE_ORDER_NOT_SUBMITTABLE',
        `Addendum berstatus ${existing.status} tidak dapat diajukan ke approval`,
      );
    }
    const requestId = await this.prisma.$transaction(async (tx) => {
      const order = await tx.changeOrder.findFirst({
        where: { id: existing.id },
        include: {
          contract: {
            select: { id: true, status: true, project: { select: { name: true } } },
          },
          lines: { orderBy: LINE_ORDER },
        },
      });
      if (!order) {
        throw ApiError.notFound('Addendum tidak ditemukan');
      }
      if (order.contract.status !== 'ACTIVE') {
        throw ApiError.conflict(
          'CONTRACT_NOT_ACTIVE',
          'Addendum hanya dapat diajukan untuk kontrak aktif',
        );
      }
      if (order.lines.length === 0) {
        throw ApiError.conflict('EMPTY_ADDENDUM', 'Addendum membutuhkan minimal satu baris');
      }
      const existingCodes = await tx.sovItem.findMany({
        where: {
          contractId: order.contractId,
          code: { in: order.lines.map((line) => line.sovCode) },
        },
        select: { code: true },
      });
      if (existingCodes.length > 0) {
        throw ApiError.conflict(
          'SOV_CODE_CONFLICT',
          'Kode item SOV sudah dipakai pada kontrak ini',
          [
            {
              field: 'lines',
              reason: 'already_used_in_contract',
              code: existingCodes[0]?.code ?? '',
            },
          ],
        );
      }
      await tx.changeOrder.update({
        where: { id: order.id },
        data: { status: 'INTERNAL_REVIEW', submittedAt: new Date() },
      });
      const approval = await this.approvals.requestApproval(
        {
          organizationId: auth.organizationId,
          entityType: 'CHANGE_ORDER',
          entityId: order.id,
        },
        tx,
      );
      await this.audit.record({
        auth,
        entityType: 'ChangeOrder',
        entityId: order.id,
        action: 'change_order.submitted',
        summary: `Addendum ${order.number} diajukan ke approval internal`,
        metadata: {
          contractId: order.contractId,
          approvalRequestId: approval.id,
          approvalRevisionNo: approval.revisionNo,
          editRevisionNo: order.revisionNo,
        },
        client: tx,
      });
      await this.notifications.notifyContractor(tx, order.contractId, {
        type: 'CHANGE_ORDER_SUBMITTED',
        title: `Addendum ${order.number} disubmit`,
        body: `Addendum ${order.number} untuk proyek ${order.contract.project.name} diajukan ke approval internal.`,
        entityType: 'ChangeOrder',
        entityId: order.id,
      });
      return approval.id;
    });
    return this.approvals.get(auth, requestId);
  }

  async cancel(auth: AuthContext, changeOrderId: string): Promise<ChangeOrderView> {
    const existing = await this.findAccessible(auth, changeOrderId);
    if (!CANCELLABLE_STATUSES.includes(existing.status)) {
      throw ApiError.conflict(
        'CHANGE_ORDER_NOT_CANCELLABLE',
        `Addendum berstatus ${existing.status} tidak dapat dibatalkan`,
      );
    }
    const cancelled = await this.prisma.$transaction(async (tx) => {
      const now = new Date();
      const order = await tx.changeOrder.update({
        where: { id: existing.id },
        data: { status: 'CANCELLED', cancelledAt: now },
        include: { lines: { orderBy: LINE_ORDER } },
      });
      const openRequests = await tx.approvalRequest.findMany({
        where: {
          organizationId: auth.organizationId,
          entityType: 'CHANGE_ORDER',
          entityId: order.id,
          status: 'IN_PROGRESS',
        },
        select: { id: true },
      });
      if (openRequests.length > 0) {
        const requestIds = openRequests.map((request) => request.id);
        await tx.approvalStep.updateMany({
          where: { requestId: { in: requestIds }, status: 'PENDING' },
          data: { status: 'SKIPPED' },
        });
        await tx.approvalRequest.updateMany({
          where: { id: { in: requestIds } },
          data: { status: 'CANCELLED', closedAt: now },
        });
      }
      await this.audit.record({
        auth,
        entityType: 'ChangeOrder',
        entityId: order.id,
        action: 'change_order.cancelled',
        summary: `Addendum ${order.number} dibatalkan`,
        metadata: {
          contractId: order.contractId,
          cancelledApprovalRequestIds: openRequests.map((request) => request.id),
        },
        client: tx,
      });
      return order;
    });
    return this.toView(cancelled);
  }

  async preview(auth: AuthContext, changeOrderId: string): Promise<VariationPreviewView> {
    const order = await this.prisma.changeOrder.findFirst({
      where: { id: changeOrderId, contract: { contractorOrgId: auth.organizationId } },
      include: {
        lines: { orderBy: LINE_ORDER },
        contract: true,
      },
    });
    if (!order) {
      throw ApiError.notFound('Addendum tidak ditemukan');
    }
    const version = await this.prisma.contractVersion.findUnique({
      where: {
        contractId_versionNo: {
          contractId: order.contractId,
          versionNo: order.contract.currentVersionNo,
        },
      },
    });
    if (!version) {
      throw ApiError.conflict('CONTRACT_STATE_CONFLICT', 'Versi kontrak aktif tidak ditemukan');
    }
    const policy = normalizePolicy(version.policy, { allowIncompletePreset: true });
    const approved = await this.prisma.changeOrderLine.aggregate({
      where: {
        changeOrder: {
          contractId: order.contractId,
          status: 'APPROVED',
          id: { not: order.id },
        },
      },
      _sum: { amount: true },
    });
    const approvedAmount = approved._sum.amount ?? 0n;
    const addendumAmount = order.lines.reduce((sum, line) => sum + line.amount, 0n);
    const cumulative = approvedAmount + addendumAmount;
    const positiveVariation = cumulative > 0n ? cumulative : 0n;
    const baseline = order.contract.baselineContractSum;
    const ratioBp = baseline > 0n ? roundDivHalfUp(positiveVariation * 10_000n, baseline) : 0n;
    const cap = policy.variationCap;
    const exceedsCap =
      cap.capPercentBp !== null &&
      positiveVariation * 10_000n > BigInt(cap.capPercentBp) * baseline;
    const outcome: VariationPreviewView['outcome'] = !exceedsCap
      ? 'OK'
      : cap.enforcement === 'BLOCK'
        ? 'BLOCK'
        : cap.enforcement === 'WARN'
          ? 'WARN'
          : 'OK';
    const warning =
      outcome === 'WARN'
        ? 'Variasi kumulatif melampaui cap preset; addendum dapat disetujui dengan peringatan.'
        : outcome === 'BLOCK'
          ? 'Variasi kumulatif melampaui cap preset; addendum akan ditolak saat approval.'
          : null;

    return {
      changeOrderId: order.id,
      contractId: order.contractId,
      contractVersionNo: version.versionNo,
      baselineContractSum: toMoney(baseline),
      currentContractSum: toMoney(version.contractSum),
      addendumAmount: toMoney(addendumAmount),
      proposedContractSum: toMoney(version.contractSum + addendumAmount),
      approvedVariationAmount: toMoney(approvedAmount),
      cumulativeVariationAmount: toMoney(cumulative),
      variationRatioBp: Number(ratioBp),
      variationCap: { capPercentBp: cap.capPercentBp, enforcement: cap.enforcement },
      exceedsCap,
      outcome,
      warning,
    };
  }

  async ownerDecision(
    auth: AuthContext,
    changeOrderId: string,
    dto: OwnerDecisionDto,
  ): Promise<ChangeOrderView> {
    const comment = dto.comment?.trim() ?? '';
    if (dto.decision !== 'APPROVE' && comment.length === 0) {
      throw ApiError.validation('Komentar wajib diisi untuk REQUEST_CHANGES atau REJECT', [
        { field: 'comment', reason: 'required_for_decision' },
      ]);
    }
    const storedComment = comment.length > 0 ? comment : null;

    await this.prisma.$transaction(async (tx) => {
      const candidate = await tx.changeOrder.findFirst({
        where: {
          id: changeOrderId,
          // Draft & internal-review addenda are not exposed to the owner portal.
          status: { notIn: ['DRAFT', 'INTERNAL_REVIEW'] },
          contract: {
            project: {
              ownerOrgId: auth.organizationId,
              ownerAccess: { some: { userId: auth.userId } },
            },
          },
        },
        select: { id: true, contractId: true },
      });
      if (!candidate) {
        throw ApiError.notFound('Addendum tidak ditemukan');
      }
      // Serialize with other addendum approvals on the same contract.
      await tx.$queryRaw`SELECT id FROM contracts WHERE id = ${candidate.contractId}::uuid FOR UPDATE`;
      await tx.$queryRaw`SELECT id FROM change_orders WHERE id = ${candidate.id}::uuid FOR UPDATE`;
      const order = await tx.changeOrder.findUniqueOrThrow({
        where: { id: candidate.id },
        include: { lines: { orderBy: LINE_ORDER } },
      });
      if (order.status !== 'OWNER_REVIEW') {
        throw ApiError.conflict(
          'CHANGE_ORDER_NOT_IN_OWNER_REVIEW',
          `Addendum berstatus ${order.status} tidak menunggu keputusan owner`,
        );
      }
      const contract = await tx.contract.findUniqueOrThrow({
        where: { id: order.contractId },
        include: { project: { select: { name: true } } },
      });
      const now = new Date();
      const decisionData = {
        ownerDecidedAt: now,
        ownerDecidedByUserId: auth.userId,
        ownerDecisionComment: storedComment,
      };

      if (dto.decision === 'REQUEST_CHANGES') {
        await tx.changeOrder.update({
          where: { id: order.id },
          data: { ...decisionData, status: 'CHANGES_REQUESTED' },
        });
        await this.audit.record({
          auth,
          organizationId: contract.contractorOrgId,
          entityType: 'ChangeOrder',
          entityId: order.id,
          action: 'change_order.owner_changes_requested',
          summary: `Owner meminta perubahan addendum ${order.number}`,
          metadata: { contractId: contract.id, comment: storedComment },
          client: tx,
        });
        await this.notifications.notifyContractor(tx, contract.id, {
          type: 'CHANGE_ORDER_CHANGES_REQUESTED',
          title: `Owner meminta perubahan addendum ${order.number}`,
          body: `Owner meminta perubahan pada addendum ${order.number} untuk proyek ${contract.project.name}.`,
          entityType: 'ChangeOrder',
          entityId: order.id,
        });
        return;
      }

      if (dto.decision === 'REJECT') {
        await tx.changeOrder.update({
          where: { id: order.id },
          data: { ...decisionData, status: 'REJECTED', rejectedAt: now },
        });
        await this.audit.record({
          auth,
          organizationId: contract.contractorOrgId,
          entityType: 'ChangeOrder',
          entityId: order.id,
          action: 'change_order.owner_rejected',
          summary: `Owner menolak addendum ${order.number}`,
          metadata: { contractId: contract.id, comment: storedComment },
          client: tx,
        });
        await this.notifications.notifyContractor(tx, contract.id, {
          type: 'CHANGE_ORDER_REJECTED',
          title: `Addendum ${order.number} ditolak owner`,
          body: `Owner menolak addendum ${order.number} untuk proyek ${contract.project.name}.`,
          entityType: 'ChangeOrder',
          entityId: order.id,
        });
        return;
      }

      if (contract.status !== 'ACTIVE') {
        throw ApiError.conflict(
          'CONTRACT_NOT_ACTIVE',
          'Addendum hanya dapat disetujui untuk kontrak aktif',
        );
      }
      const currentVersion = await tx.contractVersion.findUnique({
        where: {
          contractId_versionNo: {
            contractId: contract.id,
            versionNo: contract.currentVersionNo,
          },
        },
      });
      if (!currentVersion) {
        throw ApiError.conflict('CONTRACT_STATE_CONFLICT', 'Versi kontrak aktif tidak ditemukan');
      }
      const policy = normalizePolicy(currentVersion.policy, { allowIncompletePreset: true });
      const addendumAmount = order.lines.reduce((sum, line) => sum + line.amount, 0n);
      const newContractSum = currentVersion.contractSum + addendumAmount;
      if (newContractSum <= 0n) {
        throw ApiError.conflict(
          'CONTRACT_SUM_INVALID',
          'Nilai kontrak setelah addendum harus lebih dari 0',
          [
            {
              field: 'contractSum',
              reason: 'must_be_positive',
              proposedContractSum: newContractSum.toString(),
            },
          ],
        );
      }
      const conflicts = await tx.sovItem.findMany({
        where: {
          contractId: contract.id,
          code: { in: order.lines.map((line) => line.sovCode) },
        },
        select: { code: true },
      });
      if (conflicts.length > 0) {
        throw ApiError.conflict(
          'SOV_CODE_CONFLICT',
          'Kode item SOV sudah dipakai pada kontrak ini',
          [
            {
              field: 'lines',
              reason: 'already_used_in_contract',
              code: conflicts[0]?.code ?? '',
            },
          ],
        );
      }

      const approvedAgg = await tx.changeOrderLine.aggregate({
        where: {
          changeOrder: {
            contractId: contract.id,
            status: 'APPROVED',
            id: { not: order.id },
          },
        },
        _sum: { amount: true },
      });
      const approvedVariation = approvedAgg._sum.amount ?? 0n;
      const cumulative = approvedVariation + addendumAmount;
      const positive = cumulative > 0n ? cumulative : 0n;
      const baseline = contract.baselineContractSum;
      const ratioBp = baseline > 0n ? roundDivHalfUp(positive * 10_000n, baseline) : 0n;
      const cap = policy.variationCap;
      const exceedsCap =
        cap.capPercentBp !== null && positive * 10_000n > BigInt(cap.capPercentBp) * baseline;
      if (exceedsCap && cap.enforcement === 'BLOCK') {
        throw ApiError.conflict(
          'VARIATION_CAP_EXCEEDED',
          'Variasi kumulatif melebihi cap kebijakan kontrak',
          [
            {
              field: 'variationCap.capPercentBp',
              reason: 'variation_cap_exceeded',
              capPercentBp: cap.capPercentBp,
              variationRatioBp: Number(ratioBp),
              enforcement: cap.enforcement,
            },
          ],
        );
      }
      const variationWarning = exceedsCap && cap.enforcement === 'WARN';
      const newVersionNo = contract.currentVersionNo + 1;
      const effectiveDate =
        order.effectiveDate ??
        new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
      const newVersion = await tx.contractVersion.create({
        data: {
          contractId: contract.id,
          versionNo: newVersionNo,
          contractSum: newContractSum,
          // Snapshot kebijakan tidak berubah oleh addendum (CT-07).
          policy: policy as unknown as Prisma.InputJsonObject,
          sourceChangeOrderId: order.id,
          effectiveDate,
          approvedAt: now,
        },
      });
      for (const line of order.lines) {
        await tx.sovItem.create({
          data: {
            contractId: contract.id,
            code: line.sovCode,
            description: line.description,
            category: line.category,
            measurementMode: line.measurementMode,
            unit: line.unit,
            quantity: line.quantity,
            unitRate: line.unitRate,
            amount: line.amount,
            addedInVersionNo: newVersionNo,
            sourceChangeOrderId: order.id,
            sortOrder: line.sortOrder,
          },
        });
      }
      const itemSum = await tx.sovItem.aggregate({
        where: { contractId: contract.id, addedInVersionNo: { lte: newVersionNo } },
        _sum: { amount: true },
      });
      if ((itemSum._sum.amount ?? 0n) !== newContractSum) {
        throw ApiError.conflict(
          'CONTRACT_STATE_CONFLICT',
          'Total item SOV tidak sama dengan nilai kontrak versi baru',
        );
      }
      await tx.contract.update({
        where: { id: contract.id },
        data: { currentVersionId: newVersion.id, currentVersionNo: newVersionNo },
      });
      await tx.changeOrder.update({
        where: { id: order.id },
        data: { ...decisionData, status: 'APPROVED', approvedAt: now },
      });

      const staleRevisionIds = await this.markStaleDraftApplications(
        tx,
        contract.id,
        newVersion.id,
      );
      const metadata = {
        contractId: contract.id,
        versionNo: newVersionNo,
        previousVersionNo: contract.currentVersionNo,
        previousContractSum: currentVersion.contractSum.toString(),
        addendumAmount: addendumAmount.toString(),
        contractSum: newContractSum.toString(),
        cumulativeVariationAmount: cumulative.toString(),
        variationRatioBp: Number(ratioBp),
        variationCap: cap,
        variationCapWarning: variationWarning,
        staleApplicationRevisionIds: staleRevisionIds,
        comment: storedComment,
      };
      await this.audit.record({
        auth,
        organizationId: contract.contractorOrgId,
        entityType: 'ChangeOrder',
        entityId: order.id,
        action: 'change_order.approved',
        summary: `Addendum ${order.number} disetujui owner; kontrak menjadi versi ${newVersionNo}`,
        metadata,
        client: tx,
      });
      if (variationWarning) {
        await this.audit.record({
          auth,
          organizationId: contract.contractorOrgId,
          entityType: 'ChangeOrder',
          entityId: order.id,
          action: 'change_order.variation_cap_warning',
          summary: `Variasi kumulatif addendum ${order.number} melampaui cap kebijakan (WARN)`,
          metadata,
          client: tx,
        });
      }
      await this.documents.createChangeOrderDocument(tx, order.id);
      await this.notifications.notifyContractor(tx, contract.id, {
        type: 'CHANGE_ORDER_APPROVED',
        title: `Addendum ${order.number} disetujui owner`,
        body: `Addendum ${order.number} untuk proyek ${contract.project.name} disetujui owner; kontrak menjadi versi ${newVersionNo}.`,
        entityType: 'ChangeOrder',
        entityId: order.id,
      });
    });

    const updated = await this.prisma.changeOrder.findUniqueOrThrow({
      where: { id: changeOrderId },
      include: { lines: { orderBy: LINE_ORDER } },
    });
    return this.toView(updated);
  }

  private async markStaleDraftApplications(
    tx: Prisma.TransactionClient,
    contractId: string,
    newVersionId: string,
  ): Promise<string[]> {
    const drafts = await tx.paymentApplication.findMany({
      where: { contractId, status: { in: ['DRAFT', 'CHANGES_REQUESTED'] } },
      select: { id: true, currentRevisionId: true },
    });
    const marked: string[] = [];
    for (const application of drafts) {
      let revisionId = application.currentRevisionId;
      if (!revisionId) {
        const latest = await tx.paymentApplicationRevision.findFirst({
          where: { applicationId: application.id },
          orderBy: { revisionNo: 'desc' },
          select: { id: true },
        });
        revisionId = latest?.id ?? null;
      }
      if (!revisionId) {
        continue;
      }
      const revision = await tx.paymentApplicationRevision.findUnique({
        where: { id: revisionId },
        select: { contractVersionId: true, staleFlags: true },
      });
      if (
        !revision ||
        revision.contractVersionId === newVersionId ||
        revision.staleFlags.includes('SOV_VERSION_STALE')
      ) {
        continue;
      }
      await tx.paymentApplicationRevision.update({
        where: { id: revisionId },
        data: { staleFlags: { push: 'SOV_VERSION_STALE' } },
      });
      marked.push(revisionId);
    }
    return marked;
  }

  private async findAccessible(auth: AuthContext, changeOrderId: string) {
    const order = await this.prisma.changeOrder.findFirst({
      where: { id: changeOrderId, contract: { contractorOrgId: auth.organizationId } },
    });
    if (!order) {
      throw ApiError.notFound('Addendum tidak ditemukan');
    }
    return order;
  }

  private async assertCodesAvailable(
    contractId: string,
    lines: NormalizedLine[],
    client: Prisma.TransactionClient,
  ): Promise<void> {
    if (lines.length === 0) {
      return;
    }
    const existing = await client.sovItem.findMany({
      where: { contractId, code: { in: lines.map((line) => line.sovCode) } },
      select: { code: true },
    });
    if (existing.length > 0) {
      const conflict = existing[0];
      throw ApiError.conflict('SOV_CODE_CONFLICT', 'Kode item SOV sudah dipakai pada kontrak ini', [
        {
          field: 'lines',
          reason: 'already_used_in_contract',
          code: conflict?.code ?? '',
        },
      ]);
    }
  }

  private toView(order: {
    id: string;
    contractId: string;
    number: string;
    title: string;
    reason: string;
    status: ChangeOrderStatus;
    revisionNo: number;
    effectiveDate: Date | null;
    createdByUserId: string | null;
    submittedAt: Date | null;
    approvedAt: Date | null;
    rejectedAt: Date | null;
    cancelledAt: Date | null;
    ownerDecidedAt: Date | null;
    ownerDecidedByUserId: string | null;
    ownerDecisionComment: string | null;
    createdAt: Date;
    updatedAt: Date;
    lines: {
      id: string;
      sovCode: string;
      description: string;
      category: string | null;
      measurementMode: 'QUANTITY' | 'WEIGHT';
      unit: string | null;
      quantity: Prisma.Decimal | null;
      unitRate: Prisma.Decimal | null;
      amount: bigint;
      sortOrder: number;
    }[];
  }): ChangeOrderView {
    const total = order.lines.reduce((sum, line) => sum + line.amount, 0n);
    return {
      id: order.id,
      contractId: order.contractId,
      number: order.number,
      title: order.title,
      reason: order.reason,
      status: order.status,
      revisionNo: order.revisionNo,
      effectiveDate: order.effectiveDate ? toDateOnly(order.effectiveDate) : null,
      createdByUserId: order.createdByUserId,
      submittedAt: order.submittedAt,
      approvedAt: order.approvedAt,
      rejectedAt: order.rejectedAt,
      cancelledAt: order.cancelledAt,
      ownerDecidedAt: order.ownerDecidedAt,
      ownerDecidedByUserId: order.ownerDecidedByUserId,
      ownerDecisionComment: order.ownerDecisionComment,
      totalAmount: toMoney(total),
      createdAt: order.createdAt,
      updatedAt: order.updatedAt,
      lines: order.lines.map((line) => ({
        id: line.id,
        sovCode: line.sovCode,
        description: line.description,
        category: line.category,
        measurementMode: line.measurementMode,
        unit: line.unit,
        quantity: line.quantity?.toString() ?? null,
        unitRate: line.unitRate?.toString() ?? null,
        amount: toMoney(line.amount),
        sortOrder: line.sortOrder,
      })),
    };
  }
}
