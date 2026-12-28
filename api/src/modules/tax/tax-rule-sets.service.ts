import { Injectable, type OnModuleInit } from '@nestjs/common';
import { Prisma, type TaxRuleSet as TaxRuleSetRow } from '@prisma/client';
import {
  TAX_RULE_SET_SEED_2026,
  parsePphRates,
  pphRateBpFor,
  selectTaxRuleSet,
  taxRuleSetRangesOverlap,
  type TaxRuleSet,
} from '../../domain/tax';
import type { PphCategory } from '../../domain/policy';
import { ApiError } from '../../platform/http/api-error';
import { PrismaService } from '../../platform/prisma/prisma.service';
import { AuditService } from '../audit/audit.service';
import type { AuthContext } from '../identity/auth.types';
import type { CreateTaxRuleSetDto, UpdateTaxRuleSetDto } from './dto/tax-rule-sets.dto';

export interface TaxRuleSetView {
  id: string;
  code: string;
  name: string;
  effectiveFrom: string;
  effectiveTo: string | null;
  ppnRateBp: number;
  ppnDppFactorNum: number;
  ppnDppFactorDen: number;
  pphRatesBp: Record<PphCategory, number>;
  notes: string | null;
  sourceUrl: string | null;
  createdAt: Date;
  updatedAt: Date;
}

export interface CertificateTaxSnapshot {
  taxRuleSetId: string;
  ppnRateBp: number;
  ppnDppFactorNum: number;
  ppnDppFactorDen: number;
  pphCategory: PphCategory;
  pphRateBp: number;
}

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

function todayGmt7(): string {
  return new Date(Date.now() + 7 * 60 * 60 * 1000).toISOString().slice(0, 10);
}

@Injectable()
export class TaxRuleSetsService implements OnModuleInit {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  async onModuleInit(): Promise<void> {
    await this.ensureBuiltinSeed();
  }

  async list(): Promise<TaxRuleSetView[]> {
    await this.ensureBuiltinSeed();
    const rows = await this.prisma.taxRuleSet.findMany({
      orderBy: [{ effectiveFrom: 'desc' }, { code: 'asc' }],
    });
    return rows.map((row) => this.toView(row));
  }

  async resolveEffective(dateRaw?: string): Promise<TaxRuleSetView> {
    await this.ensureBuiltinSeed();
    const dateOnly = dateRaw ?? todayGmt7();
    const date = parseDateOnly(dateOnly, 'date');
    const ruleSet = await this.resolveEffectiveRuleSet(date);
    const row = await this.prisma.taxRuleSet.findUniqueOrThrow({ where: { id: ruleSet.id } });
    return this.toView(row);
  }

  /** Resolves the single rule set effective on the tax point date (used by billing preview/certify). */
  async resolveEffectiveRuleSet(taxPointDate: Date): Promise<TaxRuleSet> {
    await this.ensureBuiltinSeed();
    const rows = await this.prisma.taxRuleSet.findMany({ orderBy: { effectiveFrom: 'asc' } });
    const ruleSets = rows.map((row) => this.toDomain(row));
    return selectTaxRuleSet(ruleSets, taxPointDate);
  }

  snapshotForCertificate(ruleSet: TaxRuleSet, pphCategory: PphCategory): CertificateTaxSnapshot {
    return {
      taxRuleSetId: ruleSet.id,
      ppnRateBp: ruleSet.ppnRateBp,
      ppnDppFactorNum: ruleSet.ppnDppFactorNum,
      ppnDppFactorDen: ruleSet.ppnDppFactorDen,
      pphCategory,
      pphRateBp: pphRateBpFor(ruleSet, pphCategory),
    };
  }

  async create(auth: AuthContext, dto: CreateTaxRuleSetDto): Promise<TaxRuleSetView> {
    await this.ensureBuiltinSeed();
    const effectiveFrom = parseDateOnly(dto.effectiveFrom, 'effectiveFrom');
    const effectiveTo =
      dto.effectiveTo === undefined || dto.effectiveTo === null
        ? null
        : parseDateOnly(dto.effectiveTo, 'effectiveTo');
    this.assertValidRange(effectiveFrom, effectiveTo);
    const pphRates = parsePphRates(dto.pphRatesBp);
    if (!pphRates) {
      throw ApiError.validation('Tarif PPh tidak valid', [
        { field: 'pphRatesBp', reason: 'invalid_pph_rates' },
      ]);
    }
    const existing = await this.prisma.taxRuleSet.findMany();
    await this.assertNoOverlap(existing, { effectiveFrom, effectiveTo }, null);

    try {
      const created = await this.prisma.taxRuleSet.create({
        data: {
          code: dto.code,
          name: dto.name.trim(),
          effectiveFrom,
          effectiveTo,
          ppnRateBp: dto.ppnRateBp,
          ppnDppFactorNum: dto.ppnDppFactorNum,
          ppnDppFactorDen: dto.ppnDppFactorDen,
          pphRatesBp: pphRates as unknown as Prisma.InputJsonObject,
          notes: dto.notes?.trim() ? dto.notes.trim() : null,
          sourceUrl: dto.sourceUrl?.trim() ? dto.sourceUrl.trim() : null,
          createdByUserId: auth.userId,
        },
      });
      await this.audit.record({
        auth,
        entityType: 'TaxRuleSet',
        entityId: created.id,
        action: 'tax_rule_set.created',
        summary: `Tax rule set ${created.code} dibuat`,
        metadata: {
          code: created.code,
          effectiveFrom: toDateOnly(effectiveFrom),
          effectiveTo: effectiveTo ? toDateOnly(effectiveTo) : null,
        },
      });
      return this.toView(created);
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
        throw ApiError.conflict('TAX_RULE_SET_CODE_CONFLICT', 'Kode tax rule set sudah dipakai');
      }
      throw error;
    }
  }

  async update(
    auth: AuthContext,
    ruleSetId: string,
    dto: UpdateTaxRuleSetDto,
  ): Promise<TaxRuleSetView> {
    await this.ensureBuiltinSeed();
    const existing = await this.prisma.taxRuleSet.findUnique({ where: { id: ruleSetId } });
    if (!existing) {
      throw ApiError.notFound('Tax rule set tidak ditemukan');
    }
    const referenced = await this.prisma.paymentCertificate.count({
      where: { taxRuleSetId: existing.id },
    });
    if (referenced > 0) {
      throw ApiError.conflict(
        'TAX_RULE_SET_IN_USE',
        'Tax rule set sudah dirujuk sertifikat sehingga tidak dapat diubah; buat rule set baru untuk periode berikutnya',
        [
          {
            field: 'taxRuleSetId',
            reason: 'referenced_by_certificates',
            certificateCount: referenced,
          },
        ],
      );
    }

    const effectiveFrom =
      dto.effectiveFrom !== undefined
        ? parseDateOnly(dto.effectiveFrom, 'effectiveFrom')
        : existing.effectiveFrom;
    let effectiveTo: Date | null = existing.effectiveTo;
    if (dto.effectiveTo !== undefined) {
      effectiveTo = dto.effectiveTo === null ? null : parseDateOnly(dto.effectiveTo, 'effectiveTo');
    }
    this.assertValidRange(effectiveFrom, effectiveTo);
    const others = await this.prisma.taxRuleSet.findMany({ where: { id: { not: existing.id } } });
    await this.assertNoOverlap(others, { effectiveFrom, effectiveTo }, existing.id);

    let pphRates: Record<PphCategory, number> | undefined;
    if (dto.pphRatesBp !== undefined) {
      const parsed = parsePphRates(dto.pphRatesBp);
      if (!parsed) {
        throw ApiError.validation('Tarif PPh tidak valid', [
          { field: 'pphRatesBp', reason: 'invalid_pph_rates' },
        ]);
      }
      pphRates = parsed;
    }

    const updated = await this.prisma.taxRuleSet.update({
      where: { id: existing.id },
      data: {
        ...(dto.name !== undefined ? { name: dto.name.trim() } : {}),
        effectiveFrom,
        effectiveTo,
        ...(dto.ppnRateBp !== undefined ? { ppnRateBp: dto.ppnRateBp } : {}),
        ...(dto.ppnDppFactorNum !== undefined ? { ppnDppFactorNum: dto.ppnDppFactorNum } : {}),
        ...(dto.ppnDppFactorDen !== undefined ? { ppnDppFactorDen: dto.ppnDppFactorDen } : {}),
        ...(pphRates !== undefined
          ? { pphRatesBp: pphRates as unknown as Prisma.InputJsonObject }
          : {}),
        ...(dto.notes !== undefined ? { notes: dto.notes.trim() ? dto.notes.trim() : null } : {}),
        ...(dto.sourceUrl !== undefined
          ? { sourceUrl: dto.sourceUrl.trim() ? dto.sourceUrl.trim() : null }
          : {}),
      },
    });
    await this.audit.record({
      auth,
      entityType: 'TaxRuleSet',
      entityId: updated.id,
      action: 'tax_rule_set.updated',
      summary: `Tax rule set ${updated.code} diperbarui`,
      metadata: { code: updated.code, fields: Object.keys(dto) },
    });
    return this.toView(updated);
  }

  private assertValidRange(effectiveFrom: Date, effectiveTo: Date | null): void {
    if (effectiveTo !== null && effectiveTo.getTime() <= effectiveFrom.getTime()) {
      throw ApiError.validation('effectiveTo harus setelah effectiveFrom', [
        { field: 'effectiveTo', reason: 'must_be_after_effective_from' },
      ]);
    }
  }

  private async assertNoOverlap(
    rows: { id: string; code: string; effectiveFrom: Date; effectiveTo: Date | null }[],
    candidate: { effectiveFrom: Date; effectiveTo: Date | null },
    excludeId: string | null,
  ): Promise<void> {
    const conflict = rows.find(
      (row) =>
        row.id !== excludeId &&
        taxRuleSetRangesOverlap(
          { effectiveFrom: candidate.effectiveFrom, effectiveTo: candidate.effectiveTo },
          { effectiveFrom: row.effectiveFrom, effectiveTo: row.effectiveTo },
        ),
    );
    if (conflict) {
      throw ApiError.conflict(
        'TAX_RULE_SET_OVERLAP',
        'Rentang efektif tumpang tindih dengan tax rule set lain',
        [
          {
            field: 'effectiveFrom',
            reason: 'overlaps_existing_rule_set',
            conflictingRuleSetId: conflict.id,
            conflictingCode: conflict.code,
            conflictingFrom: toDateOnly(conflict.effectiveFrom),
            conflictingTo: conflict.effectiveTo ? toDateOnly(conflict.effectiveTo) : null,
          },
        ],
      );
    }
  }

  private async ensureBuiltinSeed(): Promise<void> {
    const existing = await this.prisma.taxRuleSet.findUnique({
      where: { code: TAX_RULE_SET_SEED_2026.code },
      select: { id: true },
    });
    if (existing) {
      return;
    }
    await this.prisma.taxRuleSet.create({
      data: {
        code: TAX_RULE_SET_SEED_2026.code,
        name: TAX_RULE_SET_SEED_2026.name,
        effectiveFrom: TAX_RULE_SET_SEED_2026.effectiveFrom,
        effectiveTo: TAX_RULE_SET_SEED_2026.effectiveTo,
        ppnRateBp: TAX_RULE_SET_SEED_2026.ppnRateBp,
        ppnDppFactorNum: TAX_RULE_SET_SEED_2026.ppnDppFactorNum,
        ppnDppFactorDen: TAX_RULE_SET_SEED_2026.ppnDppFactorDen,
        pphRatesBp: TAX_RULE_SET_SEED_2026.pphRatesBp as unknown as Prisma.InputJsonObject,
        notes: TAX_RULE_SET_SEED_2026.notes,
        sourceUrl: TAX_RULE_SET_SEED_2026.sourceUrl,
      },
    });
  }

  private toDomain(row: TaxRuleSetRow): TaxRuleSet {
    const pphRates = parsePphRates(row.pphRatesBp);
    if (!pphRates) {
      throw new Error(`Tarif PPh tax rule set ${row.code} tidak valid`);
    }
    return {
      id: row.id,
      code: row.code,
      name: row.name,
      effectiveFrom: row.effectiveFrom,
      effectiveTo: row.effectiveTo,
      ppnRateBp: row.ppnRateBp,
      ppnDppFactorNum: row.ppnDppFactorNum,
      ppnDppFactorDen: row.ppnDppFactorDen,
      pphRatesBp: pphRates,
      notes: row.notes,
      sourceUrl: row.sourceUrl,
    };
  }

  private toView(row: TaxRuleSetRow): TaxRuleSetView {
    const domain = this.toDomain(row);
    return {
      id: row.id,
      code: row.code,
      name: row.name,
      effectiveFrom: toDateOnly(row.effectiveFrom),
      effectiveTo: row.effectiveTo ? toDateOnly(row.effectiveTo) : null,
      ppnRateBp: row.ppnRateBp,
      ppnDppFactorNum: row.ppnDppFactorNum,
      ppnDppFactorDen: row.ppnDppFactorDen,
      pphRatesBp: domain.pphRatesBp,
      notes: row.notes,
      sourceUrl: row.sourceUrl,
      createdAt: row.createdAt,
      updatedAt: row.updatedAt,
    };
  }
}
