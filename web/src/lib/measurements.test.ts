import { describe, expect, it } from 'vitest';
import {
  earnedForQuantity,
  earnedForWeight,
  lineWeightBp,
  quantityInputIsValid,
} from './measurements';

describe('measurement helpers', () => {
  it('computes earned values with half-up rounding and negative WEIGHT items', () => {
    expect(earnedForQuantity('25.5', '10000000')).toBe(255_000_000n);
    expect(earnedForQuantity('0.5', '1')).toBe(1n);
    expect(earnedForQuantity('1.23456', '100')).toBeNull();
    expect(earnedForWeight(-100_000_000, 5000)).toBe(-50_000_000n);
    expect(earnedForWeight(100_000_000, 5000)).toBe(50_000_000n);
    expect(earnedForWeight(100_000_000, 1)).toBe(10_000n);
    expect(earnedForWeight(100_000_000, 10_001)).toBeNull();
    expect(earnedForWeight(100_000_000, null)).toBeNull();
  });

  it('validates cumulative quantity inside item capacity', () => {
    expect(quantityInputIsValid('100', '100')).toBe(true);
    expect(quantityInputIsValid('0', '100')).toBe(true);
    expect(quantityInputIsValid('100.0001', '100')).toBe(false);
    expect(quantityInputIsValid('abc', '100')).toBe(false);
  });

  it('computes item weight basis points relative to a contract version sum', () => {
    expect(lineWeightBp(1_000_000_000, 1_130_000_000)).toBe(8850);
    expect(lineWeightBp(-100_000_000, 900_000_000)).toBe(-1111);
    expect(lineWeightBp(100, 0)).toBe(0);
  });
});
