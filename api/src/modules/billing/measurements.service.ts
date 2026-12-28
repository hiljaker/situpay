import { Injectable } from '@nestjs/common';
import { Prisma, type MeasurementStatus } from '@prisma/client';
import {
  parseScaledDecimal,
  quantityTimesRateToRupiah,
  weightedValueToRupiah,
} from '../../domain/money';
import { ApiError, type ErrorDetail } from '../../platform/http/api-error';
import { PrismaService } from '../../platform/prisma/prisma.service';
import { AuditService } from '../audit/audit.service';
import type { AuthContext } from '../identity/auth.types';
import type { CreateMeasurementDto, UpdateMeasurementLinesDto } from './dto/measurements.dto';

export interface MeasurementLineView {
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
  sortOrder: number;
  cumQty: string | null;
  cumPercentBp: number | null;
  earnedCumValue: number;
}

export interface MeasurementView {
  id: string;
  contractId: string;
  periodId: string;
  periodLabel: string;
  periodSequence: number;
  periodStatus: string;
  revisionNo: number;
  contractVersionId: string;
  contractVersionNo: number;
  status: MeasurementStatus;
  note: string | null;
  enteredByUserId: string | null;
  confirmedByUserId: string | null;
  confirmedAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
  itemCount: number;
  totalEarned: number;
  lines: MeasurementLineView[];
}

function toMoney(value: bigint): number {
  if (value > BigInt(Number.MAX_SAFE_INTEGER) || value < BigInt(Number.MIN_SAFE_INTEGER)) {
    throw new Error('Nominal di luar rentang aman JSON');
  }
  return Number(value);
}

const MEASUREMENT_INCLUDE = {
  period: true,
  contractVersion: true,
  lines: { include: { sovItem: true } },
} satisfies Prisma.ProgressMeasurementInclude;

type MeasurementWithDetails = Prisma.ProgressMeasurementGetPayload<{
  include: typeof MEASUREMENT_INCLUDE;
}>;

@Injectable()
export class MeasurementsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  async create(
    auth: AuthContext,
    periodId: string,
    dto: CreateMeasurementDto,
  ): Promise<MeasurementView> {
    const candidate = await this.prisma.billingPeriod.findFirst({
      where: { id: periodId, contract: { contractorOrgId: auth.organizationId } },
      select: { id: true },
    });
    if (!candidate) {
      throw ApiError.notFound('Periode tidak ditemukan');
    }

    const measurementId = await this.prisma.$transaction(async (tx) => {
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
      let version;
      if (dto.contractVersionId !== undefined) {
        version = await tx.contractVersion.findFirst({
          where: { id: dto.contractVersionId, contractId: period.contractId },
        });
        if (!version) {
          throw ApiError.validation('Versi kontrak tidak ditemukan pada kontrak ini', [
            { field: 'contractVersionId', reason: 'not_found' },
          ]);
        }
      } else {
        version = await tx.contractVersion.findUnique({
          where: {
            contractId_versionNo: {
              contractId: period.contractId,
              versionNo: period.contract.currentVersionNo,
            },
          },
        });
        if (!version) {
          throw ApiError.conflict('CONTRACT_STATE_CONFLICT', 'Versi kontrak aktif tidak ditemukan');
        }
      }

      const existingDraft = await tx.progressMeasurement.findFirst({
        where: { periodId: period.id, status: 'DRAFT' },
        select: { id: true, revisionNo: true },
      });
      if (existingDraft) {
        throw ApiError.conflict(
          'MEASUREMENT_DRAFT_EXISTS',
          'Periode ini masih memiliki draft pengukuran yang belum dikonfirmasi',
          [
            {
              field: 'periodId',
              reason: 'draft_measurement_exists',
              measurementId: existingDraft.id,
              revisionNo: existingDraft.revisionNo,
            },
          ],
        );
      }

      const latest = await tx.progressMeasurement.findFirst({
        where: { periodId: period.id },
        orderBy: { revisionNo: 'desc' },
        select: { revisionNo: true },
      });
      const revisionNo = (latest?.revisionNo ?? 0) + 1;

      const previous = await this.findPrefillSource(
        tx,
        period.contractId,
        period.id,
        period.sequence,
      );
      const previousLines = new Map(
        (previous?.lines ?? []).map((line) => [line.sovItemId, line] as const),
      );

      const items = await tx.sovItem.findMany({
        where: { contractId: period.contractId, addedInVersionNo: { lte: version.versionNo } },
        orderBy: [{ sortOrder: 'asc' }, { code: 'asc' }],
      });

      const created = await tx.progressMeasurement.create({
        data: {
          contractId: period.contractId,
          periodId: period.id,
          revisionNo,
          contractVersionId: version.id,
          status: 'DRAFT',
          note: dto.note?.trim() ? dto.note.trim() : null,
          enteredByUserId: auth.userId,
          lines: {
            create: items.map((item) => {
              const prior = previousLines.get(item.id);
              if (item.measurementMode === 'QUANTITY') {
                return {
                  sovItemId: item.id,
                  cumQty: prior?.cumQty ?? new Prisma.Decimal(0),
                  cumPercentBp: null,
                  earnedCumValue: prior?.earnedCumValue ?? 0n,
                  sortOrder: item.sortOrder,
                };
              }
              return {
                sovItemId: item.id,
                cumQty: null,
                cumPercentBp: prior?.cumPercentBp ?? 0,
                earnedCumValue: prior?.earnedCumValue ?? 0n,
                sortOrder: item.sortOrder,
              };
            }),
          },
        },
        select: { id: true, revisionNo: true },
      });
      await this.audit.record({
        auth,
        entityType: 'ProgressMeasurement',
        entityId: created.id,
        action: 'measurement.created',
        summary: `Draft pengukuran periode ${period.label} revisi ${created.revisionNo} dibuat`,
        metadata: {
          contractId: period.contractId,
          periodId: period.id,
          revisionNo: created.revisionNo,
          contractVersionNo: version.versionNo,
          prefilledFromMeasurementId: previous?.id ?? null,
          itemCount: items.length,
        },
        client: tx,
      });
      return created.id;
    });

    return this.viewById(measurementId);
  }

  async list(auth: AuthContext, periodId: string): Promise<MeasurementView[]> {
    const period = await this.prisma.billingPeriod.findFirst({
      where: { id: periodId, contract: { contractorOrgId: auth.organizationId } },
      select: { id: true },
    });
    if (!period) {
      throw ApiError.notFound('Periode tidak ditemukan');
    }
    const measurements = await this.prisma.progressMeasurement.findMany({
      where: { periodId: period.id },
      orderBy: { revisionNo: 'asc' },
      include: MEASUREMENT_INCLUDE,
    });
    return measurements.map((measurement) => this.toView(measurement));
  }

  async get(auth: AuthContext, measurementId: string): Promise<MeasurementView> {
    const measurement = await this.prisma.progressMeasurement.findFirst({
      where: { id: measurementId, contract: { contractorOrgId: auth.organizationId } },
      select: { id: true },
    });
    if (!measurement) {
      throw ApiError.notFound('Pengukuran tidak ditemukan');
    }
    return this.viewById(measurement.id);
  }

  async updateLines(
    auth: AuthContext,
    measurementId: string,
    dto: UpdateMeasurementLinesDto,
  ): Promise<MeasurementView> {
    const candidate = await this.prisma.progressMeasurement.findFirst({
      where: { id: measurementId, contract: { contractorOrgId: auth.organizationId } },
      select: { id: true, periodId: true },
    });
    if (!candidate) {
      throw ApiError.notFound('Pengukuran tidak ditemukan');
    }

    await this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`
        SELECT id FROM billing_periods WHERE id = ${candidate.periodId}::uuid FOR UPDATE
      `;
      await tx.$queryRaw`
        SELECT id FROM progress_measurements WHERE id = ${candidate.id}::uuid FOR UPDATE
      `;
      const measurement = await tx.progressMeasurement.findUniqueOrThrow({
        where: { id: candidate.id },
        include: { period: true, lines: { include: { sovItem: true } } },
      });
      if (measurement.period.status !== 'OPEN') {
        throw ApiError.conflict('PERIOD_CLOSED', 'Periode sudah ditutup');
      }
      if (measurement.status !== 'DRAFT') {
        throw ApiError.conflict(
          'MEASUREMENT_NOT_DRAFT',
          'Pengukuran yang sudah dikonfirmasi bersifat immutable; buat revisi baru',
        );
      }
      const linesByItem = new Map(measurement.lines.map((line) => [line.sovItemId, line] as const));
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
          throw ApiError.validation('Item tidak termasuk cakupan pengukuran ini', [
            { field: `lines.${index}.sovItemId`, reason: 'not_in_measurement_scope' },
          ]);
        }
        const item = line.sovItem;

        if (item.measurementMode === 'QUANTITY') {
          const cumQty = input.cumQty;
          const modeDetails: ErrorDetail[] = [];
          if (cumQty === undefined) {
            modeDetails.push({
              field: `lines.${index}.cumQty`,
              reason: 'required_for_quantity_mode',
            });
          }
          if (input.cumPercentBp !== undefined) {
            modeDetails.push({
              field: `lines.${index}.cumPercentBp`,
              reason: 'forbidden_for_quantity_mode',
            });
          }
          if (cumQty === undefined || modeDetails.length > 0) {
            throw ApiError.conflict(
              'MEASUREMENT_VALUE_INVALID',
              'Baris QUANTITY membutuhkan cumQty dan tidak menerima cumPercentBp',
              modeDetails,
            );
          }
          let cumScaled: bigint;
          try {
            cumScaled = parseScaledDecimal(cumQty, 4);
          } catch {
            throw ApiError.conflict('MEASUREMENT_VALUE_INVALID', 'Format cumQty tidak valid', [
              { field: `lines.${index}.cumQty`, reason: 'invalid_decimal' },
            ]);
          }
          if (item.quantity === null || item.unitRate === null) {
            throw new Error('Item QUANTITY tidak memiliki quantity/unitRate');
          }
          const maxScaled = parseScaledDecimal(item.quantity.toString(), 4);
          if (cumScaled < 0n || cumScaled > maxScaled) {
            throw ApiError.conflict(
              'MEASUREMENT_VALUE_INVALID',
              'Progres kumulatif di luar kapasitas item',
              [
                {
                  field: `lines.${index}.cumQty`,
                  reason: 'out_of_range',
                  min: '0',
                  maxQuantity: item.quantity.toString(),
                  value: cumQty,
                },
              ],
            );
          }
          const earned = quantityTimesRateToRupiah(cumQty, item.unitRate.toString());
          await tx.progressMeasurementLine.update({
            where: { id: line.id },
            data: {
              cumQty: new Prisma.Decimal(cumQty),
              cumPercentBp: null,
              earnedCumValue: earned,
            },
          });
          continue;
        }

        const cumPercentBp = input.cumPercentBp;
        const weightDetails: ErrorDetail[] = [];
        if (cumPercentBp === undefined) {
          weightDetails.push({
            field: `lines.${index}.cumPercentBp`,
            reason: 'required_for_weight_mode',
          });
        }
        if (input.cumQty !== undefined) {
          weightDetails.push({
            field: `lines.${index}.cumQty`,
            reason: 'forbidden_for_weight_mode',
          });
        }
        if (cumPercentBp === undefined || weightDetails.length > 0) {
          throw ApiError.conflict(
            'MEASUREMENT_VALUE_INVALID',
            'Baris WEIGHT membutuhkan cumPercentBp dan tidak menerima cumQty',
            weightDetails,
          );
        }
        if (!Number.isInteger(cumPercentBp) || cumPercentBp < 0 || cumPercentBp > 10_000) {
          throw ApiError.conflict(
            'MEASUREMENT_VALUE_INVALID',
            'Progres kumulatif WEIGHT harus 0..10000 basis poin',
            [
              {
                field: `lines.${index}.cumPercentBp`,
                reason: 'out_of_range',
                min: 0,
                max: 10_000,
                value: cumPercentBp,
              },
            ],
          );
        }
        const earned = weightedValueToRupiah(item.amount, cumPercentBp);
        await tx.progressMeasurementLine.update({
          where: { id: line.id },
          data: {
            cumQty: null,
            cumPercentBp,
            earnedCumValue: earned,
          },
        });
      }

      await tx.progressMeasurement.update({
        where: { id: measurement.id },
        data: { updatedAt: new Date() },
      });
      const total = await tx.progressMeasurementLine.aggregate({
        where: { measurementId: measurement.id },
        _sum: { earnedCumValue: true },
      });
      await this.audit.record({
        auth,
        entityType: 'ProgressMeasurement',
        entityId: measurement.id,
        action: 'measurement.lines_updated',
        summary: `Draft pengukuran revisi ${measurement.revisionNo} diperbarui`,
        metadata: {
          contractId: measurement.contractId,
          periodId: measurement.periodId,
          revisionNo: measurement.revisionNo,
          updatedLineCount: dto.lines.length,
          totalEarned: (total._sum.earnedCumValue ?? 0n).toString(),
        },
        client: tx,
      });
    });

    return this.viewById(candidate.id);
  }

  private async findPrefillSource(
    tx: Prisma.TransactionClient,
    contractId: string,
    periodId: string,
    periodSequence: number,
  ) {
    const samePeriod = await tx.progressMeasurement.findFirst({
      where: { periodId, status: 'CONFIRMED' },
      orderBy: { revisionNo: 'desc' },
      include: { lines: true },
    });
    if (samePeriod) {
      return samePeriod;
    }
    return tx.progressMeasurement.findFirst({
      where: {
        contractId,
        status: 'CONFIRMED',
        period: { sequence: { lt: periodSequence } },
      },
      orderBy: [{ period: { sequence: 'desc' } }, { revisionNo: 'desc' }],
      include: { lines: true },
    });
  }

  private async viewById(measurementId: string): Promise<MeasurementView> {
    const measurement = await this.prisma.progressMeasurement.findUniqueOrThrow({
      where: { id: measurementId },
      include: MEASUREMENT_INCLUDE,
    });
    return this.toView(measurement);
  }

  private toView(measurement: MeasurementWithDetails): MeasurementView {
    const lines = [...measurement.lines].sort((a, b) => {
      const orderDiff = a.sortOrder - b.sortOrder;
      if (orderDiff !== 0) {
        return orderDiff;
      }
      return a.sovItem.code.localeCompare(b.sovItem.code);
    });
    const totalEarned = lines.reduce((sum, line) => sum + line.earnedCumValue, 0n);
    return {
      id: measurement.id,
      contractId: measurement.contractId,
      periodId: measurement.periodId,
      periodLabel: measurement.period.label,
      periodSequence: measurement.period.sequence,
      periodStatus: measurement.period.status,
      revisionNo: measurement.revisionNo,
      contractVersionId: measurement.contractVersionId,
      contractVersionNo: measurement.contractVersion.versionNo,
      status: measurement.status,
      note: measurement.note,
      enteredByUserId: measurement.enteredByUserId,
      confirmedByUserId: measurement.confirmedByUserId,
      confirmedAt: measurement.confirmedAt,
      createdAt: measurement.createdAt,
      updatedAt: measurement.updatedAt,
      itemCount: lines.length,
      totalEarned: toMoney(totalEarned),
      lines: lines.map((line) => ({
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
        sortOrder: line.sortOrder,
        cumQty: line.cumQty?.toString() ?? null,
        cumPercentBp: line.cumPercentBp,
        earnedCumValue: toMoney(line.earnedCumValue),
      })),
    };
  }
}
