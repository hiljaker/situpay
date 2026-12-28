import {
  BUILTIN_PRESETS,
  GOVERNMENT_DEFAULT_POLICY,
  PRIVATE_DEFAULT_POLICY,
  advancePercentBp,
  computeAdvanceAmount,
  evaluatePolicy,
  findGovernmentAdvanceBand,
  normalizePolicy,
  parsePresetConfig,
} from '../../src/domain/policy';

function governmentPolicy(overrides: Record<string, unknown> = {}) {
  return {
    presetCode: 'GOVERNMENT_PERPRE46_2025',
    providerCategory: 'NON_UMK',
    advance: { percentBp: 2000 },
    ...overrides,
  };
}

describe('contract policy domain', () => {
  it('fills PRIVATE_DEFAULT defaults from a partial policy', () => {
    const policy = normalizePolicy({ advance: { percentBp: 1500 } });
    expect(policy.schemaVersion).toBe(1);
    expect(policy.presetCode).toBe('PRIVATE_DEFAULT');
    expect(policy.providerCategory).toBeNull();
    expect(policy.advance).toEqual({
      percentBp: 1500,
      recoveryMethod: 'PROPORTIONAL',
      fidicThresholdBp: 1000,
      fidicRecoveryRateBp: 2500,
    });
    expect(policy.retention).toEqual({
      percentBp: 500,
      capPercentBp: 500,
      phoReleaseBp: 5000,
      fhoReleaseBp: 5000,
    });
    expect(policy.tax).toEqual({
      ppnCollector: 'CONTRACTOR',
      ppnBasis: 'INVOICE_DPP',
      pphCategory: 'OTHER_SBU',
      pphWithheldByOwner: true,
    });
    expect(policy.paymentTermsDays).toBe(30);
    expect(policy.penalty).toEqual({ perMillePerDay: 1, capPercentBp: 500 });
    expect(policy.variationCap).toEqual({ capPercentBp: 1000, enforcement: 'WARN' });
    expect(policy.rounding).toBe('PER_LINE_HALF_UP');
    expect(advancePercentBp(policy)).toBe(1500);
  });

  it('rejects malformed policy input as POLICY_INVALID', () => {
    expect(evaluatePolicy('nope')).toMatchObject({
      valid: false,
      code: 'POLICY_INVALID',
      details: [{ field: 'policy', reason: 'must_be_object' }],
    });
    expect(evaluatePolicy({ advance: { percentBp: 20000 } })).toMatchObject({
      valid: false,
      code: 'POLICY_INVALID',
      details: [{ field: 'policy.advance.percentBp', reason: 'out_of_range' }],
    });
    expect(evaluatePolicy({ advance: { recoveryMethod: 'LUMP' } })).toMatchObject({
      valid: false,
      code: 'POLICY_INVALID',
      details: [{ field: 'policy.advance.recoveryMethod', reason: 'invalid_enum' }],
    });
    expect(evaluatePolicy({ unknownKey: true })).toMatchObject({
      valid: false,
      code: 'POLICY_INVALID',
      details: [{ field: 'policy.unknownKey', reason: 'unknown_field' }],
    });
    expect(evaluatePolicy({ paymentTermsDays: 10.5 })).toMatchObject({
      valid: false,
      code: 'POLICY_INVALID',
      details: [{ field: 'policy.paymentTermsDays', reason: 'invalid_type' }],
    });
  });

  it('enforces retention release invariants', () => {
    expect(
      evaluatePolicy({ retention: { percentBp: 500, phoReleaseBp: 4000, fhoReleaseBp: 5000 } }),
    ).toMatchObject({
      valid: false,
      code: 'POLICY_INVALID',
      details: [
        { field: 'policy.retention', reason: 'phoReleaseBp_plus_fhoReleaseBp_must_equal_10000' },
      ],
    });
    expect(
      evaluatePolicy({ retention: { percentBp: 0, phoReleaseBp: 0, fhoReleaseBp: 10000 } }),
    ).toMatchObject({
      valid: false,
      code: 'POLICY_INVALID',
      details: [{ field: 'policy.retention', reason: 'release_must_be_zero_when_no_retention' }],
    });
    const noRetention = normalizePolicy({
      retention: { percentBp: 0, capPercentBp: 0, phoReleaseBp: 0, fhoReleaseBp: 0 },
    });
    expect(noRetention.retention.percentBp).toBe(0);
  });

  describe('government preset DP bands', () => {
    it.each([
      {
        category: 'UMK',
        sum: 50_000_000,
        ok: 5000,
        notOk: 4999,
        reason: 'advance_below_minimum_for_band',
      },
      {
        category: 'UMK',
        sum: 200_000_000,
        ok: 5000,
        notOk: 4999,
        reason: 'advance_below_minimum_for_band',
      },
      {
        category: 'UMK',
        sum: 200_000_001,
        ok: 3000,
        notOk: 2999,
        reason: 'advance_below_minimum_for_band',
      },
      {
        category: 'UMK',
        sum: 2_500_000_000,
        ok: 3000,
        notOk: 2999,
        reason: 'advance_below_minimum_for_band',
      },
      {
        category: 'UMK',
        sum: 2_500_000_001,
        ok: 3000,
        notOk: 3001,
        reason: 'advance_above_maximum_for_band',
      },
      {
        category: 'UMK',
        sum: 15_000_000_000,
        ok: 0,
        notOk: 3001,
        reason: 'advance_above_maximum_for_band',
      },
      {
        category: 'NON_UMK',
        sum: 1_000_000_000,
        ok: 2000,
        notOk: 2001,
        reason: 'advance_above_maximum_for_band',
      },
      {
        category: 'KONSULTAN',
        sum: 999_999_999,
        ok: 2000,
        notOk: 2001,
        reason: 'advance_above_maximum_for_band',
      },
      {
        category: 'MULTIYEAR',
        sum: 5_000_000_000,
        ok: 1500,
        notOk: 1501,
        reason: 'advance_above_maximum_for_band',
      },
    ])(
      '$category sum=$sum allows $ok bp and rejects $notOk bp',
      ({ category, sum, ok, notOk, reason }) => {
        const accepted = evaluatePolicy(
          governmentPolicy({ providerCategory: category, advance: { percentBp: ok } }),
          { baselineContractSum: sum },
        );
        expect(accepted.valid).toBe(true);
        expect(accepted.policy?.advance.percentBp).toBe(ok);

        const rejected = evaluatePolicy(
          governmentPolicy({ providerCategory: category, advance: { percentBp: notOk } }),
          { baselineContractSum: sum },
        );
        expect(rejected).toMatchObject({
          valid: false,
          code: 'POLICY_PRESET_VIOLATION',
          details: [expect.objectContaining({ field: 'policy.advance.percentBp', reason })],
        });
      },
    );

    it('rejects UMK contract sums outside the preset table', () => {
      for (const sum of [49_999_999, 15_000_000_001]) {
        const result = evaluatePolicy(
          governmentPolicy({ providerCategory: 'UMK', advance: { percentBp: 3000 } }),
          { baselineContractSum: sum },
        );
        expect(result).toMatchObject({
          valid: false,
          code: 'POLICY_PRESET_VIOLATION',
          details: [expect.objectContaining({ reason: 'contract_sum_outside_preset_table' })],
        });
      }
      expect(findGovernmentAdvanceBand('UMK', 49_999_999n)).toBeNull();
      expect(findGovernmentAdvanceBand('UMK', 15_000_000_001n)).toBeNull();
    });

    it('requires provider category and contract sum context', () => {
      expect(
        evaluatePolicy(governmentPolicy({ providerCategory: null, advance: { percentBp: 2000 } }), {
          baselineContractSum: 1_000_000_000,
        }),
      ).toMatchObject({
        valid: false,
        code: 'POLICY_PRESET_VIOLATION',
        details: [{ field: 'policy.providerCategory', reason: 'provider_category_required' }],
      });
      expect(evaluatePolicy(governmentPolicy({ advance: { percentBp: 2000 } }))).toMatchObject({
        valid: false,
        code: 'POLICY_PRESET_VIOLATION',
        details: [
          expect.objectContaining({
            field: 'policy.advance.percentBp',
            reason: 'baseline_contract_sum_required_for_band_check',
          }),
        ],
      });
    });

    it('enforces government variation cap and retention rules', () => {
      expect(
        evaluatePolicy(
          governmentPolicy({ variationCap: { capPercentBp: 1500, enforcement: 'BLOCK' } }),
          { baselineContractSum: 1_000_000_000 },
        ),
      ).toMatchObject({
        valid: false,
        code: 'POLICY_PRESET_VIOLATION',
        details: [{ field: 'policy.variationCap.capPercentBp', reason: 'government_max_1000_bp' }],
      });
      expect(
        evaluatePolicy(
          governmentPolicy({ variationCap: { capPercentBp: 1000, enforcement: 'WARN' } }),
          { baselineContractSum: 1_000_000_000 },
        ),
      ).toMatchObject({
        valid: false,
        code: 'POLICY_PRESET_VIOLATION',
        details: [{ field: 'policy.variationCap.enforcement', reason: 'government_must_be_BLOCK' }],
      });
      expect(
        evaluatePolicy(
          governmentPolicy({
            retention: { percentBp: 500, phoReleaseBp: 5000, fhoReleaseBp: 5000 },
          }),
          { baselineContractSum: 1_000_000_000 },
        ),
      ).toMatchObject({
        valid: false,
        code: 'POLICY_PRESET_VIOLATION',
        details: [{ field: 'policy.retention', reason: 'government_retention_released_at_FHO' }],
      });
      expect(
        evaluatePolicy(
          governmentPolicy({ retention: { percentBp: 600, phoReleaseBp: 0, fhoReleaseBp: 10000 } }),
          { baselineContractSum: 1_000_000_000 },
        ),
      ).toMatchObject({
        valid: false,
        code: 'POLICY_PRESET_VIOLATION',
        details: [{ field: 'policy.retention.percentBp', reason: 'government_max_500_bp' }],
      });
    });

    it('accepts government preset templates without contract context', () => {
      const policy = normalizePolicy(
        { presetCode: 'GOVERNMENT_PERPRE46_2025' },
        { allowIncompletePreset: true },
      );
      expect(policy.providerCategory).toBeNull();
      expect(policy.retention).toEqual({
        percentBp: 500,
        capPercentBp: 500,
        phoReleaseBp: 0,
        fhoReleaseBp: 10000,
      });
      expect(policy.variationCap).toEqual({ capPercentBp: 1000, enforcement: 'BLOCK' });
      expect(policy.tax.ppnCollector).toBe('OWNER_GOVERNMENT');
    });
  });

  it('keeps builtin preset configs parseable and immutable snapshots separate', () => {
    expect(BUILTIN_PRESETS.map((preset) => preset.code)).toEqual([
      'PRIVATE_DEFAULT',
      'GOVERNMENT_PERPRE46_2025',
    ]);
    for (const preset of BUILTIN_PRESETS) {
      expect(parsePresetConfig(preset.config)).toEqual(preset.config);
    }
    // Normalizing returns a fresh object; mutating it must not change the builtin constant.
    const policy = normalizePolicy({});
    policy.advance.percentBp = 9999;
    expect(PRIVATE_DEFAULT_POLICY.advance.percentBp).toBe(2000);
    expect(GOVERNMENT_DEFAULT_POLICY.presetCode).toBe('GOVERNMENT_PERPRE46_2025');
  });

  it('computes advance amounts with half-up rounding', () => {
    expect(computeAdvanceAmount(1_000_000_000n, 2000)).toBe(200_000_000n);
    expect(computeAdvanceAmount(1n, 5000)).toBe(1n);
    expect(computeAdvanceAmount(3n, 1667)).toBe(1n);
    expect(computeAdvanceAmount(1_000_000_001n, 2000)).toBe(200_000_000n);
    expect(computeAdvanceAmount(1_000_000_000n, 0)).toBe(0n);
  });
});
