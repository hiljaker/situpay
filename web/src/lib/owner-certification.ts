import { bpToPercentInput, percentInputToBp } from './policy';

export type CertificationMode = 'QUANTITY' | 'WEIGHT';

export interface CertificationLine {
  id: string;
  sovItemId: string;
  code: string;
  description: string;
  measurementMode: CertificationMode;
  unit: string | null;
  prevCertifiedCumQty: string | null;
  prevCertifiedCumBp: number | null;
  claimedCumQty: string | null;
  claimedCumBp: number | null;
}

export interface CertificationLineInput {
  quantity: string;
  percent: string;
  note: string;
}

export interface CertificationLineErrors {
  quantity?: string;
  percent?: string;
  note?: string;
}

export interface CertifiedLinePayload {
  sovItemId: string;
  certifiedCumQty?: string;
  certifiedCumBp?: number;
  note?: string;
}

function parseDecimal(value: string, scale: number): bigint | null {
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

function quantityScaled(value: string | null): bigint {
  if (value === null) {
    return 0n;
  }
  return parseDecimal(value, 4) ?? 0n;
}

export function initialCertificationInput(line: CertificationLine): CertificationLineInput {
  return {
    quantity: line.measurementMode === 'QUANTITY' ? (line.claimedCumQty ?? '0') : '',
    percent: line.measurementMode === 'WEIGHT' ? bpToPercentInput(line.claimedCumBp ?? 0) : '',
    note: '',
  };
}

export function validateCertificationInput(
  line: CertificationLine,
  input: CertificationLineInput,
): CertificationLineErrors {
  const errors: CertificationLineErrors = {};
  const note = input.note.trim();
  if (note.length > 500) {
    errors.note = 'Catatan maksimal 500 karakter.';
  }
  if (line.measurementMode === 'QUANTITY') {
    const certified = parseDecimal(input.quantity, 4);
    const claimed = quantityScaled(line.claimedCumQty);
    const previous = quantityScaled(line.prevCertifiedCumQty);
    if (certified === null) {
      errors.quantity = 'Isi angka kumulatif (maks. 4 desimal).';
    } else if (certified < previous) {
      errors.quantity = `Tidak boleh di bawah prev certified (${line.prevCertifiedCumQty ?? '0'}).`;
    } else if (certified > claimed) {
      errors.quantity = `Tidak boleh melebihi klaim (${line.claimedCumQty ?? '0'}).`;
    } else if (certified < claimed && note.length === 0) {
      errors.note = 'Alasan wajib diisi bila lebih rendah dari klaim.';
    }
  } else {
    const certifiedBp = percentInputToBp(input.percent);
    const claimedBp = line.claimedCumBp ?? 0;
    const previousBp = line.prevCertifiedCumBp ?? 0;
    if (certifiedBp === null) {
      errors.percent = 'Isi persentase 0–100 (maks. 2 desimal).';
    } else if (certifiedBp < previousBp) {
      errors.percent = `Tidak boleh di bawah prev certified (${bpToPercentInput(previousBp)}%).`;
    } else if (certifiedBp > claimedBp) {
      errors.percent = `Tidak boleh melebihi klaim (${bpToPercentInput(claimedBp)}%).`;
    } else if (certifiedBp < claimedBp && note.length === 0) {
      errors.note = 'Alasan wajib diisi bila lebih rendah dari klaim.';
    }
  }
  return errors;
}

export function hasCertificationErrors(errors: CertificationLineErrors): boolean {
  return errors.quantity !== undefined || errors.percent !== undefined || errors.note !== undefined;
}

export function buildCertifiedLinePayload(
  line: CertificationLine,
  input: CertificationLineInput,
): CertifiedLinePayload {
  const note = input.note.trim();
  if (line.measurementMode === 'QUANTITY') {
    return {
      sovItemId: line.sovItemId,
      certifiedCumQty: input.quantity.trim(),
      ...(note.length > 0 ? { note } : {}),
    };
  }
  const certifiedBp = percentInputToBp(input.percent);
  if (certifiedBp === null) {
    throw new Error('Persentase sertifikasi tidak valid');
  }
  return {
    sovItemId: line.sovItemId,
    certifiedCumBp: certifiedBp,
    ...(note.length > 0 ? { note } : {}),
  };
}
