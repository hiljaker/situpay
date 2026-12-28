import { describe, expect, it } from 'vitest';
import { formatBasisPoints, formatNumber, formatRupiah } from './format';

describe('format utilities', () => {
  it('formats integer rupiah in id-ID locale', () => {
    const formatted = formatRupiah(243787500);
    expect(formatted).toContain('243.787.500');
  });

  it('rejects non-integer amounts', () => {
    expect(() => formatRupiah(10.5)).toThrow(/integer/);
  });

  it('formats numbers and basis points for Indonesian readers', () => {
    expect(formatNumber(1250.5)).toBe('1.250,5');
    expect(formatBasisPoints(265)).toBe('2,65%');
  });
});
