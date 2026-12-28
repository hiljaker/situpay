import { describe, expect, it } from 'vitest';
import {
  buildCertifiedLinePayload,
  hasCertificationErrors,
  initialCertificationInput,
  validateCertificationInput,
  type CertificationLine,
} from './owner-certification';

const quantityLine: CertificationLine = {
  id: 'line-1',
  sovItemId: 'item-qty',
  code: '1.1',
  description: 'Galian tanah',
  measurementMode: 'QUANTITY',
  unit: 'm3',
  prevCertifiedCumQty: '20',
  prevCertifiedCumBp: null,
  claimedCumQty: '60.5',
  claimedCumBp: null,
};

const weightLine: CertificationLine = {
  id: 'line-2',
  sovItemId: 'item-weight',
  code: '2.1',
  description: 'Pengurangan lingkup',
  measurementMode: 'WEIGHT',
  unit: 'ls',
  prevCertifiedCumQty: null,
  prevCertifiedCumBp: 1000,
  claimedCumQty: null,
  claimedCumBp: 3000,
};

describe('owner certification input helpers', () => {
  it('prefills inputs with the claimed progress', () => {
    expect(initialCertificationInput(quantityLine)).toEqual({
      quantity: '60.5',
      percent: '',
      note: '',
    });
    expect(initialCertificationInput(weightLine)).toEqual({
      quantity: '',
      percent: '30',
      note: '',
    });
  });

  it('validates quantity bounds and requires a note when reduced below the claim', () => {
    expect(
      validateCertificationInput(quantityLine, { quantity: '60.5', percent: '', note: '' }),
    ).toEqual({});
    expect(
      validateCertificationInput(quantityLine, { quantity: '20', percent: '', note: '' }),
    ).toEqual({ note: 'Alasan wajib diisi bila lebih rendah dari klaim.' });
    expect(
      validateCertificationInput(quantityLine, {
        quantity: '20',
        percent: '',
        note: 'Nol pada batas prev',
      }),
    ).toEqual({});
    expect(
      validateCertificationInput(quantityLine, { quantity: '19.9999', percent: '', note: '' }),
    ).toEqual({ quantity: 'Tidak boleh di bawah prev certified (20).' });
    expect(
      validateCertificationInput(quantityLine, { quantity: '60.5001', percent: '', note: '' }),
    ).toEqual({ quantity: 'Tidak boleh melebihi klaim (60.5).' });
    expect(
      validateCertificationInput(quantityLine, { quantity: '50', percent: '', note: '' }),
    ).toEqual({ note: 'Alasan wajib diisi bila lebih rendah dari klaim.' });
    expect(
      validateCertificationInput(quantityLine, {
        quantity: '50',
        percent: '',
        note: 'Hasil opname bersama',
      }),
    ).toEqual({});
    expect(
      validateCertificationInput(quantityLine, { quantity: '1.23456', percent: '', note: '' }),
    ).toEqual({ quantity: 'Isi angka kumulatif (maks. 4 desimal).' });
  });

  it('validates weight percentages and mirrors the note requirement', () => {
    expect(
      validateCertificationInput(weightLine, { quantity: '', percent: '30', note: '' }),
    ).toEqual({});
    expect(
      validateCertificationInput(weightLine, { quantity: '', percent: '20.5', note: '' }),
    ).toEqual({ note: 'Alasan wajib diisi bila lebih rendah dari klaim.' });
    expect(
      validateCertificationInput(weightLine, { quantity: '', percent: '9.99', note: 'x' }),
    ).toEqual({ percent: 'Tidak boleh di bawah prev certified (10%).' });
    expect(
      validateCertificationInput(weightLine, { quantity: '', percent: '30.01', note: 'x' }),
    ).toEqual({ percent: 'Tidak boleh melebihi klaim (30%).' });
    expect(
      validateCertificationInput(weightLine, { quantity: '', percent: 'abc', note: '' }),
    ).toEqual({ percent: 'Isi persentase 0–100 (maks. 2 desimal).' });
    expect(hasCertificationErrors({})).toBe(false);
    expect(hasCertificationErrors({ note: 'x' })).toBe(true);
  });

  it('builds owner decision payload entries and omits blank notes', () => {
    expect(
      buildCertifiedLinePayload(quantityLine, {
        quantity: '50',
        percent: '',
        note: ' Hasil opname bersama ',
      }),
    ).toEqual({
      sovItemId: 'item-qty',
      certifiedCumQty: '50',
      note: 'Hasil opname bersama',
    });
    expect(
      buildCertifiedLinePayload(quantityLine, { quantity: '60.5', percent: '', note: '  ' }),
    ).toEqual({ sovItemId: 'item-qty', certifiedCumQty: '60.5' });
    expect(
      buildCertifiedLinePayload(weightLine, { quantity: '', percent: '25.5', note: '' }),
    ).toEqual({ sovItemId: 'item-weight', certifiedCumBp: 2550 });
  });
});
