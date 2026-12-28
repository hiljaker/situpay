import { describe, expect, it } from 'vitest';
import {
  computeLivePreview,
  lineAmountFromForm,
  lineFormToPayload,
  sumLineForms,
  type ChangeOrderLineForm,
  type VariationPreview,
} from './change-orders';

const quantityLine: ChangeOrderLineForm = {
  sovCode: '2.1',
  description: 'Beton tambahan',
  category: 'Struktur',
  measurementMode: 'QUANTITY',
  unit: 'm3',
  quantity: '10.5',
  unitRate: '1250000.50',
  amount: '',
};

const weightReduction: ChangeOrderLineForm = {
  sovCode: '2.2',
  description: 'Kurangi lingkup',
  category: '',
  measurementMode: 'WEIGHT',
  unit: 'ls',
  quantity: '',
  unitRate: '',
  amount: '-50000000',
};

describe('change order line helpers', () => {
  it('computes line amounts using integer half-up math', () => {
    expect(lineAmountFromForm(quantityLine)).toBe(13_125_005n);
    expect(lineAmountFromForm(weightReduction)).toBe(-50_000_000n);
    expect(sumLineForms([quantityLine, weightReduction])).toBe(-36_874_995n);
    expect(lineAmountFromForm({ ...quantityLine, quantity: '-1' })).toBeNull();
    expect(lineAmountFromForm({ ...weightReduction, amount: 'abc' })).toBeNull();
  });

  it('builds payloads with mode-specific fields', () => {
    const quantity = lineFormToPayload(quantityLine, 0);
    expect(quantity).toEqual({
      ok: true,
      payload: {
        sovCode: '2.1',
        description: 'Beton tambahan',
        category: 'Struktur',
        measurementMode: 'QUANTITY',
        unit: 'm3',
        quantity: '10.5',
        unitRate: '1250000.50',
        sortOrder: 0,
      },
    });
    const weight = lineFormToPayload({ ...weightReduction, category: '' }, 1);
    expect(weight).toEqual({
      ok: true,
      payload: {
        sovCode: '2.2',
        description: 'Kurangi lingkup',
        measurementMode: 'WEIGHT',
        unit: 'ls',
        amount: -50_000_000,
        sortOrder: 1,
      },
    });
  });

  it('reports field-level line errors', () => {
    const invalidQuantity = lineFormToPayload(
      { ...quantityLine, quantity: '0', unitRate: '', sovCode: ' ' },
      2,
    );
    expect(invalidQuantity.ok).toBe(false);
    if (!invalidQuantity.ok) {
      expect(invalidQuantity.errors).toEqual([
        'Baris 3: kode SOV wajib diisi',
        'Baris 3: quantity harus lebih dari 0',
        'Baris 3: harga satuan harus angka positif maksimal 2 desimal',
      ]);
    }
    const zeroWeight = lineFormToPayload({ ...weightReduction, amount: '0' }, 0);
    expect(zeroWeight.ok).toBe(false);
    if (!zeroWeight.ok) {
      expect(zeroWeight.errors).toEqual(['Baris 1: amount tidak boleh nol']);
    }
  });

  it('computes a live variation preview from metadata and local lines', () => {
    const preview: VariationPreview = {
      changeOrderId: 'co-1',
      contractId: 'c-1',
      contractVersionNo: 0,
      baselineContractSum: 1_000_000_000,
      currentContractSum: 1_000_000_000,
      addendumAmount: 0,
      proposedContractSum: 1_000_000_000,
      approvedVariationAmount: 50_000_000,
      cumulativeVariationAmount: 50_000_000,
      variationRatioBp: 500,
      variationCap: { capPercentBp: 1000, enforcement: 'BLOCK' },
      exceedsCap: false,
      outcome: 'OK',
      warning: null,
    };
    const ok = computeLivePreview(preview, 50_000_000n);
    expect(ok).toMatchObject({
      proposedContractSum: 1_050_000_000n,
      cumulativeVariationAmount: 100_000_000n,
      variationRatioBp: 1000n,
      exceedsCap: false,
      outcome: 'OK',
      warning: null,
    });
    const blocked = computeLivePreview(preview, 100_000_000n);
    expect(blocked).toMatchObject({
      proposedContractSum: 1_100_000_000n,
      cumulativeVariationAmount: 150_000_000n,
      variationRatioBp: 1500n,
      exceedsCap: true,
      outcome: 'BLOCK',
    });
    expect(blocked.warning).toContain('ditolak');
    const reduction = computeLivePreview(preview, -500_000_000n);
    expect(reduction).toMatchObject({
      proposedContractSum: 500_000_000n,
      cumulativeVariationAmount: -450_000_000n,
      variationRatioBp: 0n,
      exceedsCap: false,
      outcome: 'OK',
    });
  });
});
