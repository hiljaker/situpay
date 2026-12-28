import fs from 'node:fs';
import path from 'node:path';
import fc from 'fast-check';
import {
  computeProgressCertificate,
  computeRetentionRelease,
  type AdjustmentInput,
  type CertifiedLineInput,
  type LedgerStateInput,
} from '../../src/domain/billing-engine';
import { weightedValueToRupiah } from '../../src/domain/money';
import { normalizePolicy, type ContractPolicy, type PphCategory } from '../../src/domain/policy';
import { TAX_RULE_SET_SEED_2026, selectTaxRuleSet, type TaxRuleSet } from '../../src/domain/tax';

const ruleSet2026: TaxRuleSet = { id: 'rule-2026', ...TAX_RULE_SET_SEED_2026 };

function makeRuleSet(overrides: Partial<TaxRuleSet> = {}): TaxRuleSet {
  return { ...ruleSet2026, ...overrides };
}

function line(
  itemId: string,
  previousCertifiedCumValue: bigint,
  certifiedCumValue: bigint,
): CertifiedLineInput {
  return { itemId, previousCertifiedCumValue, certifiedCumValue };
}

function ledger(overrides: Partial<LedgerStateInput> = {}): LedgerStateInput {
  return {
    advanceAmount: 0n,
    advanceRecoveredTotal: 0n,
    retentionWithheldTotal: 0n,
    retentionCapBasisContractSum: 1_000_000_000n,
    ...overrides,
  };
}

function privatePolicy(overrides: Record<string, unknown> = {}): ContractPolicy {
  return normalizePolicy(overrides, { baselineContractSum: 1_000_000_000 });
}

function noDpNoRetentionPolicy(overrides: Record<string, unknown> = {}): ContractPolicy {
  return privatePolicy({
    advance: { percentBp: 0 },
    retention: { percentBp: 0, capPercentBp: 0, phoReleaseBp: 0, fhoReleaseBp: 0 },
    ...overrides,
  });
}

function governmentPolicy(overrides: Record<string, unknown> = {}): ContractPolicy {
  return normalizePolicy(
    {
      presetCode: 'GOVERNMENT_PERPRE46_2025',
      providerCategory: 'NON_UMK',
      advance: { percentBp: 2000 },
      retention: { percentBp: 500, capPercentBp: 500, phoReleaseBp: 0, fhoReleaseBp: 10000 },
      tax: {
        ppnCollector: 'OWNER_GOVERNMENT',
        ppnBasis: 'CERTIFIED_WORK_VALUE',
        pphCategory: 'OTHER_SBU',
        pphWithheldByOwner: true,
      },
      ...overrides,
    },
    { baselineContractSum: 1_000_000_000 },
  );
}

function expectApiError(fn: () => unknown, code: string): void {
  try {
    fn();
    throw new Error('expected ApiError but call succeeded');
  } catch (error) {
    expect(error).toMatchObject({ code, status: 409 });
  }
}

describe('billing engine — golden cases', () => {
  it('G-01 private contract: 3 periods match docs/04 §4.5 table exactly', () => {
    const policy = privatePolicy();
    const contractSum = 1_000_000_000n;
    let recovered = 0n;
    let withheld = 0n;
    const nets: bigint[] = [];
    const dpps: bigint[] = [];
    const periodSpecs: [bigint, bigint][] = [
      [0n, 300_000_000n],
      [300_000_000n, 700_000_000n],
      [700_000_000n, 1_000_000_000n],
    ];
    // Insert the DP established amount for ledger state; certified progress claimed per period.
    const p1 = computeProgressCertificate({
      contractSum,
      policy,
      certifiedLines: [line('A', periodSpecs[0]![0], periodSpecs[0]![1])],
      ledger: ledger({
        advanceAmount: 200_000_000n,
        advanceRecoveredTotal: recovered,
        retentionWithheldTotal: withheld,
      }),
      adjustments: [],
      taxRuleSet: ruleSet2026,
    });
    expect(p1).toMatchObject({
      currentWorkValue: 300_000_000n,
      advanceRecovery: 60_000_000n,
      retentionWithheld: 15_000_000n,
      invoiceDpp: 225_000_000n,
      ppnAmount: 24_750_000n,
      pphAmount: 5_962_500n,
      netPayable: 243_787_500n,
    });
    recovered += p1.advanceRecovery;
    withheld += p1.retentionWithheld;
    nets.push(p1.netPayable);
    dpps.push(p1.invoiceDpp);

    const p2 = computeProgressCertificate({
      contractSum,
      policy,
      certifiedLines: [line('A', periodSpecs[1]![0], periodSpecs[1]![1])],
      ledger: ledger({
        advanceAmount: 200_000_000n,
        advanceRecoveredTotal: recovered,
        retentionWithheldTotal: withheld,
      }),
      adjustments: [],
      taxRuleSet: ruleSet2026,
    });
    expect(p2).toMatchObject({
      currentWorkValue: 400_000_000n,
      advanceRecovery: 80_000_000n,
      retentionWithheld: 20_000_000n,
      invoiceDpp: 300_000_000n,
      ppnAmount: 33_000_000n,
      pphAmount: 7_950_000n,
      netPayable: 325_050_000n,
    });
    recovered += p2.advanceRecovery;
    withheld += p2.retentionWithheld;
    nets.push(p2.netPayable);
    dpps.push(p2.invoiceDpp);

    const p3 = computeProgressCertificate({
      contractSum,
      policy,
      certifiedLines: [line('A', periodSpecs[2]![0], periodSpecs[2]![1])],
      ledger: ledger({
        advanceAmount: 200_000_000n,
        advanceRecoveredTotal: recovered,
        retentionWithheldTotal: withheld,
      }),
      adjustments: [],
      taxRuleSet: ruleSet2026,
    });
    expect(p3).toMatchObject({
      currentWorkValue: 300_000_000n,
      advanceRecovery: 60_000_000n,
      retentionWithheld: 15_000_000n,
      invoiceDpp: 225_000_000n,
      ppnAmount: 24_750_000n,
      pphAmount: 5_962_500n,
      netPayable: 243_787_500n,
    });
    nets.push(p3.netPayable);
    dpps.push(p3.invoiceDpp);

    expect(nets).toEqual([243_787_500n, 325_050_000n, 243_787_500n]);
    expect(dpps.reduce((sum, value) => sum + value, 0n)).toBe(750_000_000n);
    expect(recovered + p3.advanceRecovery).toBe(200_000_000n);
    expect(withheld + p3.retentionWithheld).toBe(50_000_000n);
  });

  it('G-02 retention reaches its cumulative cap mid-project and never exceeds it', () => {
    const policy = privatePolicy({
      advance: { percentBp: 0 },
      retention: { percentBp: 1000, capPercentBp: 500, phoReleaseBp: 5000, fhoReleaseBp: 5000 },
    });
    const certs = [300_000_000n, 600_000_000n, 900_000_000n];
    let previous = 0n;
    let withheld = 0n;
    const withheldPerPeriod: bigint[] = [];
    for (const certified of certs) {
      const result = computeProgressCertificate({
        contractSum: 1_000_000_000n,
        policy,
        certifiedLines: [line('A', previous, certified)],
        ledger: ledger({ retentionWithheldTotal: withheld }),
        adjustments: [],
        taxRuleSet: ruleSet2026,
      });
      withheldPerPeriod.push(result.retentionWithheld);
      withheld += result.retentionWithheld;
      expect(result.retentionCapAmount).toBe(50_000_000n);
      expect(withheld).toBeLessThanOrEqual(result.retentionCapAmount);
      previous = certified;
    }
    expect(withheldPerPeriod).toEqual([30_000_000n, 20_000_000n, 0n]);
    expect(withheld).toBe(50_000_000n);
  });

  it('G-03 FIDIC threshold: 0 at/below threshold, 25% after, capped by remaining advance', () => {
    const policy = privatePolicy({
      advance: {
        percentBp: 2000,
        recoveryMethod: 'FIDIC_THRESHOLD',
        fidicThresholdBp: 1000,
        fidicRecoveryRateBp: 2500,
      },
      retention: { percentBp: 0, capPercentBp: 0, phoReleaseBp: 0, fhoReleaseBp: 0 },
    });
    const atThreshold = computeProgressCertificate({
      contractSum: 1_000_000_000n,
      policy,
      certifiedLines: [line('A', 0n, 100_000_000n)],
      ledger: ledger({ advanceAmount: 200_000_000n }),
      adjustments: [],
      taxRuleSet: ruleSet2026,
    });
    expect(atThreshold.advanceRecovery).toBe(0n);

    const afterThreshold = computeProgressCertificate({
      contractSum: 1_000_000_000n,
      policy,
      certifiedLines: [line('A', 100_000_000n, 150_000_000n)],
      ledger: ledger({
        advanceAmount: 200_000_000n,
        advanceRecoveredTotal: 0n,
      }),
      adjustments: [],
      taxRuleSet: ruleSet2026,
    });
    expect(afterThreshold.advanceRecovery).toBe(12_500_000n);

    const exhausted1 = computeProgressCertificate({
      contractSum: 1_000_000_000n,
      policy,
      certifiedLines: [line('A', 0n, 150_000_000n)],
      ledger: ledger({ advanceAmount: 40_000_000n }),
      adjustments: [],
      taxRuleSet: ruleSet2026,
    });
    expect(exhausted1.advanceRecovery).toBe(37_500_000n);

    const exhausted2 = computeProgressCertificate({
      contractSum: 1_000_000_000n,
      policy,
      certifiedLines: [line('A', 150_000_000n, 160_000_000n)],
      ledger: ledger({
        advanceAmount: 40_000_000n,
        advanceRecoveredTotal: 37_500_000n,
      }),
      adjustments: [],
      taxRuleSet: ruleSet2026,
    });
    expect(exhausted2.advanceRecovery).toBe(2_500_000n);

    const exhausted3 = computeProgressCertificate({
      contractSum: 1_000_000_000n,
      policy,
      certifiedLines: [line('A', 160_000_000n, 200_000_000n)],
      ledger: ledger({
        advanceAmount: 40_000_000n,
        advanceRecoveredTotal: 40_000_000n,
      }),
      adjustments: [],
      taxRuleSet: ruleSet2026,
    });
    expect(exhausted3.advanceRecovery).toBe(0n);
  });

  it('G-04 adjustments: DPP vs post-tax and negative/zero guards', () => {
    const policy = noDpNoRetentionPolicy();
    const result = computeProgressCertificate({
      contractSum: 1_000_000_000n,
      policy,
      certifiedLines: [line('A', 0n, 300_000_000n)],
      ledger: ledger(),
      adjustments: [
        {
          category: 'CORRECTION',
          description: 'Koreksi nilai pekerjaan',
          amount: 10_000_000n,
          affectsInvoiceDpp: true,
        },
        {
          category: 'PENALTY',
          description: 'Denda keterlambatan',
          amount: -5_000_000n,
          affectsInvoiceDpp: false,
        },
      ],
      taxRuleSet: ruleSet2026,
    });
    expect(result).toMatchObject({
      currentWorkValue: 300_000_000n,
      adjustmentsInDpp: 10_000_000n,
      adjustmentsPostTax: -5_000_000n,
      invoiceDpp: 310_000_000n,
      ppnBase: 310_000_000n,
      ppnAmount: 34_100_000n,
      pphAmount: 8_215_000n,
      netPayable: 330_885_000n,
    });

    expectApiError(
      () =>
        computeProgressCertificate({
          contractSum: 1_000_000_000n,
          policy,
          certifiedLines: [line('A', 0n, 100_000_000n)],
          ledger: ledger(),
          adjustments: [
            {
              category: 'CORRECTION',
              description: 'Koreksi berlebihan',
              amount: -150_000_000n,
              affectsInvoiceDpp: true,
            },
          ],
          taxRuleSet: ruleSet2026,
        }),
      'INVOICE_DPP_NEGATIVE',
    );

    expectApiError(
      () =>
        computeProgressCertificate({
          contractSum: 1_000_000_000n,
          policy,
          certifiedLines: [line('A', 0n, 100_000_000n)],
          ledger: ledger(),
          adjustments: [
            {
              category: 'PENALTY',
              description: 'Denda menghabiskan net payable',
              amount: -108_350_000n,
              affectsInvoiceDpp: false,
            },
          ],
          taxRuleSet: ruleSet2026,
        }),
      'NET_PAYABLE_ZERO',
    );

    expectApiError(
      () =>
        computeProgressCertificate({
          contractSum: 1_000_000_000n,
          policy,
          certifiedLines: [line('A', 0n, 100_000_000n)],
          ledger: ledger(),
          adjustments: [
            {
              category: 'PENALTY',
              description: 'Denda melebihi net payable',
              amount: -120_000_000n,
              affectsInvoiceDpp: false,
            },
          ],
          taxRuleSet: ruleSet2026,
        }),
      'NET_PAYABLE_NEGATIVE',
    );
  });

  it('G-05 private vs government tax profiles and PPN 12% × 11/12 rounding', () => {
    const privateResult = computeProgressCertificate({
      contractSum: 1_000_000_000n,
      policy: privatePolicy(),
      certifiedLines: [line('A', 0n, 300_000_000n)],
      ledger: ledger({ advanceAmount: 200_000_000n }),
      adjustments: [],
      taxRuleSet: ruleSet2026,
    });
    expect(privateResult).toMatchObject({
      invoiceDpp: 225_000_000n,
      ppnBase: 225_000_000n,
      ppnAmount: 24_750_000n,
      ppnChargedToOwner: 24_750_000n,
      pphAmount: 5_962_500n,
      pphDeducted: 5_962_500n,
      netPayable: 243_787_500n,
    });

    const governmentResult = computeProgressCertificate({
      contractSum: 1_000_000_000n,
      policy: governmentPolicy(),
      certifiedLines: [line('A', 0n, 300_000_000n)],
      ledger: ledger({ advanceAmount: 200_000_000n }),
      adjustments: [],
      taxRuleSet: ruleSet2026,
    });
    expect(governmentResult).toMatchObject({
      currentWorkValue: 300_000_000n,
      advanceRecovery: 60_000_000n,
      retentionWithheld: 15_000_000n,
      invoiceDpp: 225_000_000n,
      ppnBase: 300_000_000n,
      ppnAmount: 33_000_000n,
      ppnChargedToOwner: 0n,
      pphAmount: 5_962_500n,
      pphDeducted: 5_962_500n,
      netPayable: 219_037_500n,
    });

    const contractorCertifiedBasis = computeProgressCertificate({
      contractSum: 1_000_000_000n,
      policy: privatePolicy({ tax: { ppnBasis: 'CERTIFIED_WORK_VALUE' } }),
      certifiedLines: [line('A', 0n, 300_000_000n)],
      ledger: ledger({ advanceAmount: 200_000_000n }),
      adjustments: [],
      taxRuleSet: ruleSet2026,
    });
    expect(contractorCertifiedBasis).toMatchObject({
      invoiceDpp: 225_000_000n,
      ppnBase: 300_000_000n,
      ppnAmount: 33_000_000n,
      ppnChargedToOwner: 33_000_000n,
      netPayable: 252_037_500n,
    });

    const rounding = computeProgressCertificate({
      contractSum: 1_000_000_000n,
      policy: noDpNoRetentionPolicy(),
      certifiedLines: [line('A', 0n, 333_333n)],
      ledger: ledger(),
      adjustments: [],
      taxRuleSet: ruleSet2026,
    });
    expect(rounding.ppnAmount).toBe(36_667n);
    expect(rounding.pphAmount).toBe(8_833n);
  });

  it('G-06 retention release: PHO/FHO split and government FHO-only with PPN basis differences', () => {
    const privateReleasePho = computeRetentionRelease({
      milestone: 'PHO',
      policy: privatePolicy(),
      withheldTotal: 50_000_000n,
      releasedBefore: 0n,
      taxRuleSet: ruleSet2026,
    });
    expect(privateReleasePho).toMatchObject({
      heldBalance: 50_000_000n,
      targetCumulativeRelease: 25_000_000n,
      releaseAmount: 25_000_000n,
      ppnBase: 25_000_000n,
      ppnAmount: 2_750_000n,
      ppnChargedToOwner: 2_750_000n,
      pphAmount: 662_500n,
      pphDeducted: 662_500n,
      netPayable: 27_087_500n,
    });
    const privateReleaseFho = computeRetentionRelease({
      milestone: 'FHO',
      policy: privatePolicy(),
      withheldTotal: 50_000_000n,
      releasedBefore: 25_000_000n,
      taxRuleSet: ruleSet2026,
    });
    expect(privateReleaseFho).toMatchObject({
      heldBalance: 25_000_000n,
      targetCumulativeRelease: 50_000_000n,
      releaseAmount: 25_000_000n,
      netPayable: 27_087_500n,
    });

    const government = governmentPolicy();
    expectApiError(
      () =>
        computeRetentionRelease({
          milestone: 'PHO',
          policy: government,
          withheldTotal: 50_000_000n,
          releasedBefore: 0n,
          taxRuleSet: ruleSet2026,
        }),
      'NOTHING_TO_RELEASE',
    );
    const governmentFho = computeRetentionRelease({
      milestone: 'FHO',
      policy: government,
      withheldTotal: 50_000_000n,
      releasedBefore: 0n,
      taxRuleSet: ruleSet2026,
    });
    expect(governmentFho).toMatchObject({
      releaseAmount: 50_000_000n,
      ppnBase: 0n,
      ppnAmount: 0n,
      ppnChargedToOwner: 0n,
      pphAmount: 1_325_000n,
      pphDeducted: 1_325_000n,
      netPayable: 48_675_000n,
    });
    expectApiError(
      () =>
        computeRetentionRelease({
          milestone: 'FHO',
          policy: privatePolicy(),
          withheldTotal: 50_000_000n,
          releasedBefore: 50_000_000n,
          taxRuleSet: ruleSet2026,
        }),
      'NOTHING_TO_RELEASE',
    );
  });

  it('G-07 per-line half-up rounding conservation across many items', () => {
    const policy = noDpNoRetentionPolicy();
    const lines = Array.from({ length: 100 }, (_, index) => {
      const certified = weightedValueToRupiah(1_000_001n, 5000);
      expect(certified).toBe(500_001n);
      return line(`item-${index}`, 0n, certified);
    });
    const result = computeProgressCertificate({
      contractSum: 1_000_000_000n,
      policy,
      certifiedLines: lines,
      ledger: ledger(),
      adjustments: [],
      taxRuleSet: ruleSet2026,
    });
    expect(result.currentWorkValue).toBe(50_000_100n);
    expect(result.cumulativeCertifiedWorkValue).toBe(50_000_100n);
    expect(result.lines.reduce((sum, entry) => sum + entry.currentValue, 0n)).toBe(
      result.currentWorkValue,
    );
    expect(result.invoiceDpp).toBe(50_000_100n);
    expect(result.netPayable).toBe(
      result.invoiceDpp + result.ppnChargedToOwner - result.pphDeducted,
    );
  });

  it('G-08 negative WEIGHT line, high-water retention cap, and zero recovery when current work ≤ 0', () => {
    const policy = privatePolicy();
    const negativePeriod = computeProgressCertificate({
      contractSum: 800_000_000n,
      policy,
      certifiedLines: [line('NEG', 0n, -100_000_000n)],
      ledger: ledger({
        advanceAmount: 200_000_000n,
        retentionCapBasisContractSum: 1_000_000_000n,
      }),
      adjustments: [
        {
          category: 'CORRECTION',
          description: 'Koreksi agar DPP positif',
          amount: 150_000_000n,
          affectsInvoiceDpp: true,
        },
      ],
      taxRuleSet: ruleSet2026,
    });
    expect(negativePeriod).toMatchObject({
      currentWorkValue: -100_000_000n,
      advanceRecovery: 0n,
      retentionWithheld: 0n,
      retentionCapBasisContractSum: 1_000_000_000n,
      retentionCapAmount: 50_000_000n,
      invoiceDpp: 50_000_000n,
      ppnAmount: 5_500_000n,
      pphAmount: 1_325_000n,
      netPayable: 54_175_000n,
    });

    const positivePeriod = computeProgressCertificate({
      contractSum: 800_000_000n,
      policy,
      certifiedLines: [line('POS', 0n, 300_000_000n)],
      ledger: ledger({
        advanceAmount: 200_000_000n,
        retentionWithheldTotal: 45_000_000n,
        retentionCapBasisContractSum: 1_000_000_000n,
      }),
      adjustments: [],
      taxRuleSet: ruleSet2026,
    });
    expect(positivePeriod).toMatchObject({
      currentWorkValue: 300_000_000n,
      advanceRecovery: 60_000_000n,
      retentionWithheld: 5_000_000n,
      remainingRetentionCap: 5_000_000n,
      invoiceDpp: 235_000_000n,
    });
  });

  it('G-09 versioned tax rule sets: selection by date and immutable output snapshot', () => {
    const ruleSet2027 = makeRuleSet({
      id: 'rule-2027',
      code: 'ID_2027_V1',
      effectiveFrom: new Date('2027-01-01T00:00:00.000Z'),
      ppnRateBp: 1000,
      ppnDppFactorNum: 1,
      ppnDppFactorDen: 1,
      pphRatesBp: { SMALL_SBU: 150, OTHER_SBU: 200, NO_SBU: 300, INTEGRATED_SBU: 200 },
    });
    const ruleSet2026Closed = makeRuleSet({
      effectiveTo: new Date('2027-01-01T00:00:00.000Z'),
    });
    const sets = [ruleSet2026Closed, ruleSet2027];
    const selected2026 = selectTaxRuleSet(sets, new Date('2026-12-31T00:00:00.000Z'));
    const selected2027 = selectTaxRuleSet(sets, new Date('2027-01-01T00:00:00.000Z'));
    expect(selected2026.id).toBe('rule-2026');
    expect(selected2027.id).toBe('rule-2027');

    const inputBase = {
      contractSum: 1_000_000_000n,
      policy: noDpNoRetentionPolicy(),
      certifiedLines: [line('A', 0n, 300_000_000n)],
      ledger: ledger(),
      adjustments: [],
    };
    const with2026 = computeProgressCertificate({ ...inputBase, taxRuleSet: selected2026 });
    const with2027 = computeProgressCertificate({ ...inputBase, taxRuleSet: selected2027 });
    expect(with2026).toMatchObject({
      taxRuleSetId: 'rule-2026',
      ppnRateBp: 1200,
      ppnDppFactorNum: 11,
      ppnDppFactorDen: 12,
      ppnAmount: 33_000_000n,
      pphRateBp: 265,
      pphAmount: 7_950_000n,
      netPayable: 325_050_000n,
    });
    expect(with2027).toMatchObject({
      taxRuleSetId: 'rule-2027',
      ppnRateBp: 1000,
      ppnDppFactorNum: 1,
      ppnDppFactorDen: 1,
      ppnAmount: 30_000_000n,
      pphRateBp: 200,
      pphAmount: 6_000_000n,
      netPayable: 324_000_000n,
    });
    // Recomputing with the 2026 snapshot does not change after 2027 rule set exists.
    expect(computeProgressCertificate({ ...inputBase, taxRuleSet: ruleSet2026 }).ppnAmount).toBe(
      with2026.ppnAmount,
    );
  });

  it('G-10 PPh category rates 175/265/400/265 bp', () => {
    const expected: Record<PphCategory, bigint> = {
      SMALL_SBU: 5_250_000n,
      OTHER_SBU: 7_950_000n,
      NO_SBU: 12_000_000n,
      INTEGRATED_SBU: 7_950_000n,
    };
    for (const category of Object.keys(expected) as PphCategory[]) {
      const result = computeProgressCertificate({
        contractSum: 1_000_000_000n,
        policy: noDpNoRetentionPolicy({ tax: { pphCategory: category } }),
        certifiedLines: [line('A', 0n, 300_000_000n)],
        ledger: ledger(),
        adjustments: [],
        taxRuleSet: ruleSet2026,
      });
      expect(result.pphCategory).toBe(category);
      expect(result.pphAmount).toBe(expected[category]);
      expect(result.netPayable).toBe(
        result.invoiceDpp + result.ppnChargedToOwner - result.pphDeducted,
      );
    }
  });
});

describe('billing engine — property tests & purity', () => {
  const arbWorkPeriods = fc.record({
    contractSum: fc.integer({ min: 100_000_000, max: 5_000_000_000 }).map((v) => BigInt(v)),
    advanceBp: fc.integer({ min: 0, max: 3000 }),
    retentionBp: fc.integer({ min: 0, max: 1000 }),
    capBp: fc.integer({ min: 0, max: 1000 }),
    works: fc.array(
      fc.integer({ min: 1_000_000, max: 500_000_000 }).map((v) => BigInt(v)),
      {
        minLength: 1,
        maxLength: 25,
      },
    ),
  });

  it('conserves work value and respects DP/retention caps and invoice identities', () => {
    fc.assert(
      fc.property(arbWorkPeriods, (generated) => {
        const policy = privatePolicy({
          advance: { percentBp: generated.advanceBp },
          retention:
            generated.retentionBp > 0
              ? {
                  percentBp: generated.retentionBp,
                  capPercentBp: generated.capBp,
                  phoReleaseBp: 5000,
                  fhoReleaseBp: 5000,
                }
              : { percentBp: 0, capPercentBp: 0, phoReleaseBp: 0, fhoReleaseBp: 0 },
        });
        const advanceAmount = weightedValueToRupiah(generated.contractSum, generated.advanceBp);
        const capAmount = weightedValueToRupiah(generated.contractSum, generated.capBp);
        let recovered = 0n;
        let withheld = 0n;
        let previousCertified = 0n;
        let workSum = 0n;

        for (const work of generated.works) {
          const nextCertified =
            previousCertified + work > generated.contractSum
              ? generated.contractSum
              : previousCertified + work;
          if (nextCertified === previousCertified) {
            break;
          }
          const result = computeProgressCertificate({
            contractSum: generated.contractSum,
            policy,
            certifiedLines: [line('A', previousCertified, nextCertified)],
            ledger: ledger({
              advanceAmount,
              advanceRecoveredTotal: recovered,
              retentionWithheldTotal: withheld,
              retentionCapBasisContractSum: generated.contractSum,
            }),
            adjustments: [],
            taxRuleSet: ruleSet2026,
          });
          const current = result.currentWorkValue;
          expect(current).toBe(nextCertified - previousCertified);
          expect(result.advanceRecovery).toBeGreaterThanOrEqual(0n);
          expect(result.advanceRecovery).toBeLessThanOrEqual(result.remainingAdvanceBefore);
          expect(result.retentionWithheld).toBeGreaterThanOrEqual(0n);
          expect(result.retentionWithheld).toBeLessThanOrEqual(result.remainingRetentionCap);
          expect(result.invoiceDpp).toBe(
            current - result.advanceRecovery - result.retentionWithheld,
          );
          expect(result.netPayable).toBe(
            result.invoiceDpp + result.ppnChargedToOwner - result.pphDeducted,
          );
          expect(result.cumulativeCertifiedWorkValue).toBe(nextCertified);
          workSum += current;
          recovered += result.advanceRecovery;
          withheld += result.retentionWithheld;
          expect(recovered).toBeLessThanOrEqual(advanceAmount);
          expect(withheld).toBeLessThanOrEqual(capAmount);
          previousCertified = nextCertified;
        }
        expect(workSum).toBe(previousCertified);
      }),
      { numRuns: 60 },
    );
  });

  it('reaches exact advance/retention caps when the full contract is certified in exact slices', () => {
    const arb = fc.record({
      units: fc.integer({ min: 10, max: 200 }), // contractSum = units * 1_000_000
      advanceBp: fc.integer({ min: 0, max: 30 }).map((value) => value * 100),
      retentionBp: fc.integer({ min: 1, max: 10 }).map((value) => value * 100),
      capBp: fc.integer({ min: 1, max: 10 }).map((value) => value * 100),
      sliceCount: fc.integer({ min: 1, max: 10 }),
    });
    fc.assert(
      fc.property(arb, (generated) => {
        const capBp = Math.min(generated.capBp, generated.retentionBp);
        const contractSum = BigInt(generated.units) * 1_000_000n;
        const policy = privatePolicy({
          advance: { percentBp: generated.advanceBp },
          retention: {
            percentBp: generated.retentionBp,
            capPercentBp: capBp,
            phoReleaseBp: 5000,
            fhoReleaseBp: 5000,
          },
        });
        const advanceAmount = weightedValueToRupiah(contractSum, generated.advanceBp);
        const capAmount = weightedValueToRupiah(contractSum, capBp);
        const sliceCount = BigInt(Math.min(generated.sliceCount, generated.units));
        const slice = (contractSum / sliceCount / 1_000_000n) * 1_000_000n;
        let certified = 0n;
        let recovered = 0n;
        let withheld = 0n;
        for (let index = 0; index < Number(sliceCount); index += 1) {
          const next = index === Number(sliceCount) - 1 ? contractSum : certified + slice;
          const result = computeProgressCertificate({
            contractSum,
            policy,
            certifiedLines: [line('A', certified, next)],
            ledger: ledger({
              advanceAmount,
              advanceRecoveredTotal: recovered,
              retentionWithheldTotal: withheld,
              retentionCapBasisContractSum: contractSum,
            }),
            adjustments: [],
            taxRuleSet: ruleSet2026,
          });
          recovered += result.advanceRecovery;
          withheld += result.retentionWithheld;
          certified = next;
        }
        expect(certified).toBe(contractSum);
        // With slices in whole millions and basis points multiples of 100, arithmetic is exact.
        expect(recovered).toBe(advanceAmount);
        expect(withheld).toBe(capAmount);
      }),
      { numRuns: 60 },
    );
  });

  it('is deterministic, independent of input order, and keeps recovery/retention non-negative', () => {
    const arb = fc.record({
      lines: fc.array(
        fc.record({
          before: fc.integer({ min: 0, max: 500_000_000 }),
          delta: fc.integer({ min: 10_000_000, max: 100_000_000 }),
        }),
        { minLength: 2, maxLength: 8 },
      ),
      adjustments: fc.array(
        fc.record({
          amount: fc.integer({ min: 1_000, max: 3_000_000 }),
          affectsDpp: fc.boolean(),
        }),
        { maxLength: 3 },
      ),
    });
    fc.assert(
      fc.property(arb, (generated) => {
        const certifiedLines = generated.lines.map((entry, index) =>
          line(`item-${index}`, BigInt(entry.before), BigInt(entry.before + entry.delta)),
        );
        const adjustments: AdjustmentInput[] = generated.adjustments.map((entry, index) => ({
          category: entry.affectsDpp ? 'CORRECTION' : 'PENALTY',
          description: `adj-${index}`,
          amount: BigInt(entry.affectsDpp ? entry.amount : -entry.amount),
          affectsInvoiceDpp: entry.affectsDpp,
        }));
        const policy = noDpNoRetentionPolicy();
        const input = {
          contractSum: 5_000_000_000n,
          policy,
          certifiedLines,
          ledger: ledger({ retentionCapBasisContractSum: 5_000_000_000n }),
          adjustments,
          taxRuleSet: ruleSet2026,
        };
        const first = computeProgressCertificate(input);
        const second = computeProgressCertificate(input);
        const reversed = computeProgressCertificate({
          ...input,
          certifiedLines: [...certifiedLines].reverse(),
          adjustments: [...adjustments].reverse(),
        });
        const aggregates = (value: typeof first) => ({
          currentWorkValue: value.currentWorkValue,
          cumulativeCertifiedWorkValue: value.cumulativeCertifiedWorkValue,
          adjustmentsInDpp: value.adjustmentsInDpp,
          adjustmentsPostTax: value.adjustmentsPostTax,
          invoiceDpp: value.invoiceDpp,
          ppnAmount: value.ppnAmount,
          pphAmount: value.pphAmount,
          netPayable: value.netPayable,
          advanceRecovery: value.advanceRecovery,
          retentionWithheld: value.retentionWithheld,
        });
        expect(aggregates(second)).toEqual(aggregates(first));
        expect(aggregates(reversed)).toEqual(aggregates(first));
        expect(first.advanceRecovery).toBe(0n);
        expect(first.retentionWithheld).toBe(0n);
        expect(first.netPayable).toBeGreaterThan(0n);
      }),
      { numRuns: 60 },
    );
  });

  it('sets advance recovery and retention to zero when current work value is ≤ 0', () => {
    const arb = fc.record({
      negativeWork: fc.integer({ min: 1_000_000, max: 100_000_000 }),
      extra: fc.integer({ min: 1, max: 200_000_000 }),
    });
    fc.assert(
      fc.property(arb, (generated) => {
        const result = computeProgressCertificate({
          contractSum: 1_000_000_000n,
          policy: privatePolicy(),
          certifiedLines: [line('NEG', 0n, -BigInt(generated.negativeWork))],
          ledger: ledger({
            advanceAmount: 200_000_000n,
            retentionCapBasisContractSum: 1_000_000_000n,
          }),
          adjustments: [
            {
              category: 'CORRECTION',
              description: 'Koreksi DPP',
              amount: BigInt(generated.negativeWork + generated.extra),
              affectsInvoiceDpp: true,
            },
          ],
          taxRuleSet: ruleSet2026,
        });
        expect(result.currentWorkValue).toBeLessThanOrEqual(0n);
        expect(result.advanceRecovery).toBe(0n);
        expect(result.retentionWithheld).toBe(0n);
        expect(result.invoiceDpp).toBe(BigInt(generated.extra));
      }),
      { numRuns: 50 },
    );
  });

  it('retention release never exceeds held balance and fully releases after FHO', () => {
    const arb = fc.record({
      withheldTotal: fc.integer({ min: 100_000, max: 1_000_000_000 }).map((v) => BigInt(v)),
      phoBp: fc.integer({ min: 1000, max: 9000 }),
    });
    fc.assert(
      fc.property(arb, (generated) => {
        const policy = privatePolicy({
          retention: {
            percentBp: 500,
            capPercentBp: 500,
            phoReleaseBp: generated.phoBp,
            fhoReleaseBp: 10_000 - generated.phoBp,
          },
        });
        const pho = computeRetentionRelease({
          milestone: 'PHO',
          policy,
          withheldTotal: generated.withheldTotal,
          releasedBefore: 0n,
          taxRuleSet: ruleSet2026,
        });
        expect(pho.releaseAmount).toBeGreaterThan(0n);
        expect(pho.releaseAmount).toBeLessThanOrEqual(generated.withheldTotal);
        expect(pho.ppnBase).toBe(pho.releaseAmount);
        expect(pho.netPayable).toBe(pho.releaseAmount + pho.ppnChargedToOwner - pho.pphDeducted);
        const remaining = generated.withheldTotal - pho.releaseAmount;

        if (remaining > 0n) {
          const fho = computeRetentionRelease({
            milestone: 'FHO',
            policy,
            withheldTotal: generated.withheldTotal,
            releasedBefore: pho.releaseAmount,
            taxRuleSet: ruleSet2026,
          });
          expect(fho.releaseAmount).toBe(remaining);
          expect(pho.releaseAmount + fho.releaseAmount).toBe(generated.withheldTotal);
        }

        const government = governmentPolicy();
        const govRelease = computeRetentionRelease({
          milestone: 'FHO',
          policy: government,
          withheldTotal: generated.withheldTotal,
          releasedBefore: 0n,
          taxRuleSet: ruleSet2026,
        });
        expect(govRelease.ppnBase).toBe(0n);
        expect(govRelease.ppnAmount).toBe(0n);
        expect(govRelease.ppnChargedToOwner).toBe(0n);
        expect(govRelease.releaseAmount).toBe(generated.withheldTotal);
      }),
      { numRuns: 50 },
    );
  });

  it('stays pure: no NestJS/Prisma/clock/random imports in the engine module', () => {
    const source = fs.readFileSync(
      path.join(__dirname, '../../src/domain/billing-engine.ts'),
      'utf8',
    );
    expect(source).not.toMatch(/@nestjs|@prisma\/client|Date\.now|Math\.random|new Date\(/);
  });
});
