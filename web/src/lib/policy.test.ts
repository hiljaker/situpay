import { describe, expect, it } from 'vitest';
import {
  bpToPercentInput,
  findGovernmentBand,
  formatBandLimit,
  formatBandRange,
  formatPolicyDetail,
  formStateToPolicy,
  percentInputToBp,
  policyToFormState,
  type ContractPolicy,
  type GovernmentLimits,
} from './policy';

const governmentPolicy: ContractPolicy = {
  schemaVersion: 1,
  presetCode: 'GOVERNMENT_PERPRE46_2025',
  providerCategory: 'UMK',
  advance: {
    percentBp: 3000,
    recoveryMethod: 'PROPORTIONAL',
    fidicThresholdBp: 1000,
    fidicRecoveryRateBp: 2500,
  },
  retention: { percentBp: 500, capPercentBp: 500, phoReleaseBp: 0, fhoReleaseBp: 10000 },
  tax: {
    ppnCollector: 'OWNER_GOVERNMENT',
    ppnBasis: 'CERTIFIED_WORK_VALUE',
    pphCategory: 'OTHER_SBU',
    pphWithheldByOwner: true,
  },
  paymentTermsDays: 14,
  penalty: { perMillePerDay: 1, capPercentBp: null },
  variationCap: { capPercentBp: 1000, enforcement: 'BLOCK' },
  rounding: 'PER_LINE_HALF_UP',
};

const limits: GovernmentLimits = {
  advanceBands: [
    {
      category: 'UMK',
      minContractSum: 50_000_000,
      minExclusive: false,
      maxContractSum: 200_000_000,
      minPercentBp: 5000,
      maxPercentBp: null,
    },
    {
      category: 'UMK',
      minContractSum: 200_000_000,
      minExclusive: true,
      maxContractSum: 2_500_000_000,
      minPercentBp: 3000,
      maxPercentBp: null,
    },
    {
      category: 'NON_UMK',
      minContractSum: 0,
      minExclusive: false,
      maxContractSum: null,
      minPercentBp: null,
      maxPercentBp: 2000,
    },
  ],
  variationCapMaxPercentBp: 1000,
  variationCapEnforcement: 'BLOCK',
  retentionMaxPercentBp: 500,
  retentionRelease: { phoReleaseBp: 0, fhoReleaseBp: 10000 },
};

describe('policy helpers', () => {
  it('converts basis points to percent input strings and back without floats', () => {
    expect(bpToPercentInput(2000)).toBe('20');
    expect(bpToPercentInput(1250)).toBe('12.5');
    expect(bpToPercentInput(1)).toBe('0.01');
    expect(bpToPercentInput(0)).toBe('0');
    expect(percentInputToBp('20')).toBe(2000);
    expect(percentInputToBp('12,5')).toBe(1250);
    expect(percentInputToBp('0.01')).toBe(1);
    expect(percentInputToBp('100')).toBe(10000);
    expect(percentInputToBp('12.345')).toBeNull();
    expect(percentInputToBp('101')).toBeNull();
    expect(percentInputToBp('-1')).toBeNull();
    expect(percentInputToBp('abc')).toBeNull();
    expect(percentInputToBp('')).toBeNull();
  });

  it('round-trips a government policy through form state', () => {
    const form = policyToFormState(governmentPolicy);
    expect(form.providerCategory).toBe('UMK');
    expect(form.advancePercent).toBe('30');
    expect(form.penaltyCapPercent).toBe('');
    const result = formStateToPolicy(form);
    expect(result).toEqual({ ok: true, policy: governmentPolicy });
  });

  it('reports parse errors before calling the API', () => {
    const form = policyToFormState(governmentPolicy);
    const result = formStateToPolicy({
      ...form,
      advancePercent: '30.555',
      paymentTermsDays: '14.5',
      penaltyCapPercent: 'abc',
    });
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.errors).toEqual([
        'Uang muka harus angka persen 0–100 dengan maksimal 2 desimal',
        'Termin pembayaran harus bilangan bulat tidak negatif',
        'Cap denda harus angka persen 0–100 dengan maksimal 2 desimal',
      ]);
    }
  });

  it('formats policy error details for the editor', () => {
    expect(
      formatPolicyDetail({
        field: 'policy.advance.percentBp',
        reason: 'advance_below_minimum_for_band',
        minPercentBp: 3000,
      }),
    ).toBe(
      'Uang muka (%): di bawah batas minimal DP untuk kategori dan nilai kontrak ini (minimal 30%)',
    );
    expect(
      formatPolicyDetail({
        field: 'policy.providerCategory',
        reason: 'provider_category_required',
      }),
    ).toContain('kategori penyedia wajib dipilih');
    expect(formatPolicyDetail({ field: 'policy.paymentTermsDays', reason: 'something_new' })).toBe(
      'Termin pembayaran (hari): something_new',
    );
    expect(formatPolicyDetail('pesan langsung')).toBe('pesan langsung');
  });

  it('finds the matching government DP band and formats it', () => {
    expect(findGovernmentBand(limits, 'UMK', 100_000_000)?.minPercentBp).toBe(5000);
    expect(findGovernmentBand(limits, 'UMK', 200_000_000)?.minPercentBp).toBe(5000);
    expect(findGovernmentBand(limits, 'UMK', 200_000_001)?.minPercentBp).toBe(3000);
    expect(findGovernmentBand(limits, 'NON_UMK', 1_000_000_000)?.maxPercentBp).toBe(2000);
    const band = findGovernmentBand(limits, 'UMK', 200_000_001);
    expect(band).not.toBeNull();
    if (band) {
      expect(formatBandRange(band)).toContain('> Rp');
      expect(formatBandLimit(band)).toBe('Minimal 30%');
    }
    const nonUmk = findGovernmentBand(limits, 'NON_UMK', 1_000_000_000);
    if (nonUmk) {
      expect(formatBandRange(nonUmk)).toBe('Semua nilai');
      expect(formatBandLimit(nonUmk)).toBe('Maksimal 20%');
    }
  });
});
