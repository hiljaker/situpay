import { Injectable } from '@nestjs/common';
import {
  Prisma,
  type AdjustmentCategory,
  type PaymentApplicationKind,
  type PaymentApplicationStatus,
} from '@prisma/client';
import { computeProgressCertificate, type AdjustmentInput } from '../../domain/billing-engine';
import {
  parseScaledDecimal,
  quantityTimesRateToRupiah,
  weightedValueToRupiah,
} from '../../domain/money';
import { normalizePolicy } from '../../domain/policy';
import { ApiError, type ErrorDetail } from '../../platform/http/api-error';
import { PrismaService } from '../../platform/prisma/prisma.service';
import { ApprovalsService } from '../approvals/approvals.service';
import type { ApprovalRequestView } from '../approvals/approvals.service';
import { AuditService } from '../audit/audit.service';
import { DocumentsService } from '../documents/documents.service';
import { NotificationsService } from '../notifications/notifications.service';
import { NumberSequenceService } from '../contracts/number-sequence.service';
import type { AuthContext } from '../identity/auth.types';
import { TaxRuleSetsService } from '../tax/tax-rule-sets.service';
import type {
  CreateApplicationRevisionDto,
  ListPaymentApplicationsQueryDto,
  PaymentApplicationOwnerDecisionDto,
  UpdateApplicationDraftDto,
} from './dto/payment-applications.dto';

export interface ApplicationLineView {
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

export interface ApplicationAdjustmentView {
  id: string;
  category: AdjustmentCategory;
  description: string;
  amount: number;
  affectsInvoiceDpp: boolean;
  referenceCertificateId: string | null;
  metadata: unknown;
  sortOrder: number;
}

export interface ApplicationRevisionView {
  id: string;
  revisionNo: number;
  contractVersionId: string;
  contractVersionNo: number;
  measurementId: string;
  measurementRevisionNo: number;
  changeReason: string | null;
  staleFlags: string[];
  isStale: boolean;
  createdAt: Date;
  lines: ApplicationLineView[];
  adjustments: ApplicationAdjustmentView[];
}

export interface CertifiedLineView {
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
  kind: PaymentApplicationKind;
  status: PaymentApplicationStatus;
  currentRevisionId: string | null;
  currentRevisionNo: number;
  createdByUserId: string | null;
  createdAt: Date;
  updatedAt: Date;
  submittedAt: Date | null;
  certifiedAt: Date | null;
  currentRevision: ApplicationRevisionView | null;
  revisionHistory: {
    id: string;
    revisionNo: number;
    contractVersionId: string;
    measurementId: string;
    changeReason: string | null;
    staleFlags: string[];
    createdAt: Date;
  }[];
  totals: {
    claimedCumValue: number;
    prevCertifiedCumValue: number;
    claimedCurrentValue: number;
  };
  latestDecision: {
    status: string;
    comment: string | null;
    decidedAt: Date | null;
  } | null;
  ownerDecision: string | null;
  ownerDecisionComment: string | null;
  ownerDecidedAt: Date | null;
  ownerDecidedByUserId: string | null;
  certifiedByUserId: string | null;
  certifiedLines: CertifiedLineView[] | null;
  certificate: CertificateSummaryView | null;
}

export interface CertificateSummaryView {
  id: string;
  certificateNo: string;
  invoiceNo: string | null;
  issueDate: string;
  dueDate: string | null;
  netPayable: number;
}

export interface ApplicationPreviewView {
  applicationId: string;
  revisionId: string;
  revisionNo: number;
  status: PaymentApplicationStatus;
  isEstimate: true;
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
  adjustments: ApplicationAdjustmentView[];
}

const ACTIVE_APPLICATION_STATUSES: PaymentApplicationStatus[] = [
  'DRAFT',
  'INTERNAL_REVIEW',
  'CHANGES_REQUESTED',
  'OWNER_REVIEW',
  'CERTIFIED',
];

const APPLICATION_INCLUDE = {
  period: true,
  revisions: {
    orderBy: { revisionNo: 'asc' as const },
    include: {
      contractVersion: {
        select: { id: true, versionNo: true, contractSum: true, policy: true },
      },
      measurement: {
        select: { id: true, revisionNo: true, status: true, lines: true },
      },
      lines: { include: { sovItem: true } },
      adjustments: { orderBy: { sortOrder: 'asc' as const } },
    },
  },
} satisfies Prisma.PaymentApplicationInclude;

type ApplicationWithDetails = Prisma.PaymentApplicationGetPayload<{
  include: typeof APPLICATION_INCLUDE;
}>;
type RevisionWithDetails = ApplicationWithDetails['revisions'][number];

function toMoney(value: bigint): number {
  if (value > BigInt(Number.MAX_SAFE_INTEGER) || value < BigInt(Number.MIN_SAFE_INTEGER)) {
    throw new Error('Nominal di luar rentang aman JSON');
  }
  return Number(value);
}

function parseCertifiedLines(raw: Prisma.JsonValue | null): CertifiedLineView[] | null {
  if (!Array.isArray(raw)) {
    return null;
  }
  const result: CertifiedLineView[] = [];
  for (const entry of raw) {
    if (typeof entry !== 'object' || entry === null || Array.isArray(entry)) {
      return null;
    }
    const record = entry as Record<string, unknown>;
    if (typeof record.sovItemId !== 'string' || typeof record.certifiedCumValue !== 'number') {
      continue;
    }
    result.push({
      sovItemId: record.sovItemId,
      certifiedCumQty: typeof record.certifiedCumQty === 'string' ? record.certifiedCumQty : null,
      certifiedCumBp: typeof record.certifiedCumBp === 'number' ? record.certifiedCumBp : null,
      certifiedCumValue: record.certifiedCumValue,
      note: typeof record.note === 'string' ? record.note : null,
    });
  }
  return result;
}

function jsonBigInt(value: unknown): unknown {
  if (typeof value === 'bigint') {
    return value.toString();
  }
  if (Array.isArray(value)) {
    return value.map((entry) => jsonBigInt(entry));
  }
  if (value !== null && typeof value === 'object') {
    const record = value as Record<string, unknown>;
    const result: Record<string, unknown> = {};
    for (const [key, entry] of Object.entries(record)) {
      result[key] = jsonBigInt(entry);
    }
    return result;
  }
  return value;
}

function todayGmt7(): string {
  return new Date(Date.now() + 7 * 60 * 60 * 1000).toISOString().slice(0, 10);
}

@Injectable()
export class PaymentApplicationsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly sequences: NumberSequenceService,
    private readonly taxRuleSets: TaxRuleSetsService,
    private readonly approvals: ApprovalsService,
    private readonly documents: DocumentsService,
    private readonly notifications: NotificationsService,
  ) {}

  async createDraft(auth: AuthContext, periodId: string): Promise<PaymentApplicationView> {
    const candidate = await this.prisma.billingPeriod.findFirst({
      where: { id: periodId, contract: { contractorOrgId: auth.organizationId } },
      select: { id: true },
    });
    if (!candidate) {
      throw ApiError.notFound('Periode tidak ditemukan');
    }

    const applicationId = await this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`
        SELECT id FROM billing_periods WHERE id = ${candidate.id}::uuid FOR UPDATE
      `;
      const period = await tx.billingPeriod.findUniqueOrThrow({
        where: { id: candidate.id },
        include: { contract: true },
      });
      if (period.status !== 'OPEN') {
        throw ApiError.conflict('PERIOD_CLOSED', 'Periode sudah ditutup');
      }
      const measurement = await tx.progressMeasurement.findFirst({
        where: { periodId: period.id, status: 'CONFIRMED' },
        orderBy: { revisionNo: 'desc' },
        include: { lines: true, contractVersion: true },
      });
      if (!measurement) {
        throw ApiError.conflict(
          'MEASUREMENT_NOT_CONFIRMED',
          'Pengajuan membutuhkan pengukuran berstatus CONFIRMED pada periode ini',
        );
      }
      const existing = await tx.paymentApplication.findFirst({
        where: {
          contractId: period.contractId,
          periodId: period.id,
          kind: 'PROGRESS',
          status: { in: ACTIVE_APPLICATION_STATUSES },
        },
        select: { id: true, number: true, status: true },
      });
      if (existing) {
        throw ApiError.conflict(
          'APPLICATION_ACTIVE_EXISTS',
          'Sudah ada pengajuan aktif untuk periode ini',
          [
            {
              field: 'periodId',
              reason: 'active_application_exists',
              applicationId: existing.id,
              number: existing.number,
              status: existing.status,
            },
          ],
        );
      }

      const items = await tx.sovItem.findMany({
        where: {
          contractId: period.contractId,
          addedInVersionNo: { lte: measurement.contractVersion.versionNo },
        },
        orderBy: [{ sortOrder: 'asc' }, { code: 'asc' }],
      });
      const measurementLineByItem = new Map(
        measurement.lines.map((line) => [line.sovItemId, line] as const),
      );
      const latestCertificate = await tx.paymentCertificate.findFirst({
        where: { contractId: period.contractId, kind: 'PROGRESS' },
        orderBy: [{ issueDate: 'desc' }, { createdAt: 'desc' }],
        include: { lines: true },
      });
      const certifiedByItem = new Map(
        (latestCertificate?.lines ?? []).map((line) => [line.sovItemId, line] as const),
      );
      const staleFlags = await this.computeStaleFlags(tx, {
        periodId: period.id,
        contractVersionId: measurement.contractVersionId,
        measurementId: measurement.id,
        contractCurrentVersionId: period.contract.currentVersionId,
      });
      const sequence = await this.sequences.next(period.contractId, 'PA', tx);
      const application = await tx.paymentApplication.create({
        data: {
          contractId: period.contractId,
          periodId: period.id,
          number: `PA-${period.contract.number}-${sequence}`,
          kind: 'PROGRESS',
          status: 'DRAFT',
          currentRevisionNo: 1,
          createdByUserId: auth.userId,
        },
      });
      const lineData = items.map((item) => {
        const earnedLine = measurementLineByItem.get(item.id);
        const certifiedLine = certifiedByItem.get(item.id);
        if (item.measurementMode === 'QUANTITY') {
          return {
            sovItemId: item.id,
            claimedCumQty: earnedLine?.cumQty ?? new Prisma.Decimal(0),
            claimedCumBp: null,
            claimedCumValue: earnedLine?.earnedCumValue ?? 0n,
            prevCertifiedCumQty: certifiedLine?.certifiedCumQty ?? new Prisma.Decimal(0),
            prevCertifiedCumBp: null,
            prevCertifiedCumValue: certifiedLine?.certifiedCumValue ?? 0n,
            sortOrder: item.sortOrder,
          };
        }
        return {
          sovItemId: item.id,
          claimedCumQty: null,
          claimedCumBp: earnedLine?.cumPercentBp ?? 0,
          claimedCumValue: earnedLine?.earnedCumValue ?? 0n,
          prevCertifiedCumQty: null,
          prevCertifiedCumBp: certifiedLine?.certifiedCumBp ?? 0,
          prevCertifiedCumValue: certifiedLine?.certifiedCumValue ?? 0n,
          sortOrder: item.sortOrder,
        };
      });
      const revision = await tx.paymentApplicationRevision.create({
        data: {
          applicationId: application.id,
          revisionNo: 1,
          contractVersionId: measurement.contractVersionId,
          measurementId: measurement.id,
          staleFlags,
          createdByUserId: auth.userId,
          lines: { create: lineData },
        },
      });
      await tx.paymentApplication.update({
        where: { id: application.id },
        data: { currentRevisionId: revision.id },
      });
      await this.audit.record({
        auth,
        entityType: 'PaymentApplication',
        entityId: application.id,
        action: 'payment_application.created',
        summary: `Draft pengajuan ${application.number} dibuat (prefill dari pengukuran revisi ${measurement.revisionNo})`,
        metadata: {
          contractId: period.contractId,
          periodId: period.id,
          revisionNo: 1,
          measurementId: measurement.id,
          measurementRevisionNo: measurement.revisionNo,
          contractVersionNo: measurement.contractVersion.versionNo,
          lineCount: lineData.length,
          staleFlags,
        },
        client: tx,
      });
      return application.id;
    });
    return this.viewById(applicationId);
  }

  async list(
    auth: AuthContext,
    contractId: string,
    query: ListPaymentApplicationsQueryDto,
  ): Promise<PaymentApplicationView[]> {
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
    if (isOwner) {
      const visibleStatuses: PaymentApplicationStatus[] = [
        'OWNER_REVIEW',
        'CHANGES_REQUESTED',
        'CERTIFIED',
        'REJECTED',
        'CANCELLED',
      ];
      if (
        query.status !== undefined &&
        !visibleStatuses.includes(query.status as PaymentApplicationStatus)
      ) {
        return [];
      }
      const applications = await this.prisma.paymentApplication.findMany({
        where: {
          contractId: contract.id,
          ...(query.periodId !== undefined ? { periodId: query.periodId } : {}),
          status: query.status
            ? (query.status as PaymentApplicationStatus)
            : { in: visibleStatuses },
        },
        orderBy: { createdAt: 'asc' },
        include: APPLICATION_INCLUDE,
      });
      const approvedIds = new Set(await this.internalApprovedApplicationIds(applications));
      return applications
        .filter(
          (application) =>
            application.status !== 'CHANGES_REQUESTED' || approvedIds.has(application.id),
        )
        .map((application) => this.toView(application));
    }
    const applications = await this.prisma.paymentApplication.findMany({
      where: {
        contractId: contract.id,
        ...(query.periodId !== undefined ? { periodId: query.periodId } : {}),
        ...(query.status !== undefined ? { status: query.status as PaymentApplicationStatus } : {}),
      },
      orderBy: { createdAt: 'asc' },
      include: APPLICATION_INCLUDE,
    });
    return applications.map((application) => this.toView(application));
  }

  async get(auth: AuthContext, applicationId: string): Promise<PaymentApplicationView> {
    if (auth.organizationType === 'OWNER') {
      const application = await this.findOwnerVisible(auth, applicationId);
      return this.viewById(application.id);
    }
    const application = await this.findForContractor(auth, applicationId);
    return this.viewById(application.id);
  }

  async listRevisions(
    auth: AuthContext,
    applicationId: string,
  ): Promise<ApplicationRevisionView[]> {
    let application: ApplicationWithDetails;
    if (auth.organizationType === 'OWNER') {
      const visible = await this.findOwnerVisible(auth, applicationId);
      application = await this.prisma.paymentApplication.findUniqueOrThrow({
        where: { id: visible.id },
        include: APPLICATION_INCLUDE,
      });
    } else {
      application = await this.findForContractor(auth, applicationId);
    }
    return application.revisions.map((revision) => this.toRevisionView(revision));
  }

  async updateDraft(
    auth: AuthContext,
    applicationId: string,
    dto: UpdateApplicationDraftDto,
  ): Promise<PaymentApplicationView> {
    if (dto.lines === undefined && dto.adjustments === undefined) {
      throw ApiError.validation('Tidak ada perubahan yang dikirim', [
        { field: 'body', reason: 'empty_patch' },
      ]);
    }
    const existing = await this.findForContractor(auth, applicationId);
    if (existing.status !== 'DRAFT' && existing.status !== 'CHANGES_REQUESTED') {
      throw ApiError.conflict(
        'APPLICATION_NOT_EDITABLE',
        `Pengajuan berstatus ${existing.status} tidak dapat diubah`,
      );
    }
    if (!existing.currentRevisionId) {
      throw ApiError.conflict(
        'APPLICATION_STATE_CONFLICT',
        'Revisi aktif pengajuan tidak ditemukan',
      );
    }

    await this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`
        SELECT id FROM billing_periods WHERE id = ${existing.periodId}::uuid FOR UPDATE
      `;
      await tx.$queryRaw`
        SELECT id FROM payment_applications WHERE id = ${existing.id}::uuid FOR UPDATE
      `;
      const period = await tx.billingPeriod.findUniqueOrThrow({ where: { id: existing.periodId } });
      if (period.status !== 'OPEN') {
        throw ApiError.conflict('PERIOD_CLOSED', 'Periode sudah ditutup');
      }
      const application = await tx.paymentApplication.findUniqueOrThrow({
        where: { id: existing.id },
        include: { contract: true },
      });
      if (application.status !== 'DRAFT' && application.status !== 'CHANGES_REQUESTED') {
        throw ApiError.conflict(
          'APPLICATION_NOT_EDITABLE',
          `Pengajuan berstatus ${application.status} tidak dapat diubah`,
        );
      }
      const revisionId = application.currentRevisionId;
      if (!revisionId) {
        throw ApiError.conflict(
          'APPLICATION_STATE_CONFLICT',
          'Revisi aktif pengajuan tidak ditemukan',
        );
      }
      const revision = await tx.paymentApplicationRevision.findUniqueOrThrow({
        where: { id: revisionId },
        include: {
          lines: { include: { sovItem: true } },
          measurement: { include: { lines: true } },
        },
      });

      if (dto.lines !== undefined) {
        const linesByItem = new Map(revision.lines.map((line) => [line.sovItemId, line] as const));
        const measurementLinesByItem = new Map(
          revision.measurement.lines.map((line) => [line.sovItemId, line] as const),
        );
        const seen = new Set<string>();
        for (let index = 0; index < dto.lines.length; index += 1) {
          const input = dto.lines[index];
          if (!input) {
            continue;
          }
          if (seen.has(input.sovItemId)) {
            throw ApiError.validation('sovItemId duplikat dalam payload', [
              { field: `lines.${index}.sovItemId`, reason: 'duplicate_sov_item' },
            ]);
          }
          seen.add(input.sovItemId);
          const line = linesByItem.get(input.sovItemId);
          if (!line) {
            throw ApiError.validation('Item tidak termasuk cakupan revisi pengajuan ini', [
              { field: `lines.${index}.sovItemId`, reason: 'not_in_revision_scope' },
            ]);
          }
          const item = line.sovItem;
          const earnedLine = measurementLinesByItem.get(item.id);

          if (item.measurementMode === 'QUANTITY') {
            const claimedCumQty = input.claimedCumQty;
            const modeDetails: ErrorDetail[] = [];
            if (claimedCumQty === undefined) {
              modeDetails.push({
                field: `lines.${index}.claimedCumQty`,
                reason: 'required_for_quantity_mode',
              });
            }
            if (input.claimedCumBp !== undefined) {
              modeDetails.push({
                field: `lines.${index}.claimedCumBp`,
                reason: 'forbidden_for_quantity_mode',
              });
            }
            if (claimedCumQty === undefined || modeDetails.length > 0) {
              throw ApiError.conflict(
                'CLAIM_VALUE_INVALID',
                'Baris QUANTITY membutuhkan claimedCumQty dan tidak menerima claimedCumBp',
                modeDetails,
              );
            }
            if (item.unitRate === null) {
              throw new Error('Item QUANTITY tidak memiliki unitRate');
            }
            let claimedScaled: bigint;
            try {
              claimedScaled = parseScaledDecimal(claimedCumQty, 4);
            } catch {
              throw ApiError.conflict('CLAIM_VALUE_INVALID', 'Format claimedCumQty tidak valid', [
                { field: `lines.${index}.claimedCumQty`, reason: 'invalid_decimal' },
              ]);
            }
            const earnedScaled = earnedLine?.cumQty
              ? parseScaledDecimal(earnedLine.cumQty.toString(), 4)
              : 0n;
            const prevScaled = line.prevCertifiedCumQty
              ? parseScaledDecimal(line.prevCertifiedCumQty.toString(), 4)
              : 0n;
            if (claimedScaled > earnedScaled) {
              throw ApiError.conflict(
                'CLAIM_ABOVE_EARNED',
                'Klaim kumulatif melebihi earned pengukuran',
                [
                  {
                    field: `lines.${index}.claimedCumQty`,
                    reason: 'above_earned',
                    code: item.code,
                    earnedProgress: earnedLine?.cumQty?.toString() ?? '0',
                    value: claimedCumQty,
                  },
                ],
              );
            }
            if (claimedScaled < prevScaled) {
              throw ApiError.conflict(
                'CLAIM_BELOW_CERTIFIED',
                'Klaim kumulatif tidak boleh di bawah progres tersertifikasi',
                [
                  {
                    field: `lines.${index}.claimedCumQty`,
                    reason: 'below_certified',
                    code: item.code,
                    certifiedProgress: line.prevCertifiedCumQty?.toString() ?? '0',
                    value: claimedCumQty,
                  },
                ],
              );
            }
            const claimedValue = quantityTimesRateToRupiah(claimedCumQty, item.unitRate.toString());
            await tx.applicationLine.update({
              where: { id: line.id },
              data: {
                claimedCumQty: new Prisma.Decimal(claimedCumQty),
                claimedCumBp: null,
                claimedCumValue: claimedValue,
              },
            });
            continue;
          }

          const claimedCumBp = input.claimedCumBp;
          const weightDetails: ErrorDetail[] = [];
          if (claimedCumBp === undefined) {
            weightDetails.push({
              field: `lines.${index}.claimedCumBp`,
              reason: 'required_for_weight_mode',
            });
          }
          if (input.claimedCumQty !== undefined) {
            weightDetails.push({
              field: `lines.${index}.claimedCumQty`,
              reason: 'forbidden_for_weight_mode',
            });
          }
          if (claimedCumBp === undefined || weightDetails.length > 0) {
            throw ApiError.conflict(
              'CLAIM_VALUE_INVALID',
              'Baris WEIGHT membutuhkan claimedCumBp dan tidak menerima claimedCumQty',
              weightDetails,
            );
          }
          if (!Number.isInteger(claimedCumBp) || claimedCumBp < 0 || claimedCumBp > 10_000) {
            throw ApiError.conflict(
              'CLAIM_VALUE_INVALID',
              'Klaim kumulatif WEIGHT harus 0..10000 basis poin',
              [
                {
                  field: `lines.${index}.claimedCumBp`,
                  reason: 'out_of_range',
                  min: 0,
                  max: 10_000,
                  value: claimedCumBp,
                },
              ],
            );
          }
          const earnedBp = earnedLine?.cumPercentBp ?? 0;
          if (claimedCumBp > earnedBp) {
            throw ApiError.conflict(
              'CLAIM_ABOVE_EARNED',
              'Klaim kumulatif melebihi earned pengukuran',
              [
                {
                  field: `lines.${index}.claimedCumBp`,
                  reason: 'above_earned',
                  code: item.code,
                  earnedProgress: earnedBp,
                  value: claimedCumBp,
                },
              ],
            );
          }
          const prevBp = line.prevCertifiedCumBp ?? 0;
          if (claimedCumBp < prevBp) {
            throw ApiError.conflict(
              'CLAIM_BELOW_CERTIFIED',
              'Klaim kumulatif tidak boleh di bawah progres tersertifikasi',
              [
                {
                  field: `lines.${index}.claimedCumBp`,
                  reason: 'below_certified',
                  code: item.code,
                  certifiedProgress: prevBp,
                  value: claimedCumBp,
                },
              ],
            );
          }
          const claimedValue = weightedValueToRupiah(item.amount, claimedCumBp);
          await tx.applicationLine.update({
            where: { id: line.id },
            data: {
              claimedCumQty: null,
              claimedCumBp,
              claimedCumValue: claimedValue,
            },
          });
        }
      }

      if (dto.adjustments !== undefined) {
        const prepared: {
          category: AdjustmentCategory;
          description: string;
          amount: bigint;
          affectsInvoiceDpp: boolean;
          referenceCertificateId: string | null;
          metadata: Prisma.InputJsonObject | undefined;
          sortOrder: number;
        }[] = [];
        for (let index = 0; index < dto.adjustments.length; index += 1) {
          const input = dto.adjustments[index];
          if (!input) {
            continue;
          }
          const description = input.description.trim();
          if (description.length < 10 || description.length > 200) {
            throw ApiError.validation('Deskripsi adjustment harus 10–200 karakter', [
              { field: `adjustments.${index}.description`, reason: 'invalid_length' },
            ]);
          }
          const amount = BigInt(input.amount);
          if (amount === 0n) {
            throw ApiError.validation('Amount adjustment tidak boleh nol', [
              { field: `adjustments.${index}.amount`, reason: 'must_not_be_zero' },
            ]);
          }
          if (input.referenceCertificateId !== undefined) {
            const certificate = await tx.paymentCertificate.findFirst({
              where: { id: input.referenceCertificateId, contractId: application.contractId },
              select: { id: true },
            });
            if (!certificate) {
              throw ApiError.validation(
                'referenceCertificateId harus sertifikat pada kontrak yang sama',
                [
                  {
                    field: `adjustments.${index}.referenceCertificateId`,
                    reason: 'not_found_on_contract',
                  },
                ],
              );
            }
          }
          prepared.push({
            category: input.category,
            description,
            amount,
            affectsInvoiceDpp: input.affectsInvoiceDpp,
            referenceCertificateId: input.referenceCertificateId ?? null,
            metadata:
              input.metadata !== undefined
                ? (input.metadata as unknown as Prisma.InputJsonObject)
                : undefined,
            sortOrder: input.sortOrder ?? index,
          });
        }
        await tx.applicationAdjustment.deleteMany({ where: { revisionId: revision.id } });
        for (const adjustment of prepared) {
          await tx.applicationAdjustment.create({
            data: {
              revisionId: revision.id,
              ...adjustment,
            },
          });
        }
      }

      const staleFlags = await this.computeStaleFlags(tx, {
        periodId: application.periodId,
        contractVersionId: revision.contractVersionId,
        measurementId: revision.measurementId,
        contractCurrentVersionId: application.contract.currentVersionId,
      });
      await tx.paymentApplicationRevision.update({
        where: { id: revision.id },
        data: { staleFlags },
      });
      await tx.paymentApplication.update({
        where: { id: application.id },
        data: { updatedAt: new Date() },
      });
      const adjustmentCount = await tx.applicationAdjustment.count({
        where: { revisionId: revision.id },
      });
      await this.audit.record({
        auth,
        entityType: 'PaymentApplication',
        entityId: application.id,
        action: 'payment_application.draft_updated',
        summary: `Draft pengajuan ${application.number} revisi ${revision.revisionNo} diperbarui`,
        metadata: {
          contractId: application.contractId,
          periodId: application.periodId,
          revisionNo: revision.revisionNo,
          updatedLines: dto.lines?.length ?? 0,
          adjustmentCount,
          staleFlags,
        },
        client: tx,
      });
    });

    return this.viewById(existing.id);
  }

  async preview(auth: AuthContext, applicationId: string): Promise<ApplicationPreviewView> {
    let application: ApplicationWithDetails;
    if (auth.organizationType === 'OWNER') {
      const visible = await this.findOwnerVisible(auth, applicationId);
      application = await this.prisma.paymentApplication.findUniqueOrThrow({
        where: { id: visible.id },
        include: APPLICATION_INCLUDE,
      });
    } else {
      application = await this.findForContractor(auth, applicationId);
    }
    const revision = this.currentRevision(application);
    if (!revision) {
      throw ApiError.conflict(
        'APPLICATION_STATE_CONFLICT',
        'Revisi aktif pengajuan tidak ditemukan',
      );
    }
    const contract = await this.prisma.contract.findUniqueOrThrow({
      where: { id: application.contractId },
    });
    const staleFlags = await this.computeStaleFlags(this.prisma, {
      periodId: application.periodId,
      contractVersionId: revision.contractVersionId,
      measurementId: revision.measurementId,
      contractCurrentVersionId: contract.currentVersionId,
    });
    const policy = normalizePolicy(revision.contractVersion.policy, {
      allowIncompletePreset: true,
    });

    const advanceEntries = await this.prisma.advanceLedgerEntry.findMany({
      where: { contractId: contract.id },
      select: { entryType: true, amount: true },
    });
    let advanceAmount = 0n;
    let advanceRecoveredTotal = 0n;
    for (const entry of advanceEntries) {
      if (entry.entryType === 'ESTABLISHED') {
        advanceAmount += entry.amount;
      } else {
        advanceRecoveredTotal += entry.amount;
      }
    }
    const retentionEntries = await this.prisma.retentionLedgerEntry.findMany({
      where: { contractId: contract.id, entryType: 'WITHHELD' },
      select: { amount: true },
    });
    const retentionWithheldTotal = retentionEntries.reduce((sum, entry) => sum + entry.amount, 0n);
    const versionsUpToReferenced = await this.prisma.contractVersion.findMany({
      where: { contractId: contract.id, versionNo: { lte: revision.contractVersion.versionNo } },
      select: { contractSum: true },
    });
    const retentionCapBasisContractSum = versionsUpToReferenced.reduce(
      (max, version) => (version.contractSum > max ? version.contractSum : max),
      revision.contractVersion.contractSum,
    );

    const taxPointDate = todayGmt7();
    const taxRuleSet = await this.taxRuleSets.resolveEffectiveRuleSet(
      new Date(`${taxPointDate}T00:00:00.000Z`),
    );
    const adjustments: AdjustmentInput[] = revision.adjustments.map((adjustment) => ({
      category: adjustment.category,
      description: adjustment.description,
      amount: adjustment.amount,
      affectsInvoiceDpp: adjustment.affectsInvoiceDpp,
      referenceCertificateId: adjustment.referenceCertificateId,
    }));
    const computation = computeProgressCertificate({
      contractSum: revision.contractVersion.contractSum,
      policy,
      certifiedLines: revision.lines.map((line) => ({
        itemId: line.sovItemId,
        previousCertifiedCumValue: line.prevCertifiedCumValue,
        certifiedCumValue: line.claimedCumValue,
      })),
      ledger: {
        advanceAmount,
        advanceRecoveredTotal,
        retentionWithheldTotal,
        retentionCapBasisContractSum,
      },
      adjustments,
      taxRuleSet,
    });

    const lineMeta = new Map(revision.lines.map((line) => [line.sovItemId, line] as const));
    return {
      applicationId: application.id,
      revisionId: revision.id,
      revisionNo: revision.revisionNo,
      status: application.status,
      isEstimate: true,
      estimateLabel:
        'Estimasi — asumsi sertifikasi penuh atas klaim saat ini; belum membuat sertifikat atau entri ledger.',
      taxPointDate,
      taxRuleSet: {
        id: taxRuleSet.id,
        code: taxRuleSet.code,
        name: taxRuleSet.name,
        ppnRateBp: taxRuleSet.ppnRateBp,
        ppnDppFactorNum: taxRuleSet.ppnDppFactorNum,
        ppnDppFactorDen: taxRuleSet.ppnDppFactorDen,
      },
      staleFlags,
      isStale: staleFlags.length > 0,
      currentWorkValue: toMoney(computation.currentWorkValue),
      advanceRecovery: toMoney(computation.advanceRecovery),
      retentionWithheld: toMoney(computation.retentionWithheld),
      retentionCapBasisContractSum: toMoney(computation.retentionCapBasisContractSum),
      retentionCapAmount: toMoney(computation.retentionCapAmount),
      remainingRetentionCap: toMoney(computation.remainingRetentionCap),
      adjustmentsInDpp: toMoney(computation.adjustmentsInDpp),
      adjustmentsPostTax: toMoney(computation.adjustmentsPostTax),
      invoiceDpp: toMoney(computation.invoiceDpp),
      ppnBase: toMoney(computation.ppnBase),
      ppnAmount: toMoney(computation.ppnAmount),
      ppnChargedToOwner: toMoney(computation.ppnChargedToOwner),
      pphCategory: computation.pphCategory,
      pphRateBp: computation.pphRateBp,
      pphBase: toMoney(computation.pphBase),
      pphAmount: toMoney(computation.pphAmount),
      pphDeducted: toMoney(computation.pphDeducted),
      netPayable: toMoney(computation.netPayable),
      cumulativeCertifiedWorkValue: toMoney(computation.cumulativeCertifiedWorkValue),
      lines: computation.lines.map((line) => {
        const meta = lineMeta.get(line.itemId);
        return {
          sovItemId: line.itemId,
          code: meta?.sovItem.code ?? line.itemId,
          description: meta?.sovItem.description ?? '',
          measurementMode: meta?.sovItem.measurementMode ?? 'WEIGHT',
          previousCertifiedCumValue: toMoney(line.previousCertifiedCumValue),
          claimedCumValue: toMoney(line.certifiedCumValue),
          currentValue: toMoney(line.currentValue),
        };
      }),
      adjustments: revision.adjustments.map((adjustment) => this.toAdjustmentView(adjustment)),
    };
  }

  async submit(auth: AuthContext, applicationId: string): Promise<ApprovalRequestView> {
    const existing = await this.findForContractor(auth, applicationId);
    if (existing.status !== 'DRAFT') {
      throw ApiError.conflict(
        'APPLICATION_STATE_CONFLICT',
        `Pengajuan berstatus ${existing.status} tidak dapat disubmit`,
      );
    }
    const requestId = await this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`
        SELECT id FROM billing_periods WHERE id = ${existing.periodId}::uuid FOR UPDATE
      `;
      await tx.$queryRaw`
        SELECT id FROM payment_applications WHERE id = ${existing.id}::uuid FOR UPDATE
      `;
      const period = await tx.billingPeriod.findUniqueOrThrow({ where: { id: existing.periodId } });
      if (period.status !== 'OPEN') {
        throw ApiError.conflict('PERIOD_CLOSED', 'Periode sudah ditutup');
      }
      const application = await tx.paymentApplication.findUniqueOrThrow({
        where: { id: existing.id },
        include: {
          contract: { include: { project: { select: { name: true } } } },
        },
      });
      if (application.status !== 'DRAFT') {
        throw ApiError.conflict(
          'APPLICATION_STATE_CONFLICT',
          `Pengajuan berstatus ${application.status} tidak dapat disubmit`,
        );
      }
      const revisionId = application.currentRevisionId;
      if (!revisionId) {
        throw ApiError.conflict(
          'APPLICATION_STATE_CONFLICT',
          'Revisi aktif pengajuan tidak ditemukan',
        );
      }
      const revision = await tx.paymentApplicationRevision.findUniqueOrThrow({
        where: { id: revisionId },
        include: {
          lines: { include: { sovItem: true }, orderBy: { sortOrder: 'asc' } },
          measurement: { include: { lines: true } },
          adjustments: { select: { id: true } },
        },
      });
      const staleFlags = await this.computeStaleFlags(tx, {
        periodId: application.periodId,
        contractVersionId: revision.contractVersionId,
        measurementId: revision.measurementId,
        contractCurrentVersionId: application.contract.currentVersionId,
      });
      if (staleFlags.length > 0) {
        throw ApiError.conflict(
          'APPLICATION_STALE',
          'Pengajuan memakai data yang sudah stale; refresh revisi sebelum submit',
          [{ field: 'staleFlags', reason: 'stale_application', flags: staleFlags }],
        );
      }
      if (revision.measurement.status !== 'CONFIRMED') {
        throw ApiError.conflict(
          'MEASUREMENT_NOT_CONFIRMED',
          'Pengajuan membutuhkan pengukuran berstatus CONFIRMED',
        );
      }
      this.validateClaimBoundsForSubmit(revision);

      const approval = await this.approvals.requestApproval(
        {
          organizationId: auth.organizationId,
          entityType: 'PAYMENT_APPLICATION',
          entityId: application.id,
        },
        tx,
      );
      const now = new Date();
      await tx.paymentApplication.update({
        where: { id: application.id },
        data: { status: 'INTERNAL_REVIEW', submittedAt: now, updatedAt: now },
      });
      const claimedTotal = revision.lines.reduce((sum, line) => sum + line.claimedCumValue, 0n);
      await this.audit.record({
        auth,
        entityType: 'PaymentApplication',
        entityId: application.id,
        action: 'payment_application.submitted',
        summary: `Pengajuan ${application.number} revisi ${revision.revisionNo} disubmit ke approval internal`,
        metadata: {
          contractId: application.contractId,
          periodId: application.periodId,
          revisionNo: revision.revisionNo,
          approvalRequestId: approval.id,
          approvalRevisionNo: approval.revisionNo,
          claimedCumValue: claimedTotal.toString(),
          lineCount: revision.lines.length,
          adjustmentCount: revision.adjustments.length,
        },
        client: tx,
      });
      await this.notifications.notifyContractor(tx, application.contractId, {
        type: 'PAYMENT_APPLICATION_SUBMITTED',
        title: `Pengajuan ${application.number} disubmit`,
        body: `Pengajuan ${application.number} revisi ${revision.revisionNo} untuk proyek ${application.contract.project.name} menunggu approval internal.`,
        entityType: 'PaymentApplication',
        entityId: application.id,
      });
      return approval.id;
    });
    return this.approvals.get(auth, requestId);
  }

  async createRevision(
    auth: AuthContext,
    applicationId: string,
    dto: CreateApplicationRevisionDto,
  ): Promise<PaymentApplicationView> {
    const existing = await this.findForContractor(auth, applicationId);
    if (existing.status !== 'CHANGES_REQUESTED') {
      throw ApiError.conflict(
        'APPLICATION_STATE_CONFLICT',
        `Revisi hanya dapat dibuat dari status CHANGES_REQUESTED (saat ini ${existing.status})`,
      );
    }
    await this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`
        SELECT id FROM billing_periods WHERE id = ${existing.periodId}::uuid FOR UPDATE
      `;
      const period = await tx.billingPeriod.findUniqueOrThrow({ where: { id: existing.periodId } });
      if (period.status !== 'OPEN') {
        throw ApiError.conflict('PERIOD_CLOSED', 'Periode sudah ditutup');
      }
      await tx.$queryRaw`
        SELECT id FROM payment_applications WHERE id = ${existing.id}::uuid FOR UPDATE
      `;
      const application = await tx.paymentApplication.findUniqueOrThrow({
        where: { id: existing.id },
        include: { contract: true },
      });
      if (application.status !== 'CHANGES_REQUESTED') {
        throw ApiError.conflict(
          'APPLICATION_STATE_CONFLICT',
          `Revisi hanya dapat dibuat dari status CHANGES_REQUESTED (saat ini ${application.status})`,
        );
      }
      const currentRevisionId = application.currentRevisionId;
      if (!currentRevisionId) {
        throw ApiError.conflict(
          'APPLICATION_STATE_CONFLICT',
          'Revisi aktif pengajuan tidak ditemukan',
        );
      }
      const previous = await tx.paymentApplicationRevision.findUniqueOrThrow({
        where: { id: currentRevisionId },
        include: { lines: true, adjustments: true },
      });
      const latest = await tx.paymentApplicationRevision.findFirst({
        where: { applicationId: application.id },
        orderBy: { revisionNo: 'desc' },
        select: { revisionNo: true },
      });
      const nextRevisionNo = (latest?.revisionNo ?? previous.revisionNo) + 1;
      const staleFlags = await this.computeStaleFlags(tx, {
        periodId: application.periodId,
        contractVersionId: previous.contractVersionId,
        measurementId: previous.measurementId,
        contractCurrentVersionId: application.contract.currentVersionId,
      });
      const changeReason = dto.reason.trim();
      const created = await tx.paymentApplicationRevision.create({
        data: {
          applicationId: application.id,
          revisionNo: nextRevisionNo,
          contractVersionId: previous.contractVersionId,
          measurementId: previous.measurementId,
          changeReason,
          staleFlags,
          createdByUserId: auth.userId,
          lines: {
            create: previous.lines.map((line) => ({
              sovItemId: line.sovItemId,
              claimedCumQty: line.claimedCumQty,
              claimedCumBp: line.claimedCumBp,
              claimedCumValue: line.claimedCumValue,
              prevCertifiedCumQty: line.prevCertifiedCumQty,
              prevCertifiedCumBp: line.prevCertifiedCumBp,
              prevCertifiedCumValue: line.prevCertifiedCumValue,
              sortOrder: line.sortOrder,
            })),
          },
          adjustments: {
            create: previous.adjustments.map((adjustment) => ({
              category: adjustment.category,
              description: adjustment.description,
              amount: adjustment.amount,
              affectsInvoiceDpp: adjustment.affectsInvoiceDpp,
              referenceCertificateId: adjustment.referenceCertificateId,
              metadata:
                adjustment.metadata === null
                  ? undefined
                  : (adjustment.metadata as Prisma.InputJsonValue),
              sortOrder: adjustment.sortOrder,
            })),
          },
        },
      });
      const now = new Date();
      await tx.paymentApplication.update({
        where: { id: application.id },
        data: {
          status: 'DRAFT',
          currentRevisionId: created.id,
          currentRevisionNo: nextRevisionNo,
          submittedAt: null,
          updatedAt: now,
        },
      });
      await this.audit.record({
        auth,
        entityType: 'PaymentApplication',
        entityId: application.id,
        action: 'payment_application.revised',
        summary: `Revisi ${nextRevisionNo} pengajuan ${application.number} dibuat`,
        metadata: {
          contractId: application.contractId,
          periodId: application.periodId,
          previousRevisionId: previous.id,
          previousRevisionNo: previous.revisionNo,
          revisionNo: nextRevisionNo,
          changeReason,
          staleFlags,
        },
        client: tx,
      });
    });
    return this.viewById(existing.id);
  }

  async cancel(auth: AuthContext, applicationId: string): Promise<PaymentApplicationView> {
    const cancellableStatuses: PaymentApplicationStatus[] = [
      'DRAFT',
      'INTERNAL_REVIEW',
      'CHANGES_REQUESTED',
      'OWNER_REVIEW',
    ];
    const existing = await this.findForContractor(auth, applicationId);
    if (!cancellableStatuses.includes(existing.status)) {
      throw ApiError.conflict(
        'APPLICATION_STATE_CONFLICT',
        `Pengajuan berstatus ${existing.status} tidak dapat dibatalkan`,
      );
    }
    await this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`
        SELECT id FROM payment_applications WHERE id = ${existing.id}::uuid FOR UPDATE
      `;
      const application = await tx.paymentApplication.findUniqueOrThrow({
        where: { id: existing.id },
      });
      if (!cancellableStatuses.includes(application.status)) {
        throw ApiError.conflict(
          'APPLICATION_STATE_CONFLICT',
          `Pengajuan berstatus ${application.status} tidak dapat dibatalkan`,
        );
      }
      const now = new Date();
      const openRequests = await tx.approvalRequest.findMany({
        where: {
          organizationId: auth.organizationId,
          entityType: 'PAYMENT_APPLICATION',
          entityId: application.id,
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
      await tx.paymentApplication.update({
        where: { id: application.id },
        data: { status: 'CANCELLED', updatedAt: now },
      });
      await this.audit.record({
        auth,
        entityType: 'PaymentApplication',
        entityId: application.id,
        action: 'payment_application.cancelled',
        summary: `Pengajuan ${application.number} dibatalkan`,
        metadata: {
          contractId: application.contractId,
          periodId: application.periodId,
          cancelledApprovalRequestIds: openRequests.map((request) => request.id),
        },
        client: tx,
      });
    });
    return this.viewById(existing.id);
  }

  private validateClaimBoundsForSubmit(revision: {
    lines: {
      sovItem: {
        id: string;
        code: string;
        measurementMode: 'QUANTITY' | 'WEIGHT';
      };
      claimedCumQty: Prisma.Decimal | null;
      claimedCumBp: number | null;
      prevCertifiedCumQty: Prisma.Decimal | null;
      prevCertifiedCumBp: number | null;
    }[];
    measurement: {
      lines: { sovItemId: string; cumQty: Prisma.Decimal | null; cumPercentBp: number | null }[];
    };
    adjustments: { id: string }[];
  }): void {
    const earnedByItem = new Map(
      revision.measurement.lines.map((line) => [line.sovItemId, line] as const),
    );
    const aboveDetails: ErrorDetail[] = [];
    const belowDetails: ErrorDetail[] = [];
    let hasNewClaim = revision.adjustments.length > 0;
    for (let index = 0; index < revision.lines.length; index += 1) {
      const line = revision.lines[index];
      if (!line) {
        continue;
      }
      const item = line.sovItem;
      const earnedLine = earnedByItem.get(item.id);
      if (item.measurementMode === 'QUANTITY') {
        const claimedQty = line.claimedCumQty
          ? parseScaledDecimal(line.claimedCumQty.toString(), 4)
          : 0n;
        const earnedQty = earnedLine?.cumQty
          ? parseScaledDecimal(earnedLine.cumQty.toString(), 4)
          : 0n;
        const prevQty = line.prevCertifiedCumQty
          ? parseScaledDecimal(line.prevCertifiedCumQty.toString(), 4)
          : 0n;
        if (claimedQty > earnedQty) {
          aboveDetails.push({
            field: `lines.${index}.claimedCumQty`,
            reason: 'above_earned',
            code: item.code,
            earnedProgress: earnedLine?.cumQty?.toString() ?? '0',
            value: line.claimedCumQty?.toString() ?? '0',
          });
        }
        if (claimedQty < prevQty) {
          belowDetails.push({
            field: `lines.${index}.claimedCumQty`,
            reason: 'below_certified',
            code: item.code,
            certifiedProgress: line.prevCertifiedCumQty?.toString() ?? '0',
            value: line.claimedCumQty?.toString() ?? '0',
          });
        }
        if (claimedQty > prevQty) {
          hasNewClaim = true;
        }
      } else {
        const claimedBp = line.claimedCumBp ?? 0;
        const earnedBp = earnedLine?.cumPercentBp ?? 0;
        const prevBp = line.prevCertifiedCumBp ?? 0;
        if (claimedBp > earnedBp) {
          aboveDetails.push({
            field: `lines.${index}.claimedCumBp`,
            reason: 'above_earned',
            code: item.code,
            earnedProgress: earnedBp,
            value: claimedBp,
          });
        }
        if (claimedBp < prevBp) {
          belowDetails.push({
            field: `lines.${index}.claimedCumBp`,
            reason: 'below_certified',
            code: item.code,
            certifiedProgress: prevBp,
            value: claimedBp,
          });
        }
        if (claimedBp > prevBp) {
          hasNewClaim = true;
        }
      }
    }
    if (aboveDetails.length > 0) {
      throw ApiError.conflict(
        'CLAIM_ABOVE_EARNED',
        'Klaim kumulatif melebihi earned pengukuran',
        aboveDetails,
      );
    }
    if (belowDetails.length > 0) {
      throw ApiError.conflict(
        'CLAIM_BELOW_CERTIFIED',
        'Klaim kumulatif tidak boleh di bawah progres tersertifikasi',
        belowDetails,
      );
    }
    if (!hasNewClaim) {
      throw ApiError.conflict(
        'EMPTY_CLAIM',
        'Pengajuan membutuhkan minimal satu klaim baru di atas prev certified atau minimal satu adjustment',
      );
    }
  }

  async ownerDecision(
    auth: AuthContext,
    applicationId: string,
    dto: PaymentApplicationOwnerDecisionDto,
  ): Promise<PaymentApplicationView> {
    const comment = dto.comment?.trim() ?? '';
    if (dto.decision !== 'CERTIFY' && comment.length === 0) {
      throw ApiError.validation('Komentar wajib diisi untuk REQUEST_CHANGES atau REJECT', [
        { field: 'comment', reason: 'required_for_decision' },
      ]);
    }
    const storedComment = comment.length > 0 ? comment : null;
    const issueDateOnly = todayGmt7();
    const issueDate = new Date(`${issueDateOnly}T00:00:00.000Z`);
    const taxRuleSet =
      dto.decision === 'CERTIFY' ? await this.taxRuleSets.resolveEffectiveRuleSet(issueDate) : null;

    await this.prisma.$transaction(async (tx) => {
      const candidate = await tx.paymentApplication.findFirst({
        where: {
          id: applicationId,
          contract: {
            status: { in: ['ACTIVE', 'CLOSED'] },
            project: {
              ownerOrgId: auth.organizationId,
              ownerAccess: { some: { userId: auth.userId } },
            },
          },
        },
        select: { id: true, status: true, contractId: true },
      });
      if (!candidate) {
        throw ApiError.notFound('Pengajuan pembayaran tidak ditemukan');
      }
      if (candidate.status !== 'OWNER_REVIEW') {
        if (candidate.status === 'CHANGES_REQUESTED') {
          const approved = await tx.approvalRequest.findFirst({
            where: {
              entityType: 'PAYMENT_APPLICATION',
              entityId: candidate.id,
              status: 'APPROVED',
            },
            select: { id: true },
          });
          if (!approved) {
            throw ApiError.notFound('Pengajuan pembayaran tidak ditemukan');
          }
        } else if (candidate.status === 'DRAFT' || candidate.status === 'INTERNAL_REVIEW') {
          throw ApiError.notFound('Pengajuan pembayaran tidak ditemukan');
        }
        throw ApiError.conflict(
          'APPLICATION_NOT_IN_OWNER_REVIEW',
          `Pengajuan berstatus ${candidate.status} tidak menunggu keputusan owner`,
        );
      }
      await tx.$queryRaw`
        SELECT id FROM contracts WHERE id = ${candidate.contractId}::uuid FOR UPDATE
      `;
      await tx.$queryRaw`
        SELECT id FROM payment_applications WHERE id = ${candidate.id}::uuid FOR UPDATE
      `;
      const application = await tx.paymentApplication.findUniqueOrThrow({
        where: { id: candidate.id },
        include: {
          contract: { include: { project: { select: { name: true } } } },
          period: true,
        },
      });
      if (application.status !== 'OWNER_REVIEW') {
        throw ApiError.conflict(
          'APPLICATION_NOT_IN_OWNER_REVIEW',
          `Pengajuan berstatus ${application.status} tidak menunggu keputusan owner`,
        );
      }
      const revisionId = application.currentRevisionId;
      if (!revisionId) {
        throw ApiError.conflict(
          'APPLICATION_STATE_CONFLICT',
          'Revisi aktif pengajuan tidak ditemukan',
        );
      }
      const revision = await tx.paymentApplicationRevision.findUniqueOrThrow({
        where: { id: revisionId },
        include: {
          contractVersion: true,
          lines: { include: { sovItem: true }, orderBy: { sortOrder: 'asc' } },
          measurement: { include: { lines: true } },
          adjustments: { orderBy: { sortOrder: 'asc' } },
        },
      });
      const now = new Date();

      if (dto.decision === 'REQUEST_CHANGES') {
        await tx.paymentApplication.update({
          where: { id: application.id },
          data: {
            status: 'CHANGES_REQUESTED',
            ownerDecision: 'REQUEST_CHANGES',
            ownerDecisionComment: storedComment,
            ownerDecidedAt: now,
            ownerDecidedByUserId: auth.userId,
            updatedAt: now,
          },
        });
        await this.audit.record({
          auth,
          organizationId: application.contract.contractorOrgId,
          entityType: 'PaymentApplication',
          entityId: application.id,
          action: 'payment_application.owner_changes_requested',
          summary: `Owner meminta perubahan pengajuan ${application.number}`,
          metadata: {
            contractId: application.contractId,
            periodId: application.periodId,
            revisionNo: revision.revisionNo,
            comment: storedComment,
          },
          client: tx,
        });
        await this.notifications.notifyContractor(tx, application.contractId, {
          type: 'PAYMENT_APPLICATION_CHANGES_REQUESTED',
          title: `Owner meminta perubahan pengajuan ${application.number}`,
          body: `Owner meminta perubahan pada pengajuan ${application.number} untuk proyek ${application.contract.project.name}.`,
          entityType: 'PaymentApplication',
          entityId: application.id,
        });
        return;
      }

      if (dto.decision === 'REJECT') {
        await tx.paymentApplication.update({
          where: { id: application.id },
          data: {
            status: 'REJECTED',
            ownerDecision: 'REJECT',
            ownerDecisionComment: storedComment,
            ownerDecidedAt: now,
            ownerDecidedByUserId: auth.userId,
            updatedAt: now,
          },
        });
        await this.audit.record({
          auth,
          organizationId: application.contract.contractorOrgId,
          entityType: 'PaymentApplication',
          entityId: application.id,
          action: 'payment_application.owner_rejected',
          summary: `Owner menolak pengajuan ${application.number}`,
          metadata: {
            contractId: application.contractId,
            periodId: application.periodId,
            revisionNo: revision.revisionNo,
            comment: storedComment,
          },
          client: tx,
        });
        await this.notifications.notifyContractor(tx, application.contractId, {
          type: 'PAYMENT_APPLICATION_REJECTED',
          title: `Pengajuan ${application.number} ditolak owner`,
          body: `Owner menolak pengajuan ${application.number} untuk proyek ${application.contract.project.name}.`,
          entityType: 'PaymentApplication',
          entityId: application.id,
        });
        return;
      }

      if (!dto.certifiedLines || dto.certifiedLines.length === 0) {
        throw ApiError.validation('certifiedLines wajib diisi untuk keputusan CERTIFY', [
          { field: 'certifiedLines', reason: 'required_for_certify' },
        ]);
      }
      const linesByItem = new Map(revision.lines.map((line) => [line.sovItemId, line] as const));
      const seen = new Set<string>();
      const normalized: {
        sovItemId: string;
        certifiedCumQty: string | null;
        certifiedCumBp: number | null;
        certifiedCumValue: bigint;
        note: string | null;
      }[] = [];
      const valueDetails: ErrorDetail[] = [];
      const aboveDetails: ErrorDetail[] = [];
      const belowDetails: ErrorDetail[] = [];
      const noteDetails: ErrorDetail[] = [];

      for (let index = 0; index < dto.certifiedLines.length; index += 1) {
        const input = dto.certifiedLines[index];
        if (!input) {
          continue;
        }
        if (seen.has(input.sovItemId)) {
          throw ApiError.validation('sovItemId duplikat dalam certifiedLines', [
            { field: `certifiedLines.${index}.sovItemId`, reason: 'duplicate_sov_item' },
          ]);
        }
        seen.add(input.sovItemId);
        const line = linesByItem.get(input.sovItemId);
        if (!line) {
          throw ApiError.validation('Item tidak termasuk cakupan revisi pengajuan ini', [
            { field: `certifiedLines.${index}.sovItemId`, reason: 'not_in_revision_scope' },
          ]);
        }
        const item = line.sovItem;
        const note = input.note?.trim() ? input.note.trim() : null;

        if (item.measurementMode === 'QUANTITY') {
          const certifiedCumQty = input.certifiedCumQty;
          const modeDetails: ErrorDetail[] = [];
          if (certifiedCumQty === undefined) {
            modeDetails.push({
              field: `certifiedLines.${index}.certifiedCumQty`,
              reason: 'required_for_quantity_mode',
            });
          }
          if (input.certifiedCumBp !== undefined) {
            modeDetails.push({
              field: `certifiedLines.${index}.certifiedCumBp`,
              reason: 'forbidden_for_quantity_mode',
            });
          }
          if (certifiedCumQty === undefined || modeDetails.length > 0) {
            valueDetails.push(...modeDetails);
            continue;
          }
          let certifiedScaled: bigint;
          try {
            certifiedScaled = parseScaledDecimal(certifiedCumQty, 4);
          } catch {
            valueDetails.push({
              field: `certifiedLines.${index}.certifiedCumQty`,
              reason: 'invalid_decimal',
            });
            continue;
          }
          const claimedScaled = line.claimedCumQty
            ? parseScaledDecimal(line.claimedCumQty.toString(), 4)
            : 0n;
          const prevScaled = line.prevCertifiedCumQty
            ? parseScaledDecimal(line.prevCertifiedCumQty.toString(), 4)
            : 0n;
          if (certifiedScaled > claimedScaled) {
            aboveDetails.push({
              field: `certifiedLines.${index}.certifiedCumQty`,
              reason: 'above_claim',
              code: item.code,
              claimedProgress: line.claimedCumQty?.toString() ?? '0',
              value: certifiedCumQty,
            });
            continue;
          }
          if (certifiedScaled < prevScaled) {
            belowDetails.push({
              field: `certifiedLines.${index}.certifiedCumQty`,
              reason: 'below_previous',
              code: item.code,
              previousProgress: line.prevCertifiedCumQty?.toString() ?? '0',
              value: certifiedCumQty,
            });
            continue;
          }
          if (certifiedScaled < claimedScaled && note === null) {
            noteDetails.push({
              field: `certifiedLines.${index}.note`,
              reason: 'required_when_lower_than_claim',
              code: item.code,
            });
          }
          if (item.unitRate === null) {
            throw new Error('Item QUANTITY tidak memiliki unitRate');
          }
          const value = quantityTimesRateToRupiah(certifiedCumQty, item.unitRate.toString());
          normalized.push({
            sovItemId: item.id,
            certifiedCumQty,
            certifiedCumBp: null,
            certifiedCumValue: value,
            note,
          });
        } else {
          const certifiedCumBp = input.certifiedCumBp;
          const modeDetails: ErrorDetail[] = [];
          if (certifiedCumBp === undefined) {
            modeDetails.push({
              field: `certifiedLines.${index}.certifiedCumBp`,
              reason: 'required_for_weight_mode',
            });
          }
          if (input.certifiedCumQty !== undefined) {
            modeDetails.push({
              field: `certifiedLines.${index}.certifiedCumQty`,
              reason: 'forbidden_for_weight_mode',
            });
          }
          if (certifiedCumBp === undefined || modeDetails.length > 0) {
            valueDetails.push(...modeDetails);
            continue;
          }
          if (!Number.isInteger(certifiedCumBp) || certifiedCumBp < 0 || certifiedCumBp > 10_000) {
            valueDetails.push({
              field: `certifiedLines.${index}.certifiedCumBp`,
              reason: 'out_of_range',
              min: 0,
              max: 10_000,
              value: certifiedCumBp,
            });
            continue;
          }
          const claimedBp = line.claimedCumBp ?? 0;
          const prevBp = line.prevCertifiedCumBp ?? 0;
          if (certifiedCumBp > claimedBp) {
            aboveDetails.push({
              field: `certifiedLines.${index}.certifiedCumBp`,
              reason: 'above_claim',
              code: item.code,
              claimedProgress: claimedBp,
              value: certifiedCumBp,
            });
            continue;
          }
          if (certifiedCumBp < prevBp) {
            belowDetails.push({
              field: `certifiedLines.${index}.certifiedCumBp`,
              reason: 'below_previous',
              code: item.code,
              previousProgress: prevBp,
              value: certifiedCumBp,
            });
            continue;
          }
          if (certifiedCumBp < claimedBp && note === null) {
            noteDetails.push({
              field: `certifiedLines.${index}.note`,
              reason: 'required_when_lower_than_claim',
              code: item.code,
            });
          }
          const value = weightedValueToRupiah(item.amount, certifiedCumBp);
          normalized.push({
            sovItemId: item.id,
            certifiedCumQty: null,
            certifiedCumBp,
            certifiedCumValue: value,
            note,
          });
        }
      }

      if (valueDetails.length > 0) {
        throw ApiError.conflict(
          'CERTIFIED_VALUE_INVALID',
          'Nilai sertifikasi per item tidak valid',
          valueDetails,
        );
      }
      if (aboveDetails.length > 0) {
        throw ApiError.conflict(
          'CERTIFIED_ABOVE_CLAIM',
          'Nilai tersertifikasi melebihi klaim pengajuan',
          aboveDetails,
        );
      }
      if (belowDetails.length > 0) {
        throw ApiError.conflict(
          'CERTIFIED_BELOW_PREVIOUS',
          'Nilai tersertifikasi di bawah progres tersertifikasi sebelumnya',
          belowDetails,
        );
      }
      if (noteDetails.length > 0) {
        throw ApiError.conflict(
          'CERTIFIED_NOTE_REQUIRED',
          'Alasan per baris wajib diisi bila nilai tersertifikasi lebih rendah dari klaim',
          noteDetails,
        );
      }
      if (seen.size !== revision.lines.length) {
        const missing = revision.lines
          .filter((line) => !seen.has(line.sovItemId))
          .map((line) => ({ sovItemId: line.sovItemId, code: line.sovItem.code }));
        throw ApiError.validation('Semua baris pengajuan wajib memiliki angka tersertifikasi', [
          { field: 'certifiedLines', reason: 'missing_revision_lines', missing },
        ]);
      }

      if (application.period.status !== 'OPEN') {
        throw ApiError.conflict('PERIOD_CLOSED', 'Periode sudah ditutup');
      }
      if (!taxRuleSet) {
        throw new Error('Tax rule set tidak tersedia untuk sertifikasi');
      }
      const alreadyCertified = await tx.paymentCertificate.findUnique({
        where: { applicationRevisionId: revision.id },
        select: { id: true },
      });
      if (alreadyCertified) {
        throw ApiError.conflict(
          'APPLICATION_ALREADY_CERTIFIED',
          'Revisi pengajuan ini sudah memiliki sertifikat',
        );
      }

      const policy = normalizePolicy(revision.contractVersion.policy, {
        allowIncompletePreset: true,
      });
      const advanceEntries = await tx.advanceLedgerEntry.findMany({
        where: { contractId: application.contractId },
        select: { entryType: true, amount: true },
      });
      let advanceAmount = 0n;
      let advanceRecoveredTotal = 0n;
      for (const entry of advanceEntries) {
        if (entry.entryType === 'ESTABLISHED') {
          advanceAmount += entry.amount;
        } else {
          advanceRecoveredTotal += entry.amount;
        }
      }
      const withheldEntries = await tx.retentionLedgerEntry.findMany({
        where: { contractId: application.contractId, entryType: 'WITHHELD' },
        select: { amount: true },
      });
      const retentionWithheldTotal = withheldEntries.reduce((sum, entry) => sum + entry.amount, 0n);
      const versionsUpToReferenced = await tx.contractVersion.findMany({
        where: {
          contractId: application.contractId,
          versionNo: { lte: revision.contractVersion.versionNo },
        },
        select: { contractSum: true },
      });
      const retentionCapBasisContractSum = versionsUpToReferenced.reduce(
        (max, version) => (version.contractSum > max ? version.contractSum : max),
        revision.contractVersion.contractSum,
      );
      const normalizedByItem = new Map(
        normalized.map((entry) => [entry.sovItemId, entry] as const),
      );
      const engineAdjustments: AdjustmentInput[] = revision.adjustments.map((adjustment) => ({
        category: adjustment.category,
        description: adjustment.description,
        amount: adjustment.amount,
        affectsInvoiceDpp: adjustment.affectsInvoiceDpp,
        referenceCertificateId: adjustment.referenceCertificateId,
      }));
      const engineLines = revision.lines.map((line) => {
        const certifiedLine = normalizedByItem.get(line.sovItemId);
        if (!certifiedLine) {
          throw new Error('Baris tersertifikasi tidak lengkap');
        }
        return {
          itemId: line.sovItemId,
          previousCertifiedCumValue: line.prevCertifiedCumValue,
          certifiedCumValue: certifiedLine.certifiedCumValue,
        };
      });
      const computation = computeProgressCertificate({
        contractSum: revision.contractVersion.contractSum,
        policy,
        certifiedLines: engineLines,
        ledger: {
          advanceAmount,
          advanceRecoveredTotal,
          retentionWithheldTotal,
          retentionCapBasisContractSum,
        },
        adjustments: engineAdjustments,
        taxRuleSet,
      });

      const previousCertificate = await tx.paymentCertificate.findFirst({
        where: { contractId: application.contractId, kind: 'PROGRESS' },
        orderBy: [{ issueDate: 'desc' }, { createdAt: 'desc' }],
        select: { id: true },
      });
      const pcSequence = await this.sequences.next(application.contractId, 'PC', tx);
      const invoiceSequence = await this.sequences.next(application.contractId, 'INV', tx);
      const certificateNo = `PC-${application.contract.number}-${pcSequence}`;
      const invoiceNo = `INV-${application.contract.number}-${invoiceSequence}`;
      const dueDate = new Date(issueDate.getTime() + policy.paymentTermsDays * 24 * 60 * 60 * 1000);
      const snapshotObject = {
        engine: jsonBigInt(computation),
        adjustments: revision.adjustments.map((adjustment) => ({
          category: adjustment.category,
          description: adjustment.description,
          amount: adjustment.amount.toString(),
          affectsInvoiceDpp: adjustment.affectsInvoiceDpp,
          referenceCertificateId: adjustment.referenceCertificateId,
          metadata: adjustment.metadata,
        })),
        certifiedLines: normalized.map((entry) => ({
          sovItemId: entry.sovItemId,
          certifiedCumQty: entry.certifiedCumQty,
          certifiedCumBp: entry.certifiedCumBp,
          certifiedCumValue: entry.certifiedCumValue.toString(),
          note: entry.note,
        })),
        policyPresetCode: policy.presetCode,
        issueDate: issueDateOnly,
      };
      const certificate = await tx.paymentCertificate.create({
        data: {
          contractId: application.contractId,
          contractVersionId: revision.contractVersionId,
          periodId: application.periodId,
          applicationId: application.id,
          applicationRevisionId: revision.id,
          previousCertificateId: previousCertificate?.id ?? null,
          kind: 'PROGRESS',
          certificateNo,
          invoiceNo,
          issueDate,
          dueDate,
          certifiedByUserId: auth.userId,
          currentWorkValue: computation.currentWorkValue,
          advanceRecovery: computation.advanceRecovery,
          retentionWithheld: computation.retentionWithheld,
          retentionCapBasisContractSum: computation.retentionCapBasisContractSum,
          retentionCapAmount: computation.retentionCapAmount,
          adjustmentsInDpp: computation.adjustmentsInDpp,
          invoiceDpp: computation.invoiceDpp,
          ppnBase: computation.ppnBase,
          ppnAmount: computation.ppnAmount,
          pphBase: computation.pphBase,
          pphAmount: computation.pphAmount,
          ppnChargedToOwner: computation.ppnChargedToOwner,
          pphDeducted: computation.pphDeducted,
          adjustmentsPostTax: computation.adjustmentsPostTax,
          netPayable: computation.netPayable,
          taxRuleSetId: taxRuleSet.id,
          ppnRateBp: taxRuleSet.ppnRateBp,
          ppnDppFactorNum: taxRuleSet.ppnDppFactorNum,
          ppnDppFactorDen: taxRuleSet.ppnDppFactorDen,
          pphCategory: computation.pphCategory,
          pphRateBp: computation.pphRateBp,
          snapshot: jsonBigInt(snapshotObject) as unknown as Prisma.InputJsonObject,
          lines: {
            create: revision.lines.map((line) => {
              const certifiedLine = normalizedByItem.get(line.sovItemId);
              if (!certifiedLine) {
                throw new Error('Baris tersertifikasi tidak lengkap');
              }
              return {
                sovItemId: line.sovItemId,
                prevCertifiedCumQty: line.prevCertifiedCumQty,
                prevCertifiedCumBp: line.prevCertifiedCumBp,
                prevCertifiedCumValue: line.prevCertifiedCumValue,
                certifiedCumQty:
                  certifiedLine.certifiedCumQty === null
                    ? null
                    : new Prisma.Decimal(certifiedLine.certifiedCumQty),
                certifiedCumBp: certifiedLine.certifiedCumBp,
                certifiedCumValue: certifiedLine.certifiedCumValue,
                currentValue: certifiedLine.certifiedCumValue - line.prevCertifiedCumValue,
                note: certifiedLine.note,
              };
            }),
          },
        },
      });
      if (computation.advanceRecovery > 0n) {
        await tx.advanceLedgerEntry.create({
          data: {
            contractId: application.contractId,
            entryType: 'RECOVERED',
            amount: computation.advanceRecovery,
            certificateId: certificate.id,
            createdByUserId: auth.userId,
          },
        });
      }
      if (computation.retentionWithheld > 0n) {
        await tx.retentionLedgerEntry.create({
          data: {
            contractId: application.contractId,
            entryType: 'WITHHELD',
            amount: computation.retentionWithheld,
            certificateId: certificate.id,
            createdByUserId: auth.userId,
          },
        });
      }

      const certifiedJson = normalized.map((entry) => ({
        sovItemId: entry.sovItemId,
        certifiedCumQty: entry.certifiedCumQty,
        certifiedCumBp: entry.certifiedCumBp,
        certifiedCumValue: toMoney(entry.certifiedCumValue),
        note: entry.note,
      }));
      const totalCertifiedValue = normalized.reduce(
        (sum, entry) => sum + entry.certifiedCumValue,
        0n,
      );
      await tx.paymentApplication.update({
        where: { id: application.id },
        data: {
          status: 'CERTIFIED',
          certifiedAt: now,
          certifiedByUserId: auth.userId,
          ownerDecision: 'CERTIFY',
          ownerDecisionComment: storedComment,
          ownerDecidedAt: now,
          ownerDecidedByUserId: auth.userId,
          certifiedLines: certifiedJson as unknown as Prisma.InputJsonArray,
          updatedAt: now,
        },
      });
      await this.audit.record({
        auth,
        organizationId: application.contract.contractorOrgId,
        entityType: 'PaymentApplication',
        entityId: application.id,
        action: 'payment_application.owner_certified',
        summary: `Owner menyertifikasi pengajuan ${application.number}`,
        metadata: {
          contractId: application.contractId,
          periodId: application.periodId,
          revisionNo: revision.revisionNo,
          comment: storedComment,
          lineCount: normalized.length,
          certifiedCumValue: totalCertifiedValue.toString(),
          certificateId: certificate.id,
          certificateNo,
          invoiceNo,
          netPayable: computation.netPayable.toString(),
          ppnAmount: computation.ppnAmount.toString(),
          pphAmount: computation.pphAmount.toString(),
          advanceRecovery: computation.advanceRecovery.toString(),
          retentionWithheld: computation.retentionWithheld.toString(),
          dueDate: dueDate.toISOString().slice(0, 10),
        },
        client: tx,
      });
      await this.audit.record({
        auth,
        organizationId: application.contract.contractorOrgId,
        entityType: 'PaymentCertificate',
        entityId: certificate.id,
        action: 'certificate.issued',
        summary: `Sertifikat ${certificateNo} / invoice ${invoiceNo} diterbitkan`,
        metadata: {
          contractId: application.contractId,
          applicationId: application.id,
          applicationRevisionId: revision.id,
          certificateNo,
          invoiceNo,
          issueDate: issueDateOnly,
          dueDate: dueDate.toISOString().slice(0, 10),
          netPayable: computation.netPayable.toString(),
          taxRuleSetId: taxRuleSet.id,
          ppnRateBp: taxRuleSet.ppnRateBp,
          pphCategory: computation.pphCategory,
          pphRateBp: computation.pphRateBp,
        },
        client: tx,
      });
      await this.documents.createCertificateDocuments(tx, certificate.id);
      await this.notifications.notifyContractor(tx, application.contractId, {
        type: 'CERTIFICATE_ISSUED',
        title: `Sertifikat ${certificateNo} diterbitkan`,
        body: `Pengajuan ${application.number} proyek ${application.contract.project.name} disertifikasi owner; sertifikat ${certificateNo} / invoice ${invoiceNo} diterbitkan.`,
        entityType: 'PaymentCertificate',
        entityId: certificate.id,
      });
    });

    return this.viewById(applicationId);
  }

  private async computeStaleFlags(
    client: Prisma.TransactionClient | PrismaService,
    params: {
      periodId: string;
      contractVersionId: string;
      measurementId: string;
      contractCurrentVersionId: string | null;
    },
  ): Promise<string[]> {
    const latestConfirmed = await client.progressMeasurement.findFirst({
      where: { periodId: params.periodId, status: 'CONFIRMED' },
      orderBy: { revisionNo: 'desc' },
      select: { id: true },
    });
    const flags: string[] = [];
    if (!latestConfirmed || latestConfirmed.id !== params.measurementId) {
      flags.push('MEASUREMENT_STALE');
    }
    if (
      params.contractCurrentVersionId !== null &&
      params.contractCurrentVersionId !== params.contractVersionId
    ) {
      flags.push('SOV_VERSION_STALE');
    }
    return flags;
  }

  private async internalApprovedApplicationIds(applications: { id: string }[]): Promise<string[]> {
    if (applications.length === 0) {
      return [];
    }
    const requests = await this.prisma.approvalRequest.findMany({
      where: {
        entityType: 'PAYMENT_APPLICATION',
        entityId: { in: applications.map((application) => application.id) },
        status: 'APPROVED',
      },
      select: { entityId: true },
    });
    return [...new Set(requests.map((request) => request.entityId))];
  }

  private async findOwnerVisible(
    auth: AuthContext,
    applicationId: string,
  ): Promise<{ id: string }> {
    const application = await this.prisma.paymentApplication.findFirst({
      where: {
        id: applicationId,
        contract: {
          status: { in: ['ACTIVE', 'CLOSED'] },
          project: {
            ownerOrgId: auth.organizationId,
            ownerAccess: { some: { userId: auth.userId } },
          },
        },
      },
      select: { id: true, status: true },
    });
    if (!application) {
      throw ApiError.notFound('Pengajuan pembayaran tidak ditemukan');
    }
    const visibleStatuses: PaymentApplicationStatus[] = [
      'OWNER_REVIEW',
      'CERTIFIED',
      'REJECTED',
      'CANCELLED',
    ];
    if (visibleStatuses.includes(application.status)) {
      return { id: application.id };
    }
    if (application.status === 'CHANGES_REQUESTED') {
      const approved = await this.prisma.approvalRequest.findFirst({
        where: {
          entityType: 'PAYMENT_APPLICATION',
          entityId: application.id,
          status: 'APPROVED',
        },
        select: { id: true },
      });
      if (approved) {
        return { id: application.id };
      }
    }
    throw ApiError.notFound('Pengajuan pembayaran tidak ditemukan');
  }

  private async latestDecision(applicationId: string): Promise<{
    status: string;
    comment: string | null;
    decidedAt: Date | null;
  } | null> {
    const application = await this.prisma.paymentApplication.findUnique({
      where: { id: applicationId },
      select: {
        status: true,
        ownerDecision: true,
        ownerDecisionComment: true,
        ownerDecidedAt: true,
      },
    });
    if (
      application &&
      ((application.status === 'CHANGES_REQUESTED' &&
        application.ownerDecision === 'REQUEST_CHANGES') ||
        (application.status === 'REJECTED' && application.ownerDecision === 'REJECT'))
    ) {
      return {
        status: application.status,
        comment: application.ownerDecisionComment,
        decidedAt: application.ownerDecidedAt,
      };
    }
    const request = await this.prisma.approvalRequest.findFirst({
      where: {
        entityType: 'PAYMENT_APPLICATION',
        entityId: applicationId,
        status: { in: ['CHANGES_REQUESTED', 'REJECTED'] },
      },
      orderBy: { createdAt: 'desc' },
      include: { steps: { orderBy: { stepNo: 'asc' } } },
    });
    if (!request) {
      return null;
    }
    const stepWithComment = [...request.steps]
      .reverse()
      .find((step) => step.comment !== null && step.comment.length > 0);
    return {
      status: request.status,
      comment: stepWithComment?.comment ?? null,
      decidedAt: stepWithComment?.decidedAt ?? request.closedAt,
    };
  }

  private async findForContractor(
    auth: AuthContext,
    applicationId: string,
  ): Promise<ApplicationWithDetails> {
    const application = await this.prisma.paymentApplication.findFirst({
      where: { id: applicationId, contract: { contractorOrgId: auth.organizationId } },
      include: APPLICATION_INCLUDE,
    });
    if (!application) {
      throw ApiError.notFound('Pengajuan pembayaran tidak ditemukan');
    }
    return application;
  }

  private async viewById(applicationId: string): Promise<PaymentApplicationView> {
    const application = await this.prisma.paymentApplication.findUniqueOrThrow({
      where: { id: applicationId },
      include: APPLICATION_INCLUDE,
    });
    const view = this.toView(application);
    view.latestDecision = await this.latestDecision(applicationId);
    const certificate = await this.prisma.paymentCertificate.findFirst({
      where: { applicationId },
      orderBy: { createdAt: 'desc' },
      select: {
        id: true,
        certificateNo: true,
        invoiceNo: true,
        issueDate: true,
        dueDate: true,
        netPayable: true,
      },
    });
    view.certificate = certificate
      ? {
          id: certificate.id,
          certificateNo: certificate.certificateNo,
          invoiceNo: certificate.invoiceNo,
          issueDate: certificate.issueDate.toISOString().slice(0, 10),
          dueDate: certificate.dueDate ? certificate.dueDate.toISOString().slice(0, 10) : null,
          netPayable: toMoney(certificate.netPayable),
        }
      : null;
    return view;
  }

  private currentRevision(application: ApplicationWithDetails): RevisionWithDetails | null {
    return (
      application.revisions.find((revision) => revision.id === application.currentRevisionId) ??
      application.revisions[application.revisions.length - 1] ??
      null
    );
  }

  private toAdjustmentView(adjustment: {
    id: string;
    category: AdjustmentCategory;
    description: string;
    amount: bigint;
    affectsInvoiceDpp: boolean;
    referenceCertificateId: string | null;
    metadata: Prisma.JsonValue | null;
    sortOrder: number;
  }): ApplicationAdjustmentView {
    return {
      id: adjustment.id,
      category: adjustment.category,
      description: adjustment.description,
      amount: toMoney(adjustment.amount),
      affectsInvoiceDpp: adjustment.affectsInvoiceDpp,
      referenceCertificateId: adjustment.referenceCertificateId,
      metadata: adjustment.metadata,
      sortOrder: adjustment.sortOrder,
    };
  }

  private toRevisionView(revision: RevisionWithDetails): ApplicationRevisionView {
    const earnedByItem = new Map(
      revision.measurement.lines.map((line) => [line.sovItemId, line] as const),
    );
    return {
      id: revision.id,
      revisionNo: revision.revisionNo,
      contractVersionId: revision.contractVersionId,
      contractVersionNo: revision.contractVersion.versionNo,
      measurementId: revision.measurementId,
      measurementRevisionNo: revision.measurement.revisionNo,
      changeReason: revision.changeReason,
      staleFlags: revision.staleFlags,
      isStale: revision.staleFlags.length > 0,
      createdAt: revision.createdAt,
      lines: [...revision.lines]
        .sort((a, b) => {
          const orderDiff = a.sortOrder - b.sortOrder;
          return orderDiff !== 0 ? orderDiff : a.sovItem.code.localeCompare(b.sovItem.code);
        })
        .map((line) => {
          const earned = earnedByItem.get(line.sovItemId);
          return {
            id: line.id,
            sovItemId: line.sovItemId,
            code: line.sovItem.code,
            description: line.sovItem.description,
            category: line.sovItem.category,
            measurementMode: line.sovItem.measurementMode,
            unit: line.sovItem.unit,
            quantity: line.sovItem.quantity?.toString() ?? null,
            unitRate: line.sovItem.unitRate?.toString() ?? null,
            itemAmount: toMoney(line.sovItem.amount),
            claimedCumQty: line.claimedCumQty?.toString() ?? null,
            claimedCumBp: line.claimedCumBp,
            claimedCumValue: toMoney(line.claimedCumValue),
            prevCertifiedCumQty: line.prevCertifiedCumQty?.toString() ?? null,
            prevCertifiedCumBp: line.prevCertifiedCumBp,
            prevCertifiedCumValue: toMoney(line.prevCertifiedCumValue),
            earnedCumQty: earned?.cumQty?.toString() ?? null,
            earnedCumBp: earned?.cumPercentBp ?? null,
            earnedCumValue: toMoney(earned?.earnedCumValue ?? 0n),
            sortOrder: line.sortOrder,
          };
        }),
      adjustments: revision.adjustments.map((adjustment) => this.toAdjustmentView(adjustment)),
    };
  }

  private toView(application: ApplicationWithDetails): PaymentApplicationView {
    const revision = this.currentRevision(application);
    const revisionView: ApplicationRevisionView | null = revision
      ? this.toRevisionView(revision)
      : null;
    const claimedCumValue = (revisionView?.lines ?? []).reduce(
      (sum, line) => sum + line.claimedCumValue,
      0,
    );
    const prevCertifiedCumValue = (revisionView?.lines ?? []).reduce(
      (sum, line) => sum + line.prevCertifiedCumValue,
      0,
    );
    return {
      id: application.id,
      contractId: application.contractId,
      periodId: application.periodId,
      periodLabel: application.period.label,
      periodSequence: application.period.sequence,
      periodStatus: application.period.status,
      number: application.number,
      kind: application.kind,
      status: application.status,
      currentRevisionId: application.currentRevisionId,
      currentRevisionNo: application.currentRevisionNo,
      createdByUserId: application.createdByUserId,
      createdAt: application.createdAt,
      updatedAt: application.updatedAt,
      submittedAt: application.submittedAt,
      certifiedAt: application.certifiedAt,
      currentRevision: revisionView,
      revisionHistory: application.revisions.map((entry) => ({
        id: entry.id,
        revisionNo: entry.revisionNo,
        contractVersionId: entry.contractVersionId,
        measurementId: entry.measurementId,
        changeReason: entry.changeReason,
        staleFlags: entry.staleFlags,
        createdAt: entry.createdAt,
      })),
      totals: {
        claimedCumValue,
        prevCertifiedCumValue,
        claimedCurrentValue: claimedCumValue - prevCertifiedCumValue,
      },
      latestDecision: null,
      ownerDecision: application.ownerDecision,
      ownerDecisionComment: application.ownerDecisionComment,
      ownerDecidedAt: application.ownerDecidedAt,
      ownerDecidedByUserId: application.ownerDecidedByUserId,
      certifiedByUserId: application.certifiedByUserId,
      certifiedLines: parseCertifiedLines(application.certifiedLines),
      certificate: null,
    };
  }
}
