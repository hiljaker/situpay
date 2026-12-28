import { ApiError, type ErrorDetail } from '../platform/http/api-error';
import { weightedValueToRupiah } from './money';
import type { ContractPolicy, PphCategory } from './policy';
import { computePphAmount, computePpnAmount, pphRateBpFor, type TaxRuleSet } from './tax';

export type AdjustmentCategory = 'CORRECTION' | 'PENALTY' | 'OTHER';

export interface AdjustmentInput {
  category: AdjustmentCategory;
  description: string;
  amount: bigint;
  affectsInvoiceDpp: boolean;
  referenceCertificateId?: string | null;
}

export interface CertifiedLineInput {
  itemId: string;
  previousCertifiedCumValue: bigint;
  certifiedCumValue: bigint;
}

export interface LedgerStateInput {
  advanceAmount: bigint;
  advanceRecoveredTotal: bigint;
  retentionWithheldTotal: bigint;
  /** High-water mark of contract sums across all versions active so far. */
  retentionCapBasisContractSum: bigint;
}

export interface ProgressCertificateInput {
  /** Contract sum of the contract version referenced by the certificate. */
  contractSum: bigint;
  policy: ContractPolicy;
  certifiedLines: readonly CertifiedLineInput[];
  ledger: LedgerStateInput;
  adjustments: readonly AdjustmentInput[];
  taxRuleSet: TaxRuleSet;
}

export interface ComputedLine {
  itemId: string;
  previousCertifiedCumValue: bigint;
  certifiedCumValue: bigint;
  currentValue: bigint;
}

export interface ProgressCertificateComputation {
  currentWorkValue: bigint;
  advanceRecovery: bigint;
  remainingAdvanceBefore: bigint;
  retentionWithheld: bigint;
  retentionCapBasisContractSum: bigint;
  retentionCapAmount: bigint;
  remainingRetentionCap: bigint;
  adjustmentsInDpp: bigint;
  adjustmentsPostTax: bigint;
  invoiceDpp: bigint;
  taxRuleSetId: string;
  ppnRateBp: number;
  ppnDppFactorNum: number;
  ppnDppFactorDen: number;
  ppnBase: bigint;
  ppnAmount: bigint;
  pphCategory: PphCategory;
  pphRateBp: number;
  pphBase: bigint;
  pphAmount: bigint;
  ppnChargedToOwner: bigint;
  pphDeducted: bigint;
  netPayable: bigint;
  cumulativeCertifiedWorkValue: bigint;
  lines: ComputedLine[];
  warnings: string[];
}

export interface RetentionReleaseInput {
  milestone: 'PHO' | 'FHO';
  policy: ContractPolicy;
  withheldTotal: bigint;
  releasedBefore: bigint;
  taxRuleSet: TaxRuleSet;
}

export interface RetentionReleaseComputation {
  milestone: 'PHO' | 'FHO';
  withheldTotal: bigint;
  releasedBefore: bigint;
  heldBalance: bigint;
  cumulativeReleaseBp: number;
  targetCumulativeRelease: bigint;
  releaseAmount: bigint;
  taxRuleSetId: string;
  ppnBasis: ContractPolicy['tax']['ppnBasis'];
  ppnRateBp: number;
  ppnDppFactorNum: number;
  ppnDppFactorDen: number;
  ppnBase: bigint;
  ppnAmount: bigint;
  ppnChargedToOwner: bigint;
  pphCategory: PphCategory;
  pphRateBp: number;
  pphBase: bigint;
  pphAmount: bigint;
  pphDeducted: bigint;
  netPayable: bigint;
  warnings: string[];
}

function nonNegative(value: bigint): bigint {
  return value > 0n ? value : 0n;
}

function guard(code: string, message: string, details: ErrorDetail[]): never {
  throw ApiError.conflict(code, message, details);
}

/**
 * Pure, deterministic billing engine for PROGRESS certificates (docs/04 §4).
 * No I/O, no clock, no randomness; all money is integer bigint (IDR).
 */
export function computeProgressCertificate(
  input: ProgressCertificateInput,
): ProgressCertificateComputation {
  const { policy, ledger, taxRuleSet } = input;

  const lines: ComputedLine[] = input.certifiedLines.map((line) => ({
    itemId: line.itemId,
    previousCertifiedCumValue: line.previousCertifiedCumValue,
    certifiedCumValue: line.certifiedCumValue,
    currentValue: line.certifiedCumValue - line.previousCertifiedCumValue,
  }));
  const currentWorkValue = lines.reduce((sum, line) => sum + line.currentValue, 0n);
  const cumulativeCertifiedWorkValue = lines.reduce(
    (sum, line) => sum + line.certifiedCumValue,
    0n,
  );

  // Step 2 — advance (DP) recovery.
  const remainingAdvanceBefore = nonNegative(ledger.advanceAmount - ledger.advanceRecoveredTotal);
  let advanceRecovery = 0n;
  if (currentWorkValue > 0n && policy.advance.percentBp > 0 && remainingAdvanceBefore > 0n) {
    if (policy.advance.recoveryMethod === 'PROPORTIONAL') {
      const raw = weightedValueToRupiah(currentWorkValue, policy.advance.percentBp);
      advanceRecovery = raw < remainingAdvanceBefore ? raw : remainingAdvanceBefore;
    } else {
      const thresholdAmount = weightedValueToRupiah(
        input.contractSum,
        policy.advance.fidicThresholdBp,
      );
      if (cumulativeCertifiedWorkValue > thresholdAmount) {
        const raw = weightedValueToRupiah(currentWorkValue, policy.advance.fidicRecoveryRateBp);
        advanceRecovery = raw < remainingAdvanceBefore ? raw : remainingAdvanceBefore;
      }
    }
  }

  // Step 3 — retention with cumulative cap (high-water mark basis).
  const retentionCapBasisContractSum = nonNegative(ledger.retentionCapBasisContractSum);
  const retentionCapAmount = weightedValueToRupiah(
    retentionCapBasisContractSum,
    policy.retention.capPercentBp,
  );
  const remainingRetentionCap = nonNegative(retentionCapAmount - ledger.retentionWithheldTotal);
  let retentionWithheld = 0n;
  if (currentWorkValue > 0n && policy.retention.percentBp > 0 && remainingRetentionCap > 0n) {
    const raw = weightedValueToRupiah(currentWorkValue, policy.retention.percentBp);
    retentionWithheld = raw < remainingRetentionCap ? raw : remainingRetentionCap;
  }

  // Step 4 — billing DPP.
  let adjustmentsInDpp = 0n;
  let adjustmentsPostTax = 0n;
  for (const adjustment of input.adjustments) {
    if (adjustment.affectsInvoiceDpp) {
      adjustmentsInDpp += adjustment.amount;
    } else {
      adjustmentsPostTax += adjustment.amount;
    }
  }
  const invoiceDpp = currentWorkValue - advanceRecovery - retentionWithheld + adjustmentsInDpp;

  // Step 5 — taxes from the effective tax rule set snapshot.
  const ppnBase = policy.tax.ppnBasis === 'INVOICE_DPP' ? invoiceDpp : currentWorkValue;
  const ppnAmount = computePpnAmount(ppnBase, taxRuleSet);
  const pphCategory = policy.tax.pphCategory;
  const pphRateBp = pphRateBpFor(taxRuleSet, pphCategory);
  const pphBase = invoiceDpp;
  const pphAmount = computePphAmount(pphBase, pphRateBp);

  // Step 6 — net payable.
  const ppnChargedToOwner = policy.tax.ppnCollector === 'CONTRACTOR' ? ppnAmount : 0n;
  const pphDeducted = policy.tax.pphWithheldByOwner ? pphAmount : 0n;
  const netPayable = invoiceDpp + ppnChargedToOwner - pphDeducted + adjustmentsPostTax;

  // Step 7 — guards.
  if (invoiceDpp < 0n) {
    guard('INVOICE_DPP_NEGATIVE', 'Invoice DPP tidak boleh negatif', [
      { field: 'invoiceDpp', value: invoiceDpp.toString() },
    ]);
  }
  if (netPayable < 0n) {
    guard('NET_PAYABLE_NEGATIVE', 'Net payable tidak boleh negatif', [
      { field: 'netPayable', value: netPayable.toString() },
    ]);
  }
  if (netPayable === 0n) {
    guard('NET_PAYABLE_ZERO', 'Net payable tidak boleh nol', [{ field: 'netPayable', value: '0' }]);
  }
  if (advanceRecovery > remainingAdvanceBefore) {
    guard('ADVANCE_RECOVERY_EXCEEDS_BALANCE', 'Pemulihan DP melebihi saldo DP', [
      {
        field: 'advanceRecovery',
        value: advanceRecovery.toString(),
        remainingAdvanceBefore: remainingAdvanceBefore.toString(),
      },
    ]);
  }
  if (retentionWithheld > remainingRetentionCap) {
    guard('RETENTION_EXCEEDS_CAP', 'Retensi melebihi sisa plafon retensi', [
      {
        field: 'retentionWithheld',
        value: retentionWithheld.toString(),
        remainingRetentionCap: remainingRetentionCap.toString(),
      },
    ]);
  }

  return {
    currentWorkValue,
    advanceRecovery,
    remainingAdvanceBefore,
    retentionWithheld,
    retentionCapBasisContractSum,
    retentionCapAmount,
    remainingRetentionCap,
    adjustmentsInDpp,
    adjustmentsPostTax,
    invoiceDpp,
    taxRuleSetId: taxRuleSet.id,
    ppnRateBp: taxRuleSet.ppnRateBp,
    ppnDppFactorNum: taxRuleSet.ppnDppFactorNum,
    ppnDppFactorDen: taxRuleSet.ppnDppFactorDen,
    ppnBase,
    ppnAmount,
    pphCategory,
    pphRateBp,
    pphBase,
    pphAmount,
    ppnChargedToOwner,
    pphDeducted,
    netPayable,
    cumulativeCertifiedWorkValue,
    lines,
    warnings: [],
  };
}

/**
 * Pure, deterministic retention release engine (docs/05 §3.2).
 * PPN is only charged on release when ppnBasis = INVOICE_DPP.
 */
export function computeRetentionRelease(input: RetentionReleaseInput): RetentionReleaseComputation {
  const { policy, taxRuleSet } = input;
  const heldBalance = nonNegative(input.withheldTotal - input.releasedBefore);
  const cumulativeReleaseBp =
    input.milestone === 'PHO'
      ? policy.retention.phoReleaseBp
      : policy.retention.phoReleaseBp + policy.retention.fhoReleaseBp;
  const targetCumulativeRelease = weightedValueToRupiah(input.withheldTotal, cumulativeReleaseBp);
  const rawRelease = nonNegative(targetCumulativeRelease - input.releasedBefore);
  const releaseAmount = rawRelease < heldBalance ? rawRelease : heldBalance;
  if (releaseAmount <= 0n) {
    guard('NOTHING_TO_RELEASE', 'Tidak ada saldo retensi yang dapat dilepas', [
      {
        field: 'milestone',
        reason: 'nothing_to_release',
        milestone: input.milestone,
        heldBalance: heldBalance.toString(),
        targetCumulativeRelease: targetCumulativeRelease.toString(),
        releasedBefore: input.releasedBefore.toString(),
      },
    ]);
  }

  const ppnBase = policy.tax.ppnBasis === 'INVOICE_DPP' ? releaseAmount : 0n;
  const ppnAmount = computePpnAmount(ppnBase, taxRuleSet);
  const pphCategory = policy.tax.pphCategory;
  const pphRateBp = pphRateBpFor(taxRuleSet, pphCategory);
  const pphBase = releaseAmount;
  const pphAmount = computePphAmount(pphBase, pphRateBp);
  const ppnChargedToOwner = policy.tax.ppnCollector === 'CONTRACTOR' ? ppnAmount : 0n;
  const pphDeducted = policy.tax.pphWithheldByOwner ? pphAmount : 0n;
  const netPayable = releaseAmount + ppnChargedToOwner - pphDeducted;

  if (netPayable < 0n) {
    guard('NET_PAYABLE_NEGATIVE', 'Net payable tidak boleh negatif', [
      { field: 'netPayable', value: netPayable.toString() },
    ]);
  }
  if (netPayable === 0n) {
    guard('NET_PAYABLE_ZERO', 'Net payable tidak boleh nol', [{ field: 'netPayable', value: '0' }]);
  }

  return {
    milestone: input.milestone,
    withheldTotal: input.withheldTotal,
    releasedBefore: input.releasedBefore,
    heldBalance,
    cumulativeReleaseBp,
    targetCumulativeRelease,
    releaseAmount,
    taxRuleSetId: taxRuleSet.id,
    ppnBasis: policy.tax.ppnBasis,
    ppnRateBp: taxRuleSet.ppnRateBp,
    ppnDppFactorNum: taxRuleSet.ppnDppFactorNum,
    ppnDppFactorDen: taxRuleSet.ppnDppFactorDen,
    ppnBase,
    ppnAmount,
    ppnChargedToOwner,
    pphCategory,
    pphRateBp,
    pphBase,
    pphAmount,
    pphDeducted,
    netPayable,
    warnings: [],
  };
}
