import { ApiError, type ErrorDetail } from '../../platform/http/api-error';

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isBp(value: unknown): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value >= 0 && value <= 10_000;
}

export function validatePolicyBasics(policy: unknown): Record<string, unknown> {
  if (!isRecord(policy)) {
    throw ApiError.conflict('POLICY_INVALID', 'Kebijakan kontrak harus berupa objek', [
      { field: 'policy', reason: 'must_be_object' },
    ]);
  }

  const details: ErrorDetail[] = [];

  if (policy.advance !== undefined) {
    if (!isRecord(policy.advance)) {
      details.push({ field: 'policy.advance', reason: 'must_be_object' });
    } else {
      const advance = policy.advance;
      if (advance.percentBp !== undefined && !isBp(advance.percentBp)) {
        details.push({ field: 'policy.advance.percentBp', reason: 'must_be_basis_points_0_10000' });
      }
      if (
        advance.recoveryMethod !== undefined &&
        advance.recoveryMethod !== 'PROPORTIONAL' &&
        advance.recoveryMethod !== 'FIDIC_THRESHOLD'
      ) {
        details.push({ field: 'policy.advance.recoveryMethod', reason: 'invalid_enum' });
      }
      for (const field of ['fidicThresholdBp', 'fidicRecoveryRateBp'] as const) {
        if (advance[field] !== undefined && !isBp(advance[field])) {
          details.push({
            field: `policy.advance.${field}`,
            reason: 'must_be_basis_points_0_10000',
          });
        }
      }
    }
  }

  if (policy.retention !== undefined) {
    if (!isRecord(policy.retention)) {
      details.push({ field: 'policy.retention', reason: 'must_be_object' });
    } else {
      const retention = policy.retention;
      for (const field of ['percentBp', 'capPercentBp', 'phoReleaseBp', 'fhoReleaseBp'] as const) {
        if (retention[field] !== undefined && !isBp(retention[field])) {
          details.push({
            field: `policy.retention.${field}`,
            reason: 'must_be_basis_points_0_10000',
          });
        }
      }
      if (
        typeof retention.percentBp === 'number' &&
        retention.percentBp > 0 &&
        isBp(retention.phoReleaseBp) &&
        isBp(retention.fhoReleaseBp) &&
        retention.phoReleaseBp + retention.fhoReleaseBp !== 10_000
      ) {
        details.push({
          field: 'policy.retention',
          reason: 'phoReleaseBp_plus_fhoReleaseBp_must_equal_10000',
        });
      }
    }
  }

  if (
    policy.paymentTermsDays !== undefined &&
    (typeof policy.paymentTermsDays !== 'number' ||
      !Number.isInteger(policy.paymentTermsDays) ||
      policy.paymentTermsDays < 0 ||
      policy.paymentTermsDays > 180)
  ) {
    details.push({ field: 'policy.paymentTermsDays', reason: 'must_be_integer_0_180' });
  }

  if (policy.penalty !== undefined) {
    if (!isRecord(policy.penalty)) {
      details.push({ field: 'policy.penalty', reason: 'must_be_object' });
    } else {
      const perMille = policy.penalty.perMillePerDay;
      if (
        perMille !== undefined &&
        (typeof perMille !== 'number' ||
          !Number.isInteger(perMille) ||
          perMille < 0 ||
          perMille > 100)
      ) {
        details.push({ field: 'policy.penalty.perMillePerDay', reason: 'must_be_integer_0_100' });
      }
      const cap = policy.penalty.capPercentBp;
      if (cap !== undefined && cap !== null && !isBp(cap)) {
        details.push({
          field: 'policy.penalty.capPercentBp',
          reason: 'must_be_null_or_basis_points',
        });
      }
    }
  }

  if (policy.variationCap !== undefined) {
    if (!isRecord(policy.variationCap)) {
      details.push({ field: 'policy.variationCap', reason: 'must_be_object' });
    } else {
      const cap = policy.variationCap.capPercentBp;
      if (cap !== undefined && cap !== null && !isBp(cap)) {
        details.push({
          field: 'policy.variationCap.capPercentBp',
          reason: 'must_be_null_or_basis_points',
        });
      }
      const enforcement = policy.variationCap.enforcement;
      if (
        enforcement !== undefined &&
        enforcement !== 'BLOCK' &&
        enforcement !== 'WARN' &&
        enforcement !== 'NONE'
      ) {
        details.push({ field: 'policy.variationCap.enforcement', reason: 'invalid_enum' });
      }
    }
  }

  if (policy.rounding !== undefined && policy.rounding !== 'PER_LINE_HALF_UP') {
    details.push({ field: 'policy.rounding', reason: 'must_be_PER_LINE_HALF_UP' });
  }

  if (details.length > 0) {
    throw ApiError.conflict('POLICY_INVALID', 'Kebijakan kontrak tidak valid', details);
  }
  return policy;
}

export function advancePercentBp(policy: Record<string, unknown>): number {
  const advance = policy.advance;
  if (typeof advance === 'object' && advance !== null && !Array.isArray(advance)) {
    const percent = (advance as Record<string, unknown>).percentBp;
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
