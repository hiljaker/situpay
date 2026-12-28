export type ChangeOrderStatus =
  | 'DRAFT'
  | 'INTERNAL_REVIEW'
  | 'OWNER_REVIEW'
  | 'CHANGES_REQUESTED'
  | 'APPROVED'
  | 'REJECTED'
  | 'CANCELLED';

export const CHANGE_ORDER_STATUS_LABELS: Record<ChangeOrderStatus, string> = {
  DRAFT: 'Draft',
  INTERNAL_REVIEW: 'Review internal',
  OWNER_REVIEW: 'Review owner',
  CHANGES_REQUESTED: 'Diminta perubahan',
  APPROVED: 'Disetujui',
  REJECTED: 'Ditolak',
  CANCELLED: 'Dibatalkan',
};

export type MeasurementMode = 'QUANTITY' | 'WEIGHT';

export interface ChangeOrderLine {
  id: string;
  sovCode: string;
  description: string;
  category: string | null;
  measurementMode: MeasurementMode;
  unit: string | null;
  quantity: string | null;
  unitRate: string | null;
  amount: number;
  sortOrder: number;
}

export interface ChangeOrder {
  id: string;
  contractId: string;
  number: string;
  title: string;
  reason: string;
  status: ChangeOrderStatus;
  revisionNo: number;
  effectiveDate: string | null;
  submittedAt: string | null;
  approvedAt: string | null;
  rejectedAt: string | null;
  cancelledAt: string | null;
  ownerDecidedAt: string | null;
  ownerDecidedByUserId: string | null;
  ownerDecisionComment: string | null;
  totalAmount: number;
  createdAt: string;
  updatedAt: string;
  lines: ChangeOrderLine[];
}

export interface VariationPreview {
  changeOrderId: string;
  contractId: string;
  contractVersionNo: number;
  baselineContractSum: number;
  currentContractSum: number;
  addendumAmount: number;
  proposedContractSum: number;
  approvedVariationAmount: number;
  cumulativeVariationAmount: number;
  variationRatioBp: number;
  variationCap: { capPercentBp: number | null; enforcement: 'BLOCK' | 'WARN' | 'NONE' };
  exceedsCap: boolean;
  outcome: 'OK' | 'WARN' | 'BLOCK';
  warning: string | null;
}

export interface ChangeOrderLineForm {
  sovCode: string;
  description: string;
  category: string;
  measurementMode: MeasurementMode;
  unit: string;
  quantity: string;
  unitRate: string;
  amount: string;
}

export interface ChangeOrderLinePayload {
  sovCode: string;
  description: string;
  category?: string;
  measurementMode: MeasurementMode;
  unit?: string;
  quantity?: string;
  unitRate?: string;
  amount?: number;
  sortOrder: number;
}

export function emptyLineForm(): ChangeOrderLineForm {
  return {
    sovCode: '',
    description: '',
    category: '',
    measurementMode: 'QUANTITY',
    unit: '',
    quantity: '',
    unitRate: '',
    amount: '',
  };
}

export function lineToFormState(line: ChangeOrderLine): ChangeOrderLineForm {
  return {
    sovCode: line.sovCode,
    description: line.description,
    category: line.category ?? '',
    measurementMode: line.measurementMode,
    unit: line.unit ?? '',
    quantity: line.quantity ?? '',
    unitRate: line.unitRate ?? '',
    amount: line.measurementMode === 'WEIGHT' ? String(line.amount) : '',
  };
}

const QUANTITY_PATTERN = /^\d{1,14}(\.\d{1,4})?$/;
const RATE_PATTERN = /^\d{1,16}(\.\d{1,2})?$/;
const AMOUNT_PATTERN = /^-?\d+$/;

function parseScaledDecimal(value: string, scale: number): bigint | null {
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

export function lineAmountFromForm(form: ChangeOrderLineForm): bigint | null {
  if (form.measurementMode === 'WEIGHT') {
    const trimmed = form.amount.trim();
    if (!AMOUNT_PATTERN.test(trimmed)) {
      return null;
    }
    return BigInt(trimmed);
  }
  if (!QUANTITY_PATTERN.test(form.quantity.trim()) || !RATE_PATTERN.test(form.unitRate.trim())) {
    return null;
  }
  const quantity = parseScaledDecimal(form.quantity, 4);
  const rate = parseScaledDecimal(form.unitRate, 2);
  if (quantity === null || rate === null) {
    return null;
  }
  return roundDivHalfUp(quantity * rate, 1_000_000n);
}

export function sumLineForms(forms: ChangeOrderLineForm[]): bigint {
  return forms.reduce((sum, form) => sum + (lineAmountFromForm(form) ?? 0n), 0n);
}

export type LineFormResult =
  { ok: true; payload: ChangeOrderLinePayload } | { ok: false; errors: string[] };

export function lineFormToPayload(form: ChangeOrderLineForm, index: number): LineFormResult {
  const prefix = `Baris ${index + 1}`;
  const errors: string[] = [];
  const sovCode = form.sovCode.trim();
  const description = form.description.trim();
  if (sovCode.length === 0) {
    errors.push(`${prefix}: kode SOV wajib diisi`);
  }
  if (description.length === 0) {
    errors.push(`${prefix}: uraian wajib diisi`);
  }
  const category = form.category.trim();
  const unit = form.unit.trim();

  if (form.measurementMode === 'QUANTITY') {
    const quantity = form.quantity.trim();
    const unitRate = form.unitRate.trim();
    if (!QUANTITY_PATTERN.test(quantity)) {
      errors.push(`${prefix}: quantity harus angka positif maksimal 4 desimal`);
    } else if (parseScaledDecimal(quantity, 4) === 0n) {
      errors.push(`${prefix}: quantity harus lebih dari 0`);
    }
    if (!RATE_PATTERN.test(unitRate)) {
      errors.push(`${prefix}: harga satuan harus angka positif maksimal 2 desimal`);
    } else if (parseScaledDecimal(unitRate, 2) === 0n) {
      errors.push(`${prefix}: harga satuan harus lebih dari 0`);
    }
    if (errors.length > 0) {
      return { ok: false, errors };
    }
    return {
      ok: true,
      payload: {
        sovCode,
        description,
        ...(category.length > 0 ? { category } : {}),
        measurementMode: 'QUANTITY',
        ...(unit.length > 0 ? { unit } : {}),
        quantity,
        unitRate,
        sortOrder: index,
      },
    };
  }

  const amountText = form.amount.trim();
  if (!AMOUNT_PATTERN.test(amountText)) {
    errors.push(`${prefix}: amount harus bilangan bulat rupiah (boleh negatif untuk pengurangan)`);
  } else if (BigInt(amountText) === 0n) {
    errors.push(`${prefix}: amount tidak boleh nol`);
  }
  if (!Number.isSafeInteger(Number(amountText))) {
    errors.push(`${prefix}: amount di luar rentang aman`);
  }
  if (errors.length > 0) {
    return { ok: false, errors };
  }
  return {
    ok: true,
    payload: {
      sovCode,
      description,
      ...(category.length > 0 ? { category } : {}),
      measurementMode: 'WEIGHT',
      ...(unit.length > 0 ? { unit } : {}),
      amount: Number(amountText),
      sortOrder: index,
    },
  };
}

export interface LiveVariationPreview {
  proposedContractSum: bigint;
  cumulativeVariationAmount: bigint;
  variationRatioBp: bigint;
  exceedsCap: boolean;
  outcome: 'OK' | 'WARN' | 'BLOCK';
  warning: string | null;
}

export function computeLivePreview(
  preview: VariationPreview,
  addendumAmount: bigint,
): LiveVariationPreview {
  const current = BigInt(preview.currentContractSum);
  const baseline = BigInt(preview.baselineContractSum);
  const approved = BigInt(preview.approvedVariationAmount);
  const cumulative = approved + addendumAmount;
  const positive = cumulative > 0n ? cumulative : 0n;
  const variationRatioBp = baseline > 0n ? roundDivHalfUp(positive * 10_000n, baseline) : 0n;
  const cap = preview.variationCap;
  const exceedsCap =
    cap.capPercentBp !== null && positive * 10_000n > BigInt(cap.capPercentBp) * baseline;
  const outcome: LiveVariationPreview['outcome'] = !exceedsCap
    ? 'OK'
    : cap.enforcement === 'BLOCK'
      ? 'BLOCK'
      : cap.enforcement === 'WARN'
        ? 'WARN'
        : 'OK';
  const warning =
    outcome === 'WARN'
      ? 'Variasi kumulatif melampaui cap preset; addendum dapat disetujui dengan peringatan.'
      : outcome === 'BLOCK'
        ? 'Variasi kumulatif melampaui cap preset; addendum akan ditolak saat approval.'
        : null;
  return {
    proposedContractSum: current + addendumAmount,
    cumulativeVariationAmount: cumulative,
    variationRatioBp,
    exceedsCap,
    outcome,
    warning,
  };
}
