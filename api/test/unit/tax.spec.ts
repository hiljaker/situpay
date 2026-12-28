import { ApiError } from '../../src/platform/http/api-error';
import {
  TAX_RULE_SET_SEED_2026,
  computePphAmount,
  computePpnAmount,
  isTaxRuleSetEffectiveOn,
  pphRateBpFor,
  selectTaxRuleSet,
  type TaxRuleSet,
} from '../../src/domain/tax';

const seedRuleSet: TaxRuleSet = { id: 'rule-2026', ...TAX_RULE_SET_SEED_2026 };

const oldRuleSet: TaxRuleSet = {
  id: 'rule-2025',
  code: 'ID_2025',
  name: 'Indonesia 2025',
  effectiveFrom: new Date('2025-01-01T00:00:00.000Z'),
  effectiveTo: new Date('2026-01-01T00:00:00.000Z'),
  ppnRateBp: 1100,
  ppnDppFactorNum: 1,
  ppnDppFactorDen: 1,
  pphRatesBp: { SMALL_SBU: 175, OTHER_SBU: 265, NO_SBU: 400, INTEGRATED_SBU: 265 },
  notes: null,
  sourceUrl: null,
};

describe('tax rule set helpers', () => {
  it('treats effective_from as inclusive and effective_to as exclusive', () => {
    const ruleSets = [oldRuleSet, seedRuleSet];
    expect(selectTaxRuleSet(ruleSets, new Date('2025-06-15T00:00:00.000Z')).code).toBe('ID_2025');
    expect(selectTaxRuleSet(ruleSets, new Date('2026-01-01T00:00:00.000Z')).code).toBe(
      'ID_2026_V1',
    );
    expect(isTaxRuleSetEffectiveOn(oldRuleSet, new Date('2026-01-01T00:00:00.000Z'))).toBe(false);
    expect(selectTaxRuleSet(ruleSets, new Date('2030-12-31T00:00:00.000Z')).code).toBe(
      'ID_2026_V1',
    );
  });

  it('throws TAX_RULE_SET_NOT_FOUND when no rule set covers the date', () => {
    let error: unknown;
    try {
      selectTaxRuleSet([seedRuleSet], new Date('2025-12-31T00:00:00.000Z'));
    } catch (caught) {
      error = caught;
    }
    expect(error).toBeInstanceOf(ApiError);
    expect(error).toMatchObject({
      status: 409,
      code: 'TAX_RULE_SET_NOT_FOUND',
      details: [expect.objectContaining({ reason: 'no_effective_rule_set' })],
    });
  });

  it('throws TAX_RULE_SET_OVERLAP when the configured data overlaps', () => {
    const overlapping: TaxRuleSet = {
      ...seedRuleSet,
      id: 'rule-overlap',
      code: 'OVERLAP',
      effectiveFrom: new Date('2026-06-01T00:00:00.000Z'),
    };
    expect(() =>
      selectTaxRuleSet([seedRuleSet, overlapping], new Date('2026-07-01T00:00:00.000Z')),
    ).toThrow(expect.objectContaining({ code: 'TAX_RULE_SET_OVERLAP', status: 409 }));
  });

  it('selects PPh rates per category and validates unknown categories', () => {
    expect(pphRateBpFor(seedRuleSet, 'SMALL_SBU')).toBe(175);
    expect(pphRateBpFor(seedRuleSet, 'OTHER_SBU')).toBe(265);
    expect(pphRateBpFor(seedRuleSet, 'NO_SBU')).toBe(400);
    expect(pphRateBpFor(seedRuleSet, 'INTEGRATED_SBU')).toBe(265);
    expect(() =>
      pphRateBpFor(
        {
          pphRatesBp: {
            ...seedRuleSet.pphRatesBp,
            INTEGRATED_SBU: 20_000,
          },
        },
        'INTEGRATED_SBU',
      ),
    ).toThrow(/tidak valid/);
  });

  it('computes PPN 12% × 11/12 effectively 11% with integer half-up', () => {
    expect(computePpnAmount(225_000_000n, seedRuleSet)).toBe(24_750_000n);
    expect(computePpnAmount(300_000_000n, seedRuleSet)).toBe(33_000_000n);
    expect(computePpnAmount(1_000_000n, seedRuleSet)).toBe(110_000n);
    expect(computePpnAmount(-225_000_000n, seedRuleSet)).toBe(-24_750_000n);
    expect(computePpnAmount(5n, seedRuleSet)).toBe(1n);
    expect(() =>
      computePpnAmount(1_000n, { ppnRateBp: 1200, ppnDppFactorNum: 11, ppnDppFactorDen: 0 }),
    ).toThrow(/Tarif PPN/);
  });

  it('computes PPh final amounts with half-up rounding', () => {
    expect(computePphAmount(225_000_000n, 265)).toBe(5_962_500n);
    expect(computePphAmount(300_000_000n, 265)).toBe(7_950_000n);
    expect(computePphAmount(225_000_000n, 175)).toBe(3_937_500n);
    expect(computePphAmount(225_000_000n, 400)).toBe(9_000_000n);
    expect(computePphAmount(19n, 265)).toBe(1n);
    expect(() => computePphAmount(1n, -1)).toThrow(/Tarif PPh/);
  });
});
