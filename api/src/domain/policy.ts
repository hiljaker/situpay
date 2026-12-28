import { z } from 'zod';
import { ApiError, type ErrorDetail } from '../platform/http/api-error';

export const POLICY_SCHEMA_VERSION = 1;

export const BUILTIN_PRESET_CODES = ['PRIVATE_DEFAULT', 'GOVERNMENT_PERPRE46_2025'] as const;
export type BuiltinPresetCode = (typeof BUILTIN_PRESET_CODES)[number];

export const PROVIDER_CATEGORIES = ['UMK', 'NON_UMK', 'KONSULTAN', 'MULTIYEAR'] as const;
export type ProviderCategory = (typeof PROVIDER_CATEGORIES)[number];

export const ADVANCE_RECOVERY_METHODS = ['PROPORTIONAL', 'FIDIC_THRESHOLD'] as const;
export type AdvanceRecoveryMethod = (typeof ADVANCE_RECOVERY_METHODS)[number];

export const PPN_COLLECTORS = ['CONTRACTOR', 'OWNER_GOVERNMENT'] as const;
export type PpnCollector = (typeof PPN_COLLECTORS)[number];

export const PPN_BASES = ['INVOICE_DPP', 'CERTIFIED_WORK_VALUE'] as const;
export type PpnBasis = (typeof PPN_BASES)[number];

export const PPH_CATEGORIES = ['SMALL_SBU', 'OTHER_SBU', 'NO_SBU', 'INTEGRATED_SBU'] as const;
export type PphCategory = (typeof PPH_CATEGORIES)[number];

export const VARIATION_ENFORCEMENTS = ['BLOCK', 'WARN', 'NONE'] as const;
export type VariationEnforcement = (typeof VARIATION_ENFORCEMENTS)[number];

export interface ContractPolicy {
  schemaVersion: 1;
  presetCode: BuiltinPresetCode;
  providerCategory: ProviderCategory | null;
  advance: {
    percentBp: number;
    recoveryMethod: AdvanceRecoveryMethod;
    fidicThresholdBp: number;
    fidicRecoveryRateBp: number;
  };
  retention: {
    percentBp: number;
    capPercentBp: number;
    phoReleaseBp: number;
    fhoReleaseBp: number;
  };
  tax: {
    ppnCollector: PpnCollector;
    ppnBasis: PpnBasis;
    pphCategory: PphCategory;
    pphWithheldByOwner: boolean;
  };
  paymentTermsDays: number;
  penalty: {
    perMillePerDay: number;
    capPercentBp: number | null;
  };
  variationCap: {
    capPercentBp: number | null;
    enforcement: VariationEnforcement;
  };
  rounding: 'PER_LINE_HALF_UP';
}

export interface GovernmentAdvanceBand {
  category: ProviderCategory;
  minContractSum: number;
  /** True when the lower bound is exclusive (`minContractSum < sum`). */
  minExclusive: boolean;
  /** Null means no upper bound. */
  maxContractSum: number | null;
  minPercentBp: number | null;
  maxPercentBp: number | null;
}

export interface GovernmentLimitsConfig {
  advanceBands: readonly GovernmentAdvanceBand[];
  variationCapMaxPercentBp: number;
  variationCapEnforcement: 'BLOCK';
  retentionMaxPercentBp: number;
  retentionRelease: { phoReleaseBp: 0; fhoReleaseBp: 10_000 };
}

export interface PolicyPresetConfig {
  basePresetCode: BuiltinPresetCode;
  policy: ContractPolicy;
  governmentLimits?: GovernmentLimitsConfig;
}

export interface BuiltinPresetDefinition {
  code: BuiltinPresetCode;
  name: string;
  config: PolicyPresetConfig;
}

const bpSchema = z.number().int().min(0).max(10_000);
const nullableBpSchema = bpSchema.nullable();

const advanceInputSchema = z.strictObject({
  percentBp: bpSchema.optional(),
  recoveryMethod: z.enum(ADVANCE_RECOVERY_METHODS).optional(),
  fidicThresholdBp: bpSchema.optional(),
  fidicRecoveryRateBp: bpSchema.optional(),
});

const retentionInputSchema = z.strictObject({
  percentBp: bpSchema.optional(),
  capPercentBp: bpSchema.optional(),
  phoReleaseBp: bpSchema.optional(),
  fhoReleaseBp: bpSchema.optional(),
});

const taxInputSchema = z.strictObject({
  ppnCollector: z.enum(PPN_COLLECTORS).optional(),
  ppnBasis: z.enum(PPN_BASES).optional(),
  pphCategory: z.enum(PPH_CATEGORIES).optional(),
  pphWithheldByOwner: z.boolean().optional(),
});

const penaltyInputSchema = z.strictObject({
  perMillePerDay: z.number().int().min(0).max(100).optional(),
  capPercentBp: nullableBpSchema.optional(),
});

const variationCapInputSchema = z.strictObject({
  capPercentBp: nullableBpSchema.optional(),
  enforcement: z.enum(VARIATION_ENFORCEMENTS).optional(),
});

const policyInputSchema = z.strictObject({
  schemaVersion: z.literal(POLICY_SCHEMA_VERSION).optional(),
  presetCode: z.enum(BUILTIN_PRESET_CODES).optional(),
  providerCategory: z.enum(PROVIDER_CATEGORIES).nullable().optional(),
  advance: advanceInputSchema.optional(),
  retention: retentionInputSchema.optional(),
  tax: taxInputSchema.optional(),
  paymentTermsDays: z.number().int().min(0).max(180).optional(),
  penalty: penaltyInputSchema.optional(),
  variationCap: variationCapInputSchema.optional(),
  rounding: z.literal('PER_LINE_HALF_UP').optional(),
});

type PolicyInput = z.infer<typeof policyInputSchema>;

const contractPolicySchema = z.strictObject({
  schemaVersion: z.literal(POLICY_SCHEMA_VERSION),
  presetCode: z.enum(BUILTIN_PRESET_CODES),
  providerCategory: z.enum(PROVIDER_CATEGORIES).nullable(),
  advance: z.strictObject({
    percentBp: bpSchema,
    recoveryMethod: z.enum(ADVANCE_RECOVERY_METHODS),
    fidicThresholdBp: bpSchema,
    fidicRecoveryRateBp: bpSchema,
  }),
  retention: z.strictObject({
    percentBp: bpSchema,
    capPercentBp: bpSchema,
    phoReleaseBp: bpSchema,
    fhoReleaseBp: bpSchema,
  }),
  tax: z.strictObject({
    ppnCollector: z.enum(PPN_COLLECTORS),
    ppnBasis: z.enum(PPN_BASES),
    pphCategory: z.enum(PPH_CATEGORIES),
    pphWithheldByOwner: z.boolean(),
  }),
  paymentTermsDays: z.number().int().min(0).max(180),
  penalty: z.strictObject({
    perMillePerDay: z.number().int().min(0).max(100),
    capPercentBp: nullableBpSchema,
  }),
  variationCap: z.strictObject({
    capPercentBp: nullableBpSchema,
    enforcement: z.enum(VARIATION_ENFORCEMENTS),
  }),
  rounding: z.literal('PER_LINE_HALF_UP'),
});

const governmentLimitsSchema = z.object({
  advanceBands: z.array(
    z.object({
      category: z.enum(PROVIDER_CATEGORIES),
      minContractSum: z.number(),
      minExclusive: z.boolean(),
      maxContractSum: z.number().nullable(),
      minPercentBp: z.number().nullable(),
      maxPercentBp: z.number().nullable(),
    }),
  ),
  variationCapMaxPercentBp: z.number(),
  variationCapEnforcement: z.literal('BLOCK'),
  retentionMaxPercentBp: z.number(),
  retentionRelease: z.object({ phoReleaseBp: z.literal(0), fhoReleaseBp: z.literal(10_000) }),
});

const presetConfigSchema = z.strictObject({
  basePresetCode: z.enum(BUILTIN_PRESET_CODES),
  policy: contractPolicySchema,
  governmentLimits: governmentLimitsSchema.optional(),
});

export const PRIVATE_DEFAULT_POLICY: ContractPolicy = {
  schemaVersion: POLICY_SCHEMA_VERSION,
  presetCode: 'PRIVATE_DEFAULT',
  providerCategory: null,
  advance: {
    percentBp: 2000,
    recoveryMethod: 'PROPORTIONAL',
    fidicThresholdBp: 1000,
    fidicRecoveryRateBp: 2500,
  },
  retention: {
    percentBp: 500,
    capPercentBp: 500,
    phoReleaseBp: 5000,
    fhoReleaseBp: 5000,
  },
  tax: {
    ppnCollector: 'CONTRACTOR',
    ppnBasis: 'INVOICE_DPP',
    pphCategory: 'OTHER_SBU',
    pphWithheldByOwner: true,
  },
  paymentTermsDays: 30,
  penalty: { perMillePerDay: 1, capPercentBp: 500 },
  variationCap: { capPercentBp: 1000, enforcement: 'WARN' },
  rounding: 'PER_LINE_HALF_UP',
};

export const GOVERNMENT_LIMITS: GovernmentLimitsConfig = {
  // Encoding Pasal 29 Perpres 16/2018 jo. Perpres 46/2025 (docs/02 §5.2).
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
      category: 'UMK',
      minContractSum: 2_500_000_000,
      minExclusive: true,
      maxContractSum: 15_000_000_000,
      minPercentBp: null,
      maxPercentBp: 3000,
    },
    {
      category: 'NON_UMK',
      minContractSum: 0,
      minExclusive: false,
      maxContractSum: null,
      minPercentBp: null,
      maxPercentBp: 2000,
    },
    {
      category: 'KONSULTAN',
      minContractSum: 0,
      minExclusive: false,
      maxContractSum: null,
      minPercentBp: null,
      maxPercentBp: 2000,
    },
    {
      category: 'MULTIYEAR',
      minContractSum: 0,
      minExclusive: false,
      maxContractSum: null,
      minPercentBp: null,
      maxPercentBp: 1500,
    },
  ],
  variationCapMaxPercentBp: 1000,
  variationCapEnforcement: 'BLOCK',
  retentionMaxPercentBp: 500,
  retentionRelease: { phoReleaseBp: 0, fhoReleaseBp: 10_000 },
};

export const GOVERNMENT_DEFAULT_POLICY: ContractPolicy = {
  schemaVersion: POLICY_SCHEMA_VERSION,
  presetCode: 'GOVERNMENT_PERPRE46_2025',
  providerCategory: null,
  advance: {
    percentBp: 2000,
    recoveryMethod: 'PROPORTIONAL',
    fidicThresholdBp: 1000,
    fidicRecoveryRateBp: 2500,
  },
  retention: {
    percentBp: 500,
    capPercentBp: 500,
    phoReleaseBp: 0,
    fhoReleaseBp: 10_000,
  },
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

export function isBuiltinPresetCode(value: string): value is BuiltinPresetCode {
  return (BUILTIN_PRESET_CODES as readonly string[]).includes(value);
}

export function getBuiltinBasePolicy(presetCode: BuiltinPresetCode): ContractPolicy {
  return presetCode === 'GOVERNMENT_PERPRE46_2025'
    ? GOVERNMENT_DEFAULT_POLICY
    : PRIVATE_DEFAULT_POLICY;
}

export function buildPresetConfig(
  basePresetCode: BuiltinPresetCode,
  policy: ContractPolicy,
): PolicyPresetConfig {
  if (basePresetCode === 'GOVERNMENT_PERPRE46_2025') {
    return { basePresetCode, policy, governmentLimits: GOVERNMENT_LIMITS };
  }
  return { basePresetCode, policy };
}

export const BUILTIN_PRESETS: readonly BuiltinPresetDefinition[] = [
  {
    code: 'PRIVATE_DEFAULT',
    name: 'Swasta — default',
    config: buildPresetConfig('PRIVATE_DEFAULT', PRIVATE_DEFAULT_POLICY),
  },
  {
    code: 'GOVERNMENT_PERPRE46_2025',
    name: 'Pemerintah — Perpres 46/2025',
    config: buildPresetConfig('GOVERNMENT_PERPRE46_2025', GOVERNMENT_DEFAULT_POLICY),
  },
];

export function parsePresetConfig(raw: unknown): PolicyPresetConfig | null {
  const parsed = presetConfigSchema.safeParse(raw);
  return parsed.success ? parsed.data : null;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function joinField(path: string): string {
  return path.length > 0 ? `policy.${path}` : 'policy';
}

function mapZodIssues(error: z.ZodError): ErrorDetail[] {
  const details: ErrorDetail[] = [];
  for (const issue of error.issues) {
    const path = issue.path.map(String).join('.');
    if (issue.code === 'unrecognized_keys') {
      for (const key of issue.keys) {
        details.push({
          field: joinField(path.length > 0 ? `${path}.${String(key)}` : String(key)),
          reason: 'unknown_field',
        });
      }
      continue;
    }
    let reason = 'invalid_value';
    if (issue.code === 'too_big' || issue.code === 'too_small') {
      reason = 'out_of_range';
    } else if (issue.code === 'invalid_value') {
      reason = 'invalid_enum';
    } else if (issue.code === 'invalid_type') {
      reason = 'invalid_type';
    }
    details.push({ field: joinField(path), reason });
  }
  return details;
}

function mergePolicy(
  base: ContractPolicy,
  input: PolicyInput,
  presetCode: BuiltinPresetCode,
): ContractPolicy {
  return {
    schemaVersion: POLICY_SCHEMA_VERSION,
    presetCode,
    providerCategory:
      input.providerCategory !== undefined ? input.providerCategory : base.providerCategory,
    advance: {
      percentBp: input.advance?.percentBp ?? base.advance.percentBp,
      recoveryMethod: input.advance?.recoveryMethod ?? base.advance.recoveryMethod,
      fidicThresholdBp: input.advance?.fidicThresholdBp ?? base.advance.fidicThresholdBp,
      fidicRecoveryRateBp: input.advance?.fidicRecoveryRateBp ?? base.advance.fidicRecoveryRateBp,
    },
    retention: {
      percentBp: input.retention?.percentBp ?? base.retention.percentBp,
      capPercentBp: input.retention?.capPercentBp ?? base.retention.capPercentBp,
      phoReleaseBp: input.retention?.phoReleaseBp ?? base.retention.phoReleaseBp,
      fhoReleaseBp: input.retention?.fhoReleaseBp ?? base.retention.fhoReleaseBp,
    },
    tax: {
      ppnCollector: input.tax?.ppnCollector ?? base.tax.ppnCollector,
      ppnBasis: input.tax?.ppnBasis ?? base.tax.ppnBasis,
      pphCategory: input.tax?.pphCategory ?? base.tax.pphCategory,
      pphWithheldByOwner: input.tax?.pphWithheldByOwner ?? base.tax.pphWithheldByOwner,
    },
    paymentTermsDays: input.paymentTermsDays ?? base.paymentTermsDays,
    penalty: {
      perMillePerDay: input.penalty?.perMillePerDay ?? base.penalty.perMillePerDay,
      capPercentBp:
        input.penalty?.capPercentBp !== undefined
          ? input.penalty.capPercentBp
          : base.penalty.capPercentBp,
    },
    variationCap: {
      capPercentBp:
        input.variationCap?.capPercentBp !== undefined
          ? input.variationCap.capPercentBp
          : base.variationCap.capPercentBp,
      enforcement: input.variationCap?.enforcement ?? base.variationCap.enforcement,
    },
    rounding: 'PER_LINE_HALF_UP',
  };
}

export function findGovernmentAdvanceBand(
  category: ProviderCategory,
  contractSum: bigint,
): GovernmentAdvanceBand | null {
  for (const band of GOVERNMENT_LIMITS.advanceBands) {
    if (band.category !== category) {
      continue;
    }
    const min = BigInt(band.minContractSum);
    const aboveMin = band.minExclusive ? contractSum > min : contractSum >= min;
    const belowMax = band.maxContractSum === null || contractSum <= BigInt(band.maxContractSum);
    if (aboveMin && belowMax) {
      return band;
    }
  }
  return null;
}

export interface EvaluatePolicyOptions {
  /** Authoritative preset family; overrides `policy.presetCode` when provided. */
  basePresetCode?: BuiltinPresetCode;
  baselineContractSum?: number | bigint | null;
  /**
   * Skip context-dependent checks (providerCategory & DP band) so government-based
   * preset templates can be saved before a contract sum/category is known.
   */
  allowIncompletePreset?: boolean;
}

export type PolicyErrorCode = 'POLICY_INVALID' | 'POLICY_PRESET_VIOLATION';

export type PolicyEvaluation =
  | {
      valid: true;
      policy: ContractPolicy;
      code: null;
      message: null;
      details: [];
    }
  | {
      valid: false;
      policy: null;
      code: PolicyErrorCode;
      message: string;
      details: ErrorDetail[];
    };

function invalid(message: string, details: ErrorDetail[]): PolicyEvaluation {
  return { valid: false, policy: null, code: 'POLICY_INVALID', message, details };
}

function presetViolation(details: ErrorDetail[]): PolicyEvaluation {
  return {
    valid: false,
    policy: null,
    code: 'POLICY_PRESET_VIOLATION',
    message: 'Kebijakan tidak memenuhi batas preset Pemerintah',
    details,
  };
}

export function evaluatePolicy(
  input: unknown,
  options: EvaluatePolicyOptions = {},
): PolicyEvaluation {
  if (!isRecord(input)) {
    return invalid('Kebijakan kontrak harus berupa objek', [
      { field: 'policy', reason: 'must_be_object' },
    ]);
  }

  const parsedInput = policyInputSchema.safeParse(input);
  if (!parsedInput.success) {
    return invalid('Kebijakan kontrak tidak valid', mapZodIssues(parsedInput.error));
  }

  const presetCode = options.basePresetCode ?? parsedInput.data.presetCode ?? 'PRIVATE_DEFAULT';
  const merged = mergePolicy(getBuiltinBasePolicy(presetCode), parsedInput.data, presetCode);
  const parsedFull = contractPolicySchema.safeParse(merged);
  if (!parsedFull.success) {
    return invalid('Kebijakan kontrak tidak valid', mapZodIssues(parsedFull.error));
  }
  const policy: ContractPolicy = parsedFull.data;

  const invalidDetails: ErrorDetail[] = [];
  const presetDetails: ErrorDetail[] = [];

  if (policy.retention.percentBp > 0) {
    if (policy.retention.phoReleaseBp + policy.retention.fhoReleaseBp !== 10_000) {
      invalidDetails.push({
        field: 'policy.retention',
        reason: 'phoReleaseBp_plus_fhoReleaseBp_must_equal_10000',
      });
    }
  } else if (policy.retention.phoReleaseBp !== 0 || policy.retention.fhoReleaseBp !== 0) {
    invalidDetails.push({
      field: 'policy.retention',
      reason: 'release_must_be_zero_when_no_retention',
    });
  }

  if (policy.presetCode === 'GOVERNMENT_PERPRE46_2025') {
    evaluateGovernmentPreset(policy, options, presetDetails);
  }

  if (invalidDetails.length > 0) {
    return invalid('Kebijakan kontrak tidak valid', invalidDetails);
  }
  if (presetDetails.length > 0) {
    return presetViolation(presetDetails);
  }
  return { valid: true, policy, code: null, message: null, details: [] };
}

function evaluateGovernmentPreset(
  policy: ContractPolicy,
  options: EvaluatePolicyOptions,
  details: ErrorDetail[],
): void {
  if (
    policy.variationCap.capPercentBp === null ||
    policy.variationCap.capPercentBp > GOVERNMENT_LIMITS.variationCapMaxPercentBp
  ) {
    details.push({
      field: 'policy.variationCap.capPercentBp',
      reason: 'government_max_1000_bp',
    });
  }
  if (policy.variationCap.enforcement !== GOVERNMENT_LIMITS.variationCapEnforcement) {
    details.push({
      field: 'policy.variationCap.enforcement',
      reason: 'government_must_be_BLOCK',
    });
  }
  if (policy.retention.percentBp > GOVERNMENT_LIMITS.retentionMaxPercentBp) {
    details.push({
      field: 'policy.retention.percentBp',
      reason: 'government_max_500_bp',
    });
  }
  if (
    policy.retention.percentBp > 0 &&
    (policy.retention.phoReleaseBp !== GOVERNMENT_LIMITS.retentionRelease.phoReleaseBp ||
      policy.retention.fhoReleaseBp !== GOVERNMENT_LIMITS.retentionRelease.fhoReleaseBp)
  ) {
    details.push({
      field: 'policy.retention',
      reason: 'government_retention_released_at_FHO',
    });
  }

  if (options.allowIncompletePreset) {
    return;
  }

  if (policy.providerCategory === null) {
    details.push({ field: 'policy.providerCategory', reason: 'provider_category_required' });
    return;
  }

  const sum = options.baselineContractSum;
  if (sum === undefined || sum === null || BigInt(sum) <= 0n) {
    details.push({
      field: 'policy.advance.percentBp',
      reason: 'baseline_contract_sum_required_for_band_check',
    });
    return;
  }
  const contractSum = BigInt(sum);
  const band = findGovernmentAdvanceBand(policy.providerCategory, contractSum);
  if (!band) {
    details.push({
      field: 'policy.providerCategory',
      reason: 'contract_sum_outside_preset_table',
      providerCategory: policy.providerCategory,
      contractSum: contractSum.toString(),
    });
    return;
  }
  if (band.minPercentBp !== null && policy.advance.percentBp < band.minPercentBp) {
    details.push({
      field: 'policy.advance.percentBp',
      reason: 'advance_below_minimum_for_band',
      providerCategory: policy.providerCategory,
      contractSum: contractSum.toString(),
      minPercentBp: band.minPercentBp,
    });
  }
  if (band.maxPercentBp !== null && policy.advance.percentBp > band.maxPercentBp) {
    details.push({
      field: 'policy.advance.percentBp',
      reason: 'advance_above_maximum_for_band',
      providerCategory: policy.providerCategory,
      contractSum: contractSum.toString(),
      maxPercentBp: band.maxPercentBp,
    });
  }
}

/**
 * Deep-merges a partial policy patch over an existing full policy (one level of
 * nested sections). Used by PATCH endpoints so callers can send only changed fields.
 */
export function mergePolicyPatch(
  existing: ContractPolicy,
  patch: Record<string, unknown>,
): Record<string, unknown> {
  const merged: Record<string, unknown> = { ...existing, ...patch };
  for (const section of ['advance', 'retention', 'tax', 'penalty', 'variationCap'] as const) {
    const patchSection = patch[section];
    if (isRecord(patchSection)) {
      merged[section] = { ...existing[section], ...patchSection };
    }
  }
  return merged;
}

export function normalizePolicy(
  input: unknown,
  options: EvaluatePolicyOptions = {},
): ContractPolicy {
  const result = evaluatePolicy(input, options);
  if (!result.valid) {
    throw new ApiError(409, result.code, result.message, result.details);
  }
  return result.policy;
}

export function advancePercentBp(policy: unknown): number {
  if (!isRecord(policy)) {
    return 0;
  }
  const advance = policy.advance;
  if (isRecord(advance)) {
    const percent = advance.percentBp;
    if (typeof percent === 'number' && Number.isInteger(percent)) {
      return percent;
    }
  }
  return 0;
}

export function computeAdvanceAmount(contractSum: bigint, percentBp: number): bigint {
  if (percentBp <= 0) {
    return 0n;
  }
  return (contractSum * BigInt(percentBp) + 5_000n) / 10_000n;
}
