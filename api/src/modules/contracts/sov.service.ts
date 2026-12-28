import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { ApiError, type ErrorDetail } from '../../platform/http/api-error';
import { PrismaService } from '../../platform/prisma/prisma.service';
import { proportionBasisPoints, quantityTimesRateToRupiah } from '../../domain/money';
import { AuditService } from '../audit/audit.service';
import type { AuthContext } from '../identity/auth.types';
import type { CreateSovItemDto, UpdateSovItemDto } from './dto/sov.dto';

export interface SovItemView {
  id: string;
  contractId: string;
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
  sortOrder: number;
  createdAt: Date;
}

export interface SovDraftView {
  contractId: string;
  baselineContractSum: number;
  totalAmount: number;
  difference: number;
  itemCount: number;
  items: SovItemView[];
}

interface NormalizedSovInput {
  code: string;
  description: string;
  category: string | null;
  measurementMode: 'QUANTITY' | 'WEIGHT';
  unit: string | null;
  quantity: string | null;
  unitRate: string | null;
  amount: bigint;
  sortOrder: number;
}

function toMoney(value: bigint): number {
  if (value > BigInt(Number.MAX_SAFE_INTEGER) || value < BigInt(Number.MIN_SAFE_INTEGER)) {
    throw new Error('Nominal di luar rentang aman JSON');
  }
  return Number(value);
}

@Injectable()
export class SovService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  async listDraft(auth: AuthContext, contractId: string): Promise<SovDraftView> {
    const contract = await this.getDraftContract(auth, contractId);
    const items = await this.prisma.sovItem.findMany({
      where: { contractId: contract.id },
      orderBy: [{ sortOrder: 'asc' }, { code: 'asc' }],
    });
    const total = items.reduce((sum, item) => sum + item.amount, 0n);
    return {
      contractId: contract.id,
      baselineContractSum: toMoney(contract.baselineContractSum),
      totalAmount: toMoney(total),
      difference: toMoney(contract.baselineContractSum - total),
      itemCount: items.length,
      items: items.map((item) => this.toView(item, contract.baselineContractSum)),
    };
  }

  async create(auth: AuthContext, contractId: string, dto: CreateSovItemDto): Promise<SovItemView> {
    const contract = await this.getDraftContract(auth, contractId);
    const normalized = this.normalizeNewItem(dto);
    try {
      const item = await this.prisma.sovItem.create({
        data: {
          contractId: contract.id,
          code: normalized.code,
          description: normalized.description,
          category: normalized.category,
          measurementMode: normalized.measurementMode,
          unit: normalized.unit,
          quantity: normalized.quantity === null ? null : new Prisma.Decimal(normalized.quantity),
          unitRate: normalized.unitRate === null ? null : new Prisma.Decimal(normalized.unitRate),
          amount: normalized.amount,
          addedInVersionNo: 0,
          sortOrder: normalized.sortOrder,
        },
      });
      await this.audit.record({
        auth,
        entityType: 'SovItem',
        entityId: item.id,
        action: 'sov.item_created',
        summary: `Item SOV ${item.code} ditambahkan`,
        metadata: { contractId: contract.id, amount: item.amount.toString() },
      });
      return this.toView(item, contract.baselineContractSum);
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
        throw ApiError.conflict(
          'SOV_CODE_CONFLICT',
          'Kode item SOV sudah dipakai pada kontrak ini',
        );
      }
      throw error;
    }
  }

  async update(
    auth: AuthContext,
    contractId: string,
    itemId: string,
    dto: UpdateSovItemDto,
  ): Promise<SovItemView> {
    const contract = await this.getDraftContract(auth, contractId);
    const existing = await this.prisma.sovItem.findFirst({
      where: { id: itemId, contractId: contract.id },
    });
    if (!existing) {
      throw ApiError.notFound('Item SOV tidak ditemukan');
    }

    const normalized = this.normalizeUpdate(existing, dto);
    try {
      const item = await this.prisma.sovItem.update({
        where: { id: existing.id },
        data: {
          code: normalized.code,
          description: normalized.description,
          category: normalized.category,
          measurementMode: normalized.measurementMode,
          unit: normalized.unit,
          quantity: normalized.quantity === null ? null : new Prisma.Decimal(normalized.quantity),
          unitRate: normalized.unitRate === null ? null : new Prisma.Decimal(normalized.unitRate),
          amount: normalized.amount,
          sortOrder: normalized.sortOrder,
        },
      });
      await this.audit.record({
        auth,
        entityType: 'SovItem',
        entityId: item.id,
        action: 'sov.item_updated',
        summary: `Item SOV ${item.code} diperbarui`,
        metadata: { contractId: contract.id, amount: item.amount.toString() },
      });
      return this.toView(item, contract.baselineContractSum);
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
        throw ApiError.conflict(
          'SOV_CODE_CONFLICT',
          'Kode item SOV sudah dipakai pada kontrak ini',
        );
      }
      throw error;
    }
  }

  async remove(auth: AuthContext, contractId: string, itemId: string): Promise<void> {
    const contract = await this.getDraftContract(auth, contractId);
    const existing = await this.prisma.sovItem.findFirst({
      where: { id: itemId, contractId: contract.id },
    });
    if (!existing) {
      throw ApiError.notFound('Item SOV tidak ditemukan');
    }
    await this.prisma.sovItem.delete({ where: { id: existing.id } });
    await this.audit.record({
      auth,
      entityType: 'SovItem',
      entityId: existing.id,
      action: 'sov.item_deleted',
      summary: `Item SOV ${existing.code} dihapus dari draft`,
      metadata: { contractId: contract.id },
    });
  }

  private async getDraftContract(auth: AuthContext, contractId: string) {
    const contract = await this.prisma.contract.findFirst({
      where: { id: contractId, contractorOrgId: auth.organizationId },
    });
    if (!contract) {
      throw ApiError.notFound('Kontrak tidak ditemukan');
    }
    if (contract.status !== 'DRAFT') {
      throw ApiError.conflict(
        'CONTRACT_NOT_DRAFT',
        'SOV hanya dapat diubah saat kontrak masih draft',
      );
    }
    return contract;
  }

  private normalizeNewItem(dto: CreateSovItemDto): NormalizedSovInput {
    return this.buildItem({
      code: dto.code,
      description: dto.description,
      category: dto.category ?? null,
      measurementMode: dto.measurementMode,
      unit: dto.unit ?? null,
      quantity: dto.quantity,
      unitRate: dto.unitRate,
      amount: dto.amount,
      sortOrder: dto.sortOrder ?? 0,
      previous: null,
    });
  }

  private normalizeUpdate(
    existing: {
      code: string;
      description: string;
      category: string | null;
      measurementMode: 'QUANTITY' | 'WEIGHT';
      unit: string | null;
      quantity: Prisma.Decimal | null;
      unitRate: Prisma.Decimal | null;
      amount: bigint;
      sortOrder: number;
    },
    dto: UpdateSovItemDto,
  ): NormalizedSovInput {
    const nextMode = dto.measurementMode ?? existing.measurementMode;
    const modeChanged = nextMode !== existing.measurementMode;
    return this.buildItem({
      code: dto.code ?? existing.code,
      description: dto.description ?? existing.description,
      category: dto.category !== undefined ? dto.category || null : existing.category,
      measurementMode: nextMode,
      unit: dto.unit !== undefined ? dto.unit || null : existing.unit,
      quantity:
        dto.quantity ?? (modeChanged ? undefined : (existing.quantity?.toString() ?? undefined)),
      unitRate:
        dto.unitRate ?? (modeChanged ? undefined : (existing.unitRate?.toString() ?? undefined)),
      amount: dto.amount,
      sortOrder: dto.sortOrder ?? existing.sortOrder,
      previous: {
        measurementMode: existing.measurementMode,
        quantity: existing.quantity?.toString() ?? null,
        unitRate: existing.unitRate?.toString() ?? null,
        amount: existing.amount,
      },
    });
  }

  private buildItem(input: {
    code: string;
    description: string;
    category: string | null;
    measurementMode: 'QUANTITY' | 'WEIGHT';
    unit: string | null;
    quantity?: string;
    unitRate?: string;
    amount?: number;
    sortOrder: number;
    previous: {
      measurementMode: 'QUANTITY' | 'WEIGHT';
      quantity: string | null;
      unitRate: string | null;
      amount: bigint;
    } | null;
  }): NormalizedSovInput {
    const code = input.code.trim();
    const description = input.description.trim();
    if (code.length === 0 || description.length === 0) {
      throw ApiError.validation('Kode dan uraian item wajib diisi', [
        { field: 'code', reason: 'required' },
        { field: 'description', reason: 'required' },
      ]);
    }

    if (input.measurementMode === 'QUANTITY') {
      if (input.quantity === undefined || input.unitRate === undefined) {
        throw ApiError.conflict(
          'SOV_ITEM_INVALID',
          'Item QUANTITY membutuhkan quantity dan unitRate',
          [
            { field: 'quantity', reason: 'required_for_quantity_mode' },
            { field: 'unitRate', reason: 'required_for_quantity_mode' },
          ],
        );
      }
      let computed: bigint;
      try {
        computed = quantityTimesRateToRupiah(input.quantity, input.unitRate);
      } catch {
        throw ApiError.conflict('SOV_ITEM_INVALID', 'Format quantity atau unitRate tidak valid', [
          { field: 'quantity', reason: 'invalid_decimal' },
          { field: 'unitRate', reason: 'invalid_decimal' },
        ]);
      }
      if (computed <= 0n) {
        throw ApiError.conflict('SOV_ITEM_INVALID', 'Amount item QUANTITY harus lebih dari 0', [
          { field: 'amount', reason: 'must_be_positive' },
        ]);
      }
      if (input.amount !== undefined && BigInt(input.amount) !== computed) {
        const details: ErrorDetail[] = [
          {
            field: 'amount',
            reason: 'must_equal_quantity_times_rate',
            expected: computed.toString(),
            actual: String(input.amount),
          },
        ];
        throw ApiError.conflict(
          'SOV_ITEM_INVALID',
          'Amount tidak sama dengan quantity × unitRate',
          details,
        );
      }
      return {
        code,
        description,
        category: input.category,
        measurementMode: 'QUANTITY',
        unit: input.unit,
        quantity: input.quantity,
        unitRate: input.unitRate,
        amount: computed,
        sortOrder: input.sortOrder,
      };
    }

    if (input.quantity !== undefined || input.unitRate !== undefined) {
      throw ApiError.conflict(
        'SOV_ITEM_INVALID',
        'Item WEIGHT tidak boleh memiliki quantity atau unitRate',
        [
          { field: 'quantity', reason: 'forbidden_for_weight_mode' },
          { field: 'unitRate', reason: 'forbidden_for_weight_mode' },
        ],
      );
    }

    let amount: bigint | null = input.amount !== undefined ? BigInt(input.amount) : null;
    if (amount === null && input.previous && input.previous.measurementMode === 'WEIGHT') {
      amount = input.previous.amount;
    }
    if (amount === null) {
      throw ApiError.conflict('SOV_ITEM_INVALID', 'Item WEIGHT membutuhkan amount', [
        { field: 'amount', reason: 'required_for_weight_mode' },
      ]);
    }
    if (amount === 0n) {
      throw ApiError.conflict('SOV_ITEM_INVALID', 'Amount item WEIGHT tidak boleh nol', [
        { field: 'amount', reason: 'must_not_be_zero' },
      ]);
    }
    return {
      code,
      description,
      category: input.category,
      measurementMode: 'WEIGHT',
      unit: input.unit,
      quantity: null,
      unitRate: null,
      amount,
      sortOrder: input.sortOrder,
    };
  }

  private toView(
    item: {
      id: string;
      contractId: string;
      code: string;
      description: string;
      category: string | null;
      measurementMode: 'QUANTITY' | 'WEIGHT';
      unit: string | null;
      quantity: Prisma.Decimal | null;
      unitRate: Prisma.Decimal | null;
      amount: bigint;
      addedInVersionNo: number;
      sortOrder: number;
      createdAt: Date;
    },
    baselineContractSum: bigint,
  ): SovItemView {
    return {
      id: item.id,
      contractId: item.contractId,
      code: item.code,
      description: item.description,
      category: item.category,
      measurementMode: item.measurementMode,
      unit: item.unit,
      quantity: item.quantity?.toString() ?? null,
      unitRate: item.unitRate?.toString() ?? null,
      amount: toMoney(item.amount),
      weightBp: Number(proportionBasisPoints(item.amount, baselineContractSum)),
      addedInVersionNo: item.addedInVersionNo,
      sortOrder: item.sortOrder,
      createdAt: item.createdAt,
    };
  }
}
