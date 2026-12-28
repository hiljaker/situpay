const DECIMAL_PATTERN = /^(\d+)(?:\.(\d+))?$/;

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
  return roundDivHalfUp(amount * 10_000n, total);
}
