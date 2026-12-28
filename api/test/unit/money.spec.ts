import fc from 'fast-check';
import {
  parseScaledDecimal,
  proportionBasisPoints,
  quantityTimesRateToRupiah,
  ratioToRupiah,
  roundDivHalfUp,
  weightedValueToRupiah,
} from '../../src/domain/money';

describe('money & rounding helpers', () => {
  it('rounds half up symmetrically for positive and negative values', () => {
    expect(roundDivHalfUp(5n, 2n)).toBe(3n);
    expect(roundDivHalfUp(-5n, 2n)).toBe(-3n);
    expect(roundDivHalfUp(4n, 2n)).toBe(2n);
    expect(roundDivHalfUp(-4n, 2n)).toBe(-2n);
    expect(roundDivHalfUp(1n, 3n)).toBe(0n);
    expect(roundDivHalfUp(2n, 3n)).toBe(1n);
    expect(roundDivHalfUp(-1n, 3n)).toBe(0n);
    expect(roundDivHalfUp(-2n, 3n)).toBe(-1n);
    expect(() => roundDivHalfUp(1n, 0n)).toThrow(/Denominator/);
  });

  it('matches the floor((2n + d) / (2d)) definition for non-negative integers', () => {
    fc.assert(
      fc.property(
        fc.integer({ min: 0, max: 1_000_000 }),
        fc.integer({ min: 1, max: 10_000 }),
        (numerator, denominator) => {
          const expected = Math.floor((2 * numerator + denominator) / (2 * denominator));
          expect(Number(roundDivHalfUp(BigInt(numerator), BigInt(denominator)))).toBe(expected);
        },
      ),
      { numRuns: 200 },
    );
  });

  it('is symmetric under negation for arbitrary values', () => {
    fc.assert(
      fc.property(
        fc.bigInt({ min: 0n, max: 10n ** 18n }),
        fc.bigInt({ min: 1n, max: 10n ** 9n }),
        (numerator, denominator) => {
          expect(roundDivHalfUp(-numerator, denominator)).toBe(
            -roundDivHalfUp(numerator, denominator),
          );
        },
      ),
      { numRuns: 200 },
    );
  });

  it('parses scaled decimals and rejects too many decimals', () => {
    expect(parseScaledDecimal('1250.5', 4)).toBe(12_505_000n);
    expect(parseScaledDecimal('0.0001', 4)).toBe(1n);
    expect(parseScaledDecimal('42', 2)).toBe(4200n);
    expect(() => parseScaledDecimal('1.23456', 4)).toThrow(/TOO_MANY_DECIMALS/);
    expect(() => parseScaledDecimal('1,5', 4)).toThrow(/INVALID_DECIMAL/);
    expect(() => parseScaledDecimal('-1', 4)).toThrow(/INVALID_DECIMAL/);
  });

  it('computes quantity × unit rate with half-up per line', () => {
    expect(quantityTimesRateToRupiah('10.5', '1250000.50')).toBe(13_125_005n);
    expect(quantityTimesRateToRupiah('1', '1')).toBe(1n);
    expect(quantityTimesRateToRupiah('0.5', '1')).toBe(1n);
    expect(quantityTimesRateToRupiah('0.0001', '0.01')).toBe(0n);
    fc.assert(
      fc.property(
        fc.integer({ min: 0, max: 100_000_000 }),
        fc.integer({ min: 0, max: 10_000_000 }),
        (qtyScaled, rateScaled) => {
          const quantity = `${Math.floor(qtyScaled / 10_000)}.${String(qtyScaled % 10_000).padStart(4, '0')}`;
          const rate = `${Math.floor(rateScaled / 100)}.${String(rateScaled % 100).padStart(2, '0')}`;
          const result = quantityTimesRateToRupiah(quantity, rate);
          const product = BigInt(qtyScaled) * BigInt(rateScaled);
          const floor = product / 1_000_000n;
          const remainder = product % 1_000_000n;
          const expected = floor + (remainder * 2n >= 1_000_000n ? 1n : 0n);
          expect(result).toBe(expected);
        },
      ),
      { numRuns: 200 },
    );
  });

  it('computes weighted earned values for positive and negative WEIGHT items', () => {
    expect(weightedValueToRupiah(120_000_000n, 5000)).toBe(60_000_000n);
    expect(weightedValueToRupiah(-120_000_000n, 5000)).toBe(-60_000_000n);
    expect(weightedValueToRupiah(1n, 5000)).toBe(1n);
    expect(weightedValueToRupiah(-1n, 5000)).toBe(-1n);
    expect(weightedValueToRupiah(10_000_000n, 0)).toBe(0n);
    expect(weightedValueToRupiah(10_000_000n, 10_000)).toBe(10_000_000n);
    expect(() => weightedValueToRupiah(1n, 10_001)).toThrow(/0\.\.10000/);
    fc.assert(
      fc.property(
        fc.bigInt({ min: -(10n ** 15n), max: 10n ** 15n }),
        fc.integer({ min: 0, max: 10_000 }),
        (amount, bp) => {
          const result = weightedValueToRupiah(amount, bp);
          expect(result).toBe(-weightedValueToRupiah(-amount, bp));
          if (amount >= 0n) {
            const product = amount * BigInt(bp);
            const floor = product / 10_000n;
            const remainder = product % 10_000n;
            expect(result).toBe(floor + (remainder * 2n >= 10_000n ? 1n : 0n));
          }
        },
      ),
      { numRuns: 200 },
    );
  });

  it('computes basis point proportions and generic ratios', () => {
    expect(proportionBasisPoints(10_000_000n, 1_130_000_000n)).toBe(88n);
    expect(proportionBasisPoints(120_000_000n, 1_130_000_000n)).toBe(1062n);
    expect(proportionBasisPoints(0n, 1_000n)).toBe(0n);
    expect(proportionBasisPoints(1n, 0n)).toBe(0n);
    expect(ratioToRupiah(225_000_000n, 132n, 1200n)).toBe(24_750_000n);
    expect(ratioToRupiah(-225_000_000n, 132n, 1200n)).toBe(-24_750_000n);
    expect(() => ratioToRupiah(1n, -1n, 2n)).toThrow(/Rasio/);
    expect(() => ratioToRupiah(1n, 1n, 0n)).toThrow(/Rasio/);
  });
});
