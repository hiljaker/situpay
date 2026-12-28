import { ApiError } from '../platform/http/api-error';
import { roundDivHalfUp } from './money';
import type { PphCategory } from './policy';

export interface TaxRuleSet {
  id: string;
  code: string;
  name: string;
  effectiveFrom: Date;
  /** Exclusive upper bound; null means open-ended. */
  effectiveTo: Date | null;
  ppnRateBp: number;
  ppnDppFactorNum: number;
  ppnDppFactorDen: number;
  pphRatesBp: Record<PphCategory, number>;
  notes: string | null;
  sourceUrl: string | null;
}

export type TaxRuleSetRates = Pick<TaxRuleSet, 'ppnRateBp' | 'ppnDppFactorNum' | 'ppnDppFactorDen'>;

/** Seed data contoh 2026 (wajib diverifikasi ke naskah resmi sebelum produksi, docs/04 §7). */
export const TAX_RULE_SET_SEED_2026: Omit<TaxRuleSet, 'id'> = {
  code: 'ID_2026',
  name: 'Indonesia 2026 — PPN 12% DPP 11/12, PPh PP 9/2022',
  effectiveFrom: new Date('2026-01-01T00:00:00.000Z'),
  effectiveTo: null,
  ppnRateBp: 1200,
  ppnDppFactorNum: 11,
  ppnDppFactorDen: 12,
  pphRatesBp: {
    SMALL_SBU: 175,
    OTHER_SBU: 265,
    NO_SBU: 400,
    INTEGRATED_SBU: 265,
  },
  notes: 'Seed awal 2026; tarif adalah data, bukan hardcode di kebijakan kontrak.',
  sourceUrl: null,
};

export function isTaxRuleSetEffectiveOn(ruleSet: TaxRuleSet, taxPointDate: Date): boolean {
  const time = taxPointDate.getTime();
  return (
    time >= ruleSet.effectiveFrom.getTime() &&
    (ruleSet.effectiveTo === null || time < ruleSet.effectiveTo.getTime())
  );
}

/** Picks the single rule set effective on the tax point date; throws domain errors otherwise. */
export function selectTaxRuleSet(ruleSets: readonly TaxRuleSet[], taxPointDate: Date): TaxRuleSet {
  if (Number.isNaN(taxPointDate.getTime())) {
    throw new Error('Tanggal pajak tidak valid');
  }
  const matches = ruleSets.filter((ruleSet) => isTaxRuleSetEffectiveOn(ruleSet, taxPointDate));
  if (matches.length === 0) {
    throw ApiError.conflict(
      'TAX_RULE_SET_NOT_FOUND',
      'Tax rule set tidak ditemukan untuk tanggal pajak',
      [
        {
          field: 'taxPointDate',
          reason: 'no_effective_rule_set',
          taxPointDate: taxPointDate.toISOString(),
        },
      ],
    );
  }
  if (matches.length > 1) {
    throw ApiError.conflict(
      'TAX_RULE_SET_OVERLAP',
      'Lebih dari satu tax rule set berlaku pada tanggal pajak',
      [
        {
          field: 'taxPointDate',
          reason: 'overlapping_rule_sets',
          taxPointDate: taxPointDate.toISOString(),
          codes: matches.map((ruleSet) => ruleSet.code),
        },
      ],
    );
  }
  const selected = matches[0];
  if (!selected) {
    throw ApiError.conflict('TAX_RULE_SET_NOT_FOUND', 'Tax rule set tidak ditemukan');
  }
  return selected;
}

export function pphRateBpFor(
  ruleSet: Pick<TaxRuleSet, 'pphRatesBp'>,
  category: PphCategory,
): number {
  const rate = ruleSet.pphRatesBp[category];
  if (!Number.isInteger(rate) || rate < 0 || rate > 10_000) {
    throw new Error(`Tarif PPh untuk kategori ${category} tidak valid`);
  }
  return rate;
}

/**
 * PPN = round_half_up(ppnBase × ppnRateBp × factorNum / (10_000 × factorDen)).
 * Contoh: 225.000.000 × 1200 bp × 11/12 = 24.750.000 (efektif 11%).
 */
export function computePpnAmount(ppnBase: bigint, rates: TaxRuleSetRates): bigint {
  if (
    !Number.isInteger(rates.ppnRateBp) ||
    rates.ppnRateBp < 0 ||
    !Number.isInteger(rates.ppnDppFactorNum) ||
    rates.ppnDppFactorNum < 0 ||
    !Number.isInteger(rates.ppnDppFactorDen) ||
    rates.ppnDppFactorDen <= 0
  ) {
    throw new Error('Tarif PPN tidak valid');
  }
  return roundDivHalfUp(
    ppnBase * BigInt(rates.ppnRateBp) * BigInt(rates.ppnDppFactorNum),
    10_000n * BigInt(rates.ppnDppFactorDen),
  );
}

/** PPh final = round_half_up(pphBase × rateBp / 10_000). */
export function computePphAmount(pphBase: bigint, rateBp: number): bigint {
  if (!Number.isInteger(rateBp) || rateBp < 0 || rateBp > 10_000) {
    throw new Error('Tarif PPh tidak valid');
  }
  return roundDivHalfUp(pphBase * BigInt(rateBp), 10_000n);
}
