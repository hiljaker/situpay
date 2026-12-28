export interface MeasurementLineView {
  id: string;
  sovItemId: string;
  code: string;
  description: string;
  category: string | null;
  measurementMode: 'QUANTITY' | 'WEIGHT';
  unit: string | null;
  quantity: string | null;
  unitRate: string | null;
  itemAmount: number;
  sortOrder: number;
  cumQty: string | null;
  cumPercentBp: number | null;
  earnedCumValue: number;
}

export interface MeasurementView {
  id: string;
  contractId: string;
  periodId: string;
  periodLabel: string;
  periodSequence: number;
  periodStatus: string;
  revisionNo: number;
  contractVersionId: string;
  contractVersionNo: number;
  status: 'DRAFT' | 'CONFIRMED' | 'SUPERSEDED';
  note: string | null;
  enteredByUserId: string | null;
  confirmedByUserId: string | null;
  confirmedAt: string | null;
  createdAt: string;
  updatedAt: string;
  itemCount: number;
  totalEarned: number;
  lines: MeasurementLineView[];
}

function parseScaled(value: string, scale: number): bigint | null {
  const match = /^(\d+)(?:\.(\d+))?$/.exec(value.trim());
  if (!match) {
    return null;
  }
  const fraction = match[2] ?? '';
  if (fraction.length > scale) {
    return null;
  }
  const whole = match[1] ?? '0';
  const padded = fraction.padEnd(scale, '0');
  return BigInt(whole) * 10n ** BigInt(scale) + BigInt(padded || '0');
}

function roundDivHalfUp(numerator: bigint, denominator: bigint): bigint {
  if (numerator < 0n) {
    return -roundDivHalfUp(-numerator, denominator);
  }
  return (numerator * 2n + denominator) / (2n * denominator);
}

/** Mirrors domain/money.quantityTimesRateToRupiah for live previews. */
export function earnedForQuantity(cumQty: string, unitRate: string): bigint | null {
  const qty = parseScaled(cumQty, 4);
  const rate = parseScaled(unitRate, 2);
  if (qty === null || rate === null) {
    return null;
  }
  return roundDivHalfUp(qty * rate, 1_000_000n);
}

/** Mirrors domain/money.weightedValueToRupiah; itemAmount may be negative. */
export function earnedForWeight(itemAmount: number, percentBp: number | null): bigint | null {
  if (percentBp === null || !Number.isInteger(percentBp) || percentBp < 0 || percentBp > 10_000) {
    return null;
  }
  return roundDivHalfUp(BigInt(itemAmount) * BigInt(percentBp), 10_000n);
}

export function quantityInputIsValid(cumQty: string, quantity: string): boolean {
  const cum = parseScaled(cumQty, 4);
  const max = parseScaled(quantity, 4);
  if (cum === null || max === null) {
    return false;
  }
  return cum >= 0n && cum <= max;
}

export function lineWeightBp(itemAmount: number, contractSum: number): number {
  if (contractSum <= 0) {
    return 0;
  }
  return Number(roundDivHalfUp(BigInt(itemAmount) * 10_000n, BigInt(contractSum)));
}
