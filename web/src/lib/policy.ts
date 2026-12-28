import { formatBasisPoints, formatRupiah } from './format';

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
  minExclusive: boolean;
  maxContractSum: number | null;
  minPercentBp: number | null;
  maxPercentBp: number | null;
}

export interface GovernmentLimits {
  advanceBands: GovernmentAdvanceBand[];
  variationCapMaxPercentBp: number;
  variationCapEnforcement: 'BLOCK';
  retentionMaxPercentBp: number;
  retentionRelease: { phoReleaseBp: 0; fhoReleaseBp: 10000 };
}

export interface PolicyPreset {
  id: string;
  code: string;
  name: string;
  isBuiltin: boolean;
  organizationId: string | null;
  basePresetCode: BuiltinPresetCode;
  policy: ContractPolicy;
  governmentLimits: GovernmentLimits | null;
  createdAt: string;
  updatedAt: string;
}

export interface PolicyIssueDetail {
  field?: string;
  reason?: string;
  minPercentBp?: number;
  maxPercentBp?: number;
  [key: string]: unknown;
}

export interface PolicyEvaluation {
  valid: boolean;
  policy: ContractPolicy | null;
  code: string | null;
  message: string | null;
  details: unknown[];
}

export const PRESET_LABELS: Record<BuiltinPresetCode, string> = {
  PRIVATE_DEFAULT: 'Swasta',
  GOVERNMENT_PERPRE46_2025: 'Pemerintah (Perpres 46/2025)',
};

export const PROVIDER_CATEGORY_LABELS: Record<ProviderCategory, string> = {
  UMK: 'UMK (mikro/kecil & koperasi)',
  NON_UMK: 'NON-UMK',
  KONSULTAN: 'Konsultan',
  MULTIYEAR: 'Tahun jamak (multiyear)',
};

export const RECOVERY_METHOD_LABELS: Record<AdvanceRecoveryMethod, string> = {
  PROPORTIONAL: 'Proporsional terhadap nilai pekerjaan',
  FIDIC_THRESHOLD: 'Ambang FIDIC',
};

export const PPN_COLLECTOR_LABELS: Record<PpnCollector, string> = {
  CONTRACTOR: 'Dipungut kontraktor',
  OWNER_GOVERNMENT: 'Dipungut owner (pemerintah)',
};

export const PPN_BASIS_LABELS: Record<PpnBasis, string> = {
  INVOICE_DPP: 'DPP invoice (setelah potongan DP/retensi)',
  CERTIFIED_WORK_VALUE: 'Nilai pekerjaan tersertifikasi',
};

export const PPH_CATEGORY_LABELS: Record<PphCategory, string> = {
  SMALL_SBU: 'SBU kecil (SMALL_SBU)',
  OTHER_SBU: 'SBU non-kecil (OTHER_SBU)',
  NO_SBU: 'Tanpa SBU (NO_SBU)',
  INTEGRATED_SBU: 'SBU terintegrasi (INTEGRATED_SBU)',
};

export const VARIATION_ENFORCEMENT_LABELS: Record<VariationEnforcement, string> = {
  BLOCK: 'BLOCK — tolak addendum di atas cap',
  WARN: 'WARN — izinkan dengan peringatan',
  NONE: 'NONE — tidak diperiksa',
};

export const FIELD_LABELS: Record<string, string> = {
  policy: 'Kebijakan',
  'policy.schemaVersion': 'Versi schema',
  'policy.presetCode': 'Preset',
  'policy.providerCategory': 'Kategori penyedia',
  'policy.advance.percentBp': 'Uang muka (%)',
  'policy.advance.recoveryMethod': 'Metode pemulihan DP',
  'policy.advance.fidicThresholdBp': 'Ambang FIDIC (%)',
  'policy.advance.fidicRecoveryRateBp': 'Laju pemulihan FIDIC (%)',
  'policy.retention': 'Retensi',
  'policy.retention.percentBp': 'Retensi (%)',
  'policy.retention.capPercentBp': 'Cap retensi (%)',
  'policy.retention.phoReleaseBp': 'Rilis PHO (%)',
  'policy.retention.fhoReleaseBp': 'Rilis FHO (%)',
  'policy.tax.ppnCollector': 'Pemungut PPN',
  'policy.tax.ppnBasis': 'Basis PPN',
  'policy.tax.pphCategory': 'Kategori PPh',
  'policy.tax.pphWithheldByOwner': 'PPh dipotong owner',
  'policy.paymentTermsDays': 'Termin pembayaran (hari)',
  'policy.penalty.perMillePerDay': 'Denda (‰/hari)',
  'policy.penalty.capPercentBp': 'Cap denda (%)',
  'policy.variationCap.capPercentBp': 'Cap variasi (%)',
  'policy.variationCap.enforcement': 'Penegakan cap variasi',
  'policy.rounding': 'Pembulatan',
};

interface ReasonTemplate {
  message: string;
  withMin?: boolean;
  withMax?: boolean;
}

const REASON_MESSAGES: Record<string, ReasonTemplate> = {
  must_be_object: { message: 'harus berupa objek' },
  invalid_type: { message: 'tipe nilai tidak valid' },
  invalid_enum: { message: 'pilihan tidak dikenal' },
  unknown_field: { message: 'field tidak dikenal' },
  out_of_range: { message: 'di luar rentang yang diizinkan' },
  phoReleaseBp_plus_fhoReleaseBp_must_equal_10000: {
    message: 'rilis PHO + rilis FHO harus sama dengan 100%',
  },
  release_must_be_zero_when_no_retention: {
    message: 'jika retensi 0%, rilis PHO dan FHO harus 0%',
  },
  provider_category_required: {
    message: 'kategori penyedia wajib dipilih untuk preset Pemerintah',
  },
  contract_sum_outside_preset_table: {
    message: 'nilai kontrak di luar tabel batas DP preset Pemerintah',
  },
  baseline_contract_sum_required_for_band_check: {
    message: 'nilai kontrak dibutuhkan untuk memeriksa batas DP',
  },
  advance_below_minimum_for_band: {
    message: 'di bawah batas minimal DP untuk kategori dan nilai kontrak ini',
    withMin: true,
  },
  advance_above_maximum_for_band: {
    message: 'di atas batas maksimal DP untuk kategori dan nilai kontrak ini',
    withMax: true,
  },
  government_max_1000_bp: { message: 'preset Pemerintah membatasi cap variasi maksimal 10%' },
  government_must_be_BLOCK: { message: 'preset Pemerintah mewajibkan penegakan BLOCK' },
  government_max_500_bp: { message: 'preset Pemerintah membatasi retensi maksimal 5%' },
  government_retention_released_at_FHO: {
    message: 'retensi Pemerintah dirilis 100% pada FHO (rilis PHO 0%)',
  },
  variation_cap_exceeded: {
    message: 'variasi kumulatif melebihi cap kebijakan kontrak (BLOCK)',
  },
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

export function formatPolicyDetail(detail: unknown): string {
  if (typeof detail === 'string') {
    return detail;
  }
  if (!isRecord(detail)) {
    return 'Kebijakan tidak valid';
  }
  const field = typeof detail.field === 'string' ? detail.field : undefined;
  const reason = typeof detail.reason === 'string' ? detail.reason : undefined;
  const label =
    (field ? (FIELD_LABELS[field] ?? FIELD_LABELS[`policy.${field}`]) : undefined) ??
    field ??
    'Kebijakan';
  if (!reason) {
    return label;
  }
  const template = REASON_MESSAGES[reason];
  if (!template) {
    return `${label}: ${reason}`;
  }
  let suffix = '';
  if (template.withMin && typeof detail.minPercentBp === 'number') {
    suffix = ` (minimal ${formatBasisPoints(detail.minPercentBp)})`;
  }
  if (template.withMax && typeof detail.maxPercentBp === 'number') {
    suffix = ` (maksimal ${formatBasisPoints(detail.maxPercentBp)})`;
  }
  return `${label}: ${template.message}${suffix}`;
}

export function bpToPercentInput(bp: number): string {
  const fixed = (bp / 100).toFixed(2);
  return fixed.replace(/\.?0+$/, '');
}

export function percentInputToBp(value: string): number | null {
  const trimmed = value.trim().replace(',', '.');
  if (trimmed.length === 0) {
    return null;
  }
  const match = /^(\d+)(?:\.(\d{1,2}))?$/.exec(trimmed);
  if (!match) {
    return null;
  }
  const whole = Number(match[1] ?? '0');
  const fraction = Number((match[2] ?? '').padEnd(2, '0'));
  if (!Number.isSafeInteger(whole) || whole > 100) {
    return null;
  }
  return whole * 100 + fraction;
}

export function integerInputToNumber(value: string): number | null {
  const trimmed = value.trim();
  if (!/^\d+$/.test(trimmed)) {
    return null;
  }
  const parsed = Number(trimmed);
  return Number.isSafeInteger(parsed) ? parsed : null;
}

export interface PolicyFormState {
  presetCode: BuiltinPresetCode;
  providerCategory: ProviderCategory | '';
  advancePercent: string;
  recoveryMethod: AdvanceRecoveryMethod;
  fidicThresholdPercent: string;
  fidicRecoveryRatePercent: string;
  retentionPercent: string;
  retentionCapPercent: string;
  phoReleasePercent: string;
  fhoReleasePercent: string;
  ppnCollector: PpnCollector;
  ppnBasis: PpnBasis;
  pphCategory: PphCategory;
  pphWithheldByOwner: boolean;
  paymentTermsDays: string;
  penaltyPerMille: string;
  penaltyCapPercent: string;
  variationCapPercent: string;
  variationEnforcement: VariationEnforcement;
}

export function policyToFormState(policy: ContractPolicy): PolicyFormState {
  return {
    presetCode: policy.presetCode,
    providerCategory: policy.providerCategory ?? '',
    advancePercent: bpToPercentInput(policy.advance.percentBp),
    recoveryMethod: policy.advance.recoveryMethod,
    fidicThresholdPercent: bpToPercentInput(policy.advance.fidicThresholdBp),
    fidicRecoveryRatePercent: bpToPercentInput(policy.advance.fidicRecoveryRateBp),
    retentionPercent: bpToPercentInput(policy.retention.percentBp),
    retentionCapPercent: bpToPercentInput(policy.retention.capPercentBp),
    phoReleasePercent: bpToPercentInput(policy.retention.phoReleaseBp),
    fhoReleasePercent: bpToPercentInput(policy.retention.fhoReleaseBp),
    ppnCollector: policy.tax.ppnCollector,
    ppnBasis: policy.tax.ppnBasis,
    pphCategory: policy.tax.pphCategory,
    pphWithheldByOwner: policy.tax.pphWithheldByOwner,
    paymentTermsDays: String(policy.paymentTermsDays),
    penaltyPerMille: String(policy.penalty.perMillePerDay),
    penaltyCapPercent:
      policy.penalty.capPercentBp === null ? '' : bpToPercentInput(policy.penalty.capPercentBp),
    variationCapPercent:
      policy.variationCap.capPercentBp === null
        ? ''
        : bpToPercentInput(policy.variationCap.capPercentBp),
    variationEnforcement: policy.variationCap.enforcement,
  };
}

export type PolicyFormResult =
  { ok: true; policy: ContractPolicy } | { ok: false; errors: string[] };

export function formStateToPolicy(form: PolicyFormState): PolicyFormResult {
  const errors: string[] = [];

  const readBp = (value: string, label: string, allowEmpty: boolean): number | null => {
    if (value.trim().length === 0) {
      if (!allowEmpty) {
        errors.push(`${label} wajib diisi`);
      }
      return null;
    }
    const parsed = percentInputToBp(value);
    if (parsed === null) {
      errors.push(`${label} harus angka persen 0–100 dengan maksimal 2 desimal`);
    }
    return parsed;
  };
  const readNullableBp = (value: string, label: string): number | null => {
    if (value.trim().length === 0) {
      return null;
    }
    const parsed = percentInputToBp(value);
    if (parsed === null) {
      errors.push(`${label} harus angka persen 0–100 dengan maksimal 2 desimal`);
    }
    return parsed;
  };
  const readInteger = (value: string, label: string): number | null => {
    const parsed = integerInputToNumber(value);
    if (parsed === null) {
      errors.push(`${label} harus bilangan bulat tidak negatif`);
    }
    return parsed;
  };

  const advancePercentBp = readBp(form.advancePercent, 'Uang muka', false);
  const fidicThresholdBp = readBp(form.fidicThresholdPercent, 'Ambang FIDIC', false);
  const fidicRecoveryRateBp = readBp(form.fidicRecoveryRatePercent, 'Laju pemulihan FIDIC', false);
  const retentionPercentBp = readBp(form.retentionPercent, 'Retensi', false);
  const retentionCapBp = readBp(form.retentionCapPercent, 'Cap retensi', false);
  const phoReleaseBp = readBp(form.phoReleasePercent, 'Rilis PHO', false);
  const fhoReleaseBp = readBp(form.fhoReleasePercent, 'Rilis FHO', false);
  const paymentTermsDays = readInteger(form.paymentTermsDays, 'Termin pembayaran');
  const penaltyPerMille = readInteger(form.penaltyPerMille, 'Denda per hari');
  const penaltyCapBp = readNullableBp(form.penaltyCapPercent, 'Cap denda');
  const variationCapBp = readNullableBp(form.variationCapPercent, 'Cap variasi');

  if (
    errors.length > 0 ||
    advancePercentBp === null ||
    fidicThresholdBp === null ||
    fidicRecoveryRateBp === null ||
    retentionPercentBp === null ||
    retentionCapBp === null ||
    phoReleaseBp === null ||
    fhoReleaseBp === null ||
    paymentTermsDays === null ||
    penaltyPerMille === null
  ) {
    return { ok: false, errors: errors.length > 0 ? errors : ['Kebijakan tidak lengkap'] };
  }

  return {
    ok: true,
    policy: {
      schemaVersion: 1,
      presetCode: form.presetCode,
      providerCategory: form.providerCategory === '' ? null : form.providerCategory,
      advance: {
        percentBp: advancePercentBp,
        recoveryMethod: form.recoveryMethod,
        fidicThresholdBp,
        fidicRecoveryRateBp,
      },
      retention: {
        percentBp: retentionPercentBp,
        capPercentBp: retentionCapBp,
        phoReleaseBp,
        fhoReleaseBp,
      },
      tax: {
        ppnCollector: form.ppnCollector,
        ppnBasis: form.ppnBasis,
        pphCategory: form.pphCategory,
        pphWithheldByOwner: form.pphWithheldByOwner,
      },
      paymentTermsDays,
      penalty: { perMillePerDay: penaltyPerMille, capPercentBp: penaltyCapBp },
      variationCap: { capPercentBp: variationCapBp, enforcement: form.variationEnforcement },
      rounding: 'PER_LINE_HALF_UP',
    },
  };
}

export function findGovernmentBand(
  limits: GovernmentLimits,
  category: ProviderCategory,
  contractSum: number,
): GovernmentAdvanceBand | null {
  for (const band of limits.advanceBands) {
    if (band.category !== category) {
      continue;
    }
    const aboveMin = band.minExclusive
      ? contractSum > band.minContractSum
      : contractSum >= band.minContractSum;
    const belowMax = band.maxContractSum === null || contractSum <= band.maxContractSum;
    if (aboveMin && belowMax) {
      return band;
    }
  }
  return null;
}

export function formatBandRange(band: GovernmentAdvanceBand): string {
  const upper =
    band.maxContractSum === null ? 'tanpa batas atas' : formatRupiah(band.maxContractSum);
  if (band.minContractSum <= 0) {
    return band.maxContractSum === null ? 'Semua nilai' : `≤ ${upper}`;
  }
  const lower = formatRupiah(band.minContractSum);
  return `${band.minExclusive ? '> ' : ''}${lower} – ${upper}`;
}

export function formatBandLimit(band: GovernmentAdvanceBand): string {
  if (band.minPercentBp !== null && band.maxPercentBp !== null) {
    return `Minimal ${formatBasisPoints(band.minPercentBp)}, maksimal ${formatBasisPoints(band.maxPercentBp)}`;
  }
  if (band.minPercentBp !== null) {
    return `Minimal ${formatBasisPoints(band.minPercentBp)}`;
  }
  if (band.maxPercentBp !== null) {
    return `Maksimal ${formatBasisPoints(band.maxPercentBp)}`;
  }
  return 'Bebas';
}
