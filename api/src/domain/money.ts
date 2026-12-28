const DECIMAL_PATTERN = /^(\d+)(?:\.(\d+))?$/;

/** Integer rupiah (IDR has no minor unit). Always bigint in arithmetic paths. */
export type Rupiah = bigint;
/** Integer basis points: 1 bp = 0.01% (10_000 bp = 100%). */
export type BasisPoints = number;

export const BASIS_POINT_SCALE = 10_000n;

export function parseScaledDecimal(value: string, scale: number): bigint {
  const match = DECIMAL_PATTERN.exec(value.trim());
  if (!match) {
    throw new Error('INVALID_DECIMAL');
  }
  const whole = match[1] ?? '0';
  const fraction = match[2] ?? '';
  if (fraction.length > scale) {
    throw new Error('TOO_MANY_DECIMALS');
  }
  const padded = fraction.padEnd(scale, '0');
  return BigInt(whole) * 10n ** BigInt(scale) + BigInt(padded || '0');
}

/**
 * Half-up rounding with sign symmetry (half away from zero):
 * roundDivHalfUp(-n, d) === -roundDivHalfUp(n, d) for d > 0.
 */
export function roundDivHalfUp(numerator: bigint, denominator: bigint): bigint {
  if (denominator <= 0n) {
    throw new Error('Denominator harus positif');
  }
  if (numerator < 0n) {
    return -roundDivHalfUp(-numerator, denominator);
  }
  return (numerator * 2n + denominator) / (2n * denominator);
}

export function quantityTimesRateToRupiah(quantity: string, unitRate: string): bigint {
  const scaledQty = parseScaledDecimal(quantity, 4);
  const scaledRate = parseScaledDecimal(unitRate, 2);
  return roundDivHalfUp(scaledQty * scaledRate, 1_000_000n);
}

export function proportionBasisPoints(amount: bigint, total: bigint): bigint {
  if (total <= 0n) {
    return 0n;
  }
  return roundDivHalfUp(amount * BASIS_POINT_SCALE, total);
}

/** amount × percentBp / 10_000 with half-up rounding; amount may be negative (WEIGHT items). */
export function weightedValueToRupiah(amount: bigint, percentBp: number | bigint): bigint {
  const bp = typeof percentBp === 'bigint' ? percentBp : BigInt(percentBp);
  if (bp < 0n || bp > BASIS_POINT_SCALE) {
    throw new Error('Basis poin harus 0..10000');
  }
  return roundDivHalfUp(amount * bp, BASIS_POINT_SCALE);
}

/** value × numerator / denominator with half-up rounding (e.g. PPN rate × DPP factor). */
export function ratioToRupiah(value: bigint, numerator: bigint, denominator: bigint): bigint {
  if (numerator < 0n || denominator <= 0n) {
    throw new Error('Rasio tidak valid');
  }
  return roundDivHalfUp(value * numerator, denominator);
}
