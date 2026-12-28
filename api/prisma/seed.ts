import { createHash } from 'node:crypto';
import path from 'node:path';
import { config } from 'dotenv';
import { Prisma, PrismaClient, type OrgRole } from '@prisma/client';
import { computeProgressCertificate, type AdjustmentInput } from '../src/domain/billing-engine';
import { quantityTimesRateToRupiah, weightedValueToRupiah } from '../src/domain/money';
import {
  GOVERNMENT_DEFAULT_POLICY,
  PRIVATE_DEFAULT_POLICY,
  type ContractPolicy,
} from '../src/domain/policy';
import { TAX_RULE_SET_SEED_2026, type TaxRuleSet } from '../src/domain/tax';

config({ path: path.resolve(__dirname, '../../.env'), quiet: true });

export const DEMO_PASSWORD = 'SitupayDemo123!';
// Argon2id hash (m=19456,t=2,p=1) untuk DEMO_PASSWORD; hash tetap agar seed deterministik.
const DEMO_PASSWORD_HASH =
  '$argon2id$v=19$m=19456,t=2,p=1$P5C1H3yQAYmsL8eQKoowRQ$eOiXDZYAY9oORq6q/dvRTKROmkRq2BpvuABRFruDtNQ';

export const DEMO_ACCOUNTS = [
  {
    email: 'admin@situpay.test',
    role: 'CONTRACTOR_ADMIN',
    organization: 'PT Situpay Konstruksi (sintetis)',
  },
  {
    email: 'qs@situpay.test',
    role: 'QS_ENGINEER',
    organization: 'PT Situpay Konstruksi (sintetis)',
  },
  {
    email: 'pm@situpay.test',
    role: 'PROJECT_MANAGER',
    organization: 'PT Situpay Konstruksi (sintetis)',
  },
  {
    email: 'finance@situpay.test',
    role: 'FINANCE_AR',
    organization: 'PT Situpay Konstruksi (sintetis)',
  },
  {
    email: 'owner.reviewer@klien.test',
    role: 'OWNER_REVIEWER',
    organization: 'PT Klien Swasta Nusantara (sintetis)',
  },
  {
    email: 'owner.viewer@klien.test',
    role: 'OWNER_VIEWER',
    organization: 'PT Klien Swasta Nusantara (sintetis)',
  },
  {
    email: 'owner.reviewer@pemerintah.test',
    role: 'OWNER_REVIEWER',
    organization: 'Kementerian Pekerjaan Sintetis',
  },
  {
    email: 'owner.viewer@pemerintah.test',
    role: 'OWNER_VIEWER',
    organization: 'Kementerian Pekerjaan Sintetis',
  },
] as const;

export interface SeedOptions {
  reset?: boolean;
}

export interface SeedResult {
  seeded: boolean;
  message: string;
}

const TRUNCATE_SQL =
  'TRUNCATE notifications, audit_events, idempotency_keys, jobs, documents, policy_presets, approval_steps, approval_requests, payment_allocations, payments, retention_ledger_entries, handover_events, application_adjustments, application_lines, certificate_lines, payment_certificates, tax_rule_sets, payment_application_revisions, payment_applications, progress_measurement_lines, progress_measurements, billing_periods, change_order_lines, change_orders, advance_ledger_entries, sov_imports, sov_items, contract_versions, contracts, project_owner_access, invitations, projects, memberships, sessions, users, organizations, number_sequences RESTART IDENTITY CASCADE';

function seedUuid(label: string): string {
  const hash = createHash('sha256').update(`situpay-seed:${label}`).digest('hex');
  const variant = ((Number.parseInt(hash.slice(16, 17), 16) & 0x3) | 0x8).toString(16);
  return `${hash.slice(0, 8)}-${hash.slice(8, 12)}-5${hash.slice(13, 16)}-${variant}${hash.slice(17, 20)}-${hash.slice(20, 32)}`;
}

const ts = (iso: string): Date => new Date(iso);
const dateOnly = (value: string): Date => new Date(`${value}T00:00:00.000Z`);
const addDays = (date: Date, days: number): Date =>
  new Date(date.getTime() + days * 24 * 60 * 60 * 1000);

function jsonBigInt(value: unknown): unknown {
  if (typeof value === 'bigint') {
    return value.toString();
  }
  if (Array.isArray(value)) {
    return value.map((entry) => jsonBigInt(entry));
  }
  if (value !== null && typeof value === 'object') {
    const record = value as Record<string, unknown>;
    const result: Record<string, unknown> = {};
    for (const [key, entry] of Object.entries(record)) {
      result[key] = jsonBigInt(entry);
    }
    return result;
  }
  return value;
}

function quantityItem(
  code: string,
  description: string,
  category: string,
  unit: string,
  quantity: number,
  unitRate: number,
  factor: number,
) {
  return {
    code,
    description,
    category,
    measurementMode: 'QUANTITY' as const,
    unit,
    quantity,
    unitRate,
    amount: BigInt(quantity) * BigInt(unitRate),
    factor,
  };
}

function weightItem(
  code: string,
  description: string,
  category: string,
  amount: number,
  factor: number,
) {
  return {
    code,
    description,
    category,
    measurementMode: 'WEIGHT' as const,
    unit: 'ls',
    quantity: null,
    unitRate: null,
    amount: BigInt(amount),
    factor,
  };
}

const PRIVATE_ITEMS = [
  quantityItem(
    '1.1',
    'Mobilisasi dan demobilisasi',
    'Pekerjaan persiapan',
    'ls',
    1,
    1_500_000_000,
    100,
  ),
  quantityItem(
    '1.2',
    'Pembersihan lahan dan pengukuran awal',
    'Pekerjaan persiapan',
    'm2',
    8_000,
    35_000,
    100,
  ),
  quantityItem('2.1', 'Galian tanah pondasi', 'Pekerjaan tanah', 'm3', 6_000, 75_000, 100),
  quantityItem('2.2', 'Urugan pasir bawah pondasi', 'Pekerjaan tanah', 'm3', 1_800, 180_000, 95),
  quantityItem('2.3', 'Pondasi beton K-300', 'Pekerjaan struktur', 'm3', 1_600, 1_250_000, 100),
  quantityItem('2.4', 'Pembesian pondasi', 'Pekerjaan struktur', 'kg', 120_000, 14_500, 100),
  quantityItem('2.5', 'Bekisting pondasi', 'Pekerjaan struktur', 'm2', 2_800, 185_000, 95),
  quantityItem('3.1', 'Kolom beton lantai 1-5', 'Pekerjaan struktur', 'm3', 1_400, 1_450_000, 90),
  quantityItem('3.2', 'Balok dan plat beton', 'Pekerjaan struktur', 'm3', 1_900, 1_380_000, 90),
  quantityItem('3.3', 'Pembesian struktur atas', 'Pekerjaan struktur', 'kg', 260_000, 14_000, 95),
  quantityItem('3.4', 'Bekisting struktur atas', 'Pekerjaan struktur', 'm2', 7_500, 175_000, 90),
  quantityItem(
    '4.1',
    'Pasangan dinding bata ringan',
    'Pekerjaan arsitektur',
    'm2',
    12_000,
    160_000,
    85,
  ),
  quantityItem('4.2', 'Plesteran dan acian', 'Pekerjaan arsitektur', 'm2', 24_000, 95_000, 85),
  quantityItem('4.3', 'Kusen dan pintu', 'Pekerjaan arsitektur', 'unit', 360, 2_200_000, 80),
  quantityItem('4.4', 'Jendela aluminium', 'Pekerjaan arsitektur', 'm2', 1_800, 850_000, 85),
  quantityItem('4.5', 'Atap dan waterproofing', 'Pekerjaan arsitektur', 'm2', 5_000, 420_000, 80),
  weightItem('5.1', 'Instalasi listrik dan penerangan', 'Pekerjaan MEP', 4_500_000_000, 75),
  weightItem('5.2', 'Instalasi plambing dan sanitasi', 'Pekerjaan MEP', 3_200_000_000, 75),
  quantityItem('5.3', 'Pekerjaan pengecatan', 'Pekerjaan arsitektur', 'm2', 30_000, 65_000, 85),
  weightItem('5.4', 'Pekerjaan jalan, drainase dan lanskap', 'Pekerjaan luar', 15_311_500_000, 75),
];

const GOVERNMENT_ITEMS = [
  quantityItem(
    '1.1',
    'Mobilisasi dan demobilisasi',
    'Pekerjaan persiapan',
    'ls',
    1,
    750_000_000,
    100,
  ),
  quantityItem(
    '1.2',
    'Pembersihan dan pengukuran awal',
    'Pekerjaan persiapan',
    'm2',
    20_000,
    25_000,
    100,
  ),
  quantityItem('2.1', 'Galian struktur', 'Pekerjaan tanah', 'm3', 4_000, 95_000, 100),
  quantityItem('2.2', 'Urugan dan pemadatan', 'Pekerjaan tanah', 'm3', 6_000, 120_000, 100),
  quantityItem('2.3', 'Pondasi bore pile', 'Pekerjaan struktur', 'm', 1_200, 1_850_000, 100),
  quantityItem('3.1', 'Beton struktur K-350', 'Pekerjaan struktur', 'm3', 1_500, 1_600_000, 100),
  quantityItem('3.2', 'Pembesian', 'Pekerjaan struktur', 'kg', 180_000, 15_000, 100),
  quantityItem('3.3', 'Bekisting', 'Pekerjaan struktur', 'm2', 6_000, 190_000, 100),
  quantityItem('4.1', 'Perkerasan aspal', 'Pekerjaan jalan', 'm2', 18_000, 425_000, 100),
  quantityItem('4.2', 'Drainase dan gorong-gorong', 'Pekerjaan jalan', 'm', 1_500, 950_000, 100),
  weightItem('4.3', 'Marka dan perlengkapan jalan', 'Pekerjaan jalan', 615_000_000, 100),
  weightItem('4.4', 'Bangunan pelengkap', 'Pekerjaan struktur', 1_500_000_000, 100),
  quantityItem(
    '5.1',
    'Pekerjaan lanskap dan pemeliharaan',
    'Pekerjaan luar',
    'm2',
    15_000,
    200_000,
    100,
  ),
];

const PRIVATE_CONTRACT_SUM = 50_000_000_000n;
const GOVERNMENT_CONTRACT_SUM = 25_000_000_000n;

const GOVERNMENT_SEED_POLICY: ContractPolicy = {
  ...GOVERNMENT_DEFAULT_POLICY,
  providerCategory: 'NON_UMK',
  advance: {
    ...GOVERNMENT_DEFAULT_POLICY.advance,
    percentBp: 1500,
    recoveryMethod: 'PROPORTIONAL',
  },
};

interface ItemDef {
  code: string;
  description: string;
  category: string;
  measurementMode: 'QUANTITY' | 'WEIGHT';
  unit: string;
  quantity: number | null;
  unitRate: number | null;
  amount: bigint;
  factor: number;
}

interface SeededItem extends ItemDef {
  id: string;
  sortOrder: number;
}

interface ProgressLine {
  item: SeededItem;
  cumQty: string | null;
  cumBp: number | null;
  earned: bigint;
}

interface AuditSeed {
  occurredAt: Date;
  organizationId: string;
  actorUserId: string;
  actorOrgId: string;
  actorRoles: OrgRole[];
  entityType: string;
  entityId: string;
  action: string;
  summary: string;
  metadata: Prisma.InputJsonObject;
}

function progressLines(items: SeededItem[], pctOf: (factor: number) => number): ProgressLine[] {
  return items.map((item) => {
    const pct = pctOf(item.factor);
    if (item.measurementMode === 'QUANTITY') {
      if (item.quantity === null || item.unitRate === null) {
        throw new Error(`Item QUANTITY ${item.code} tidak lengkap`);
      }
      const scaled = BigInt(item.quantity) * BigInt(pct) * 100n;
      const whole = scaled / 10_000n;
      const fraction = (scaled % 10_000n).toString().padStart(4, '0');
      const cumQty = `${whole.toString()}.${fraction}`;
      return {
        item,
        cumQty,
        cumBp: null,
        earned: quantityTimesRateToRupiah(cumQty, `${item.unitRate}.00`),
      };
    }
    const cumBp = pct * 100;
    return {
      item,
      cumQty: null,
      cumBp,
      earned: weightedValueToRupiah(item.amount, cumBp),
    };
  });
}

interface FlowContractContext {
  key: string;
  contractId: string;
  contractVersionId: string;
  contractNumber: string;
  contractorOrgId: string;
  ownerOrgId: string;
  adminId: string;
  qsId: string;
  pmId: string;
  financeId: string;
  ownerReviewerId: string;
  ownerReviewerRoles: OrgRole[];
  contractorRoles: OrgRole[];
  contractSum: bigint;
  policy: ContractPolicy;
  taxRuleSet: TaxRuleSet;
  items: SeededItem[];
  advanceAmount: bigint;
  advanceRecovered: bigint;
  retentionWithheld: bigint;
  previousCertificateId: string | null;
  previousCertified: Map<string, { qty: string | null; bp: number | null; value: bigint }>;
  paSequence: number;
  pcSequence: number;
  invSequence: number;
  audits: AuditSeed[];
}

interface FlowPeriodConfig {
  sequence: number;
  label: string;
  startDate: string;
  endDate: string;
  cutoffDate: string;
  periodStatus: 'OPEN' | 'CLOSED';
  createdAt: string;
  updatedAt: string;
  closedAt?: string;
  measurementCreatedAt: string;
  measurementUpdatedAt: string;
  measurementConfirmedAt: string;
  measurementNote: string;
  pctOf: (factor: number) => number;
  applicationStatus: 'CERTIFIED' | 'OWNER_REVIEW';
  applicationCreatedAt: string;
  applicationUpdatedAt: string;
  submittedAt: string;
  adjustments?: {
    category: 'CORRECTION' | 'PENALTY' | 'OTHER';
    description: string;
    amount: bigint;
    affectsInvoiceDpp: boolean;
  }[];
  pmDecidedAt: string;
  finDecidedAt: string;
  certificate?: {
    issueDate: string;
    certifiedAt: string;
    createdAt: string;
  };
}

interface FlowPeriodResult {
  periodId: string;
  measurementId: string;
  applicationId: string;
  revisionId: string;
  certificateId: string | null;
  certificateNetPayable: bigint | null;
}

async function seedFlowPeriod(
  tx: Prisma.TransactionClient,
  ctx: FlowContractContext,
  cfg: FlowPeriodConfig,
): Promise<FlowPeriodResult> {
  const seq = cfg.sequence;
  const periodId = seedUuid(`period-${ctx.key}-${seq}`);
  const measurementId = seedUuid(`measurement-${ctx.key}-${seq}`);
  const applicationId = seedUuid(`application-${ctx.key}-${seq}`);
  const revisionId = seedUuid(`application-revision-${ctx.key}-${seq}`);
  const applicationNumber = `PA-${ctx.contractNumber}-${ctx.paSequence}`;
  ctx.paSequence += 1;

  await tx.billingPeriod.create({
    data: {
      id: periodId,
      contractId: ctx.contractId,
      sequence: seq,
      label: cfg.label,
      startDate: dateOnly(cfg.startDate),
      endDate: dateOnly(cfg.endDate),
      cutoffDate: dateOnly(cfg.cutoffDate),
      status: cfg.periodStatus,
      closedAt: cfg.closedAt ? ts(cfg.closedAt) : null,
      closedByUserId: cfg.closedAt ? ctx.financeId : null,
      createdByUserId: ctx.financeId,
      createdAt: ts(cfg.createdAt),
      updatedAt: ts(cfg.updatedAt),
    },
  });

  const lines = progressLines(ctx.items, cfg.pctOf);
  await tx.progressMeasurement.create({
    data: {
      id: measurementId,
      contractId: ctx.contractId,
      periodId,
      revisionNo: 1,
      contractVersionId: ctx.contractVersionId,
      status: 'CONFIRMED',
      note: cfg.measurementNote,
      enteredByUserId: ctx.qsId,
      confirmedByUserId: ctx.pmId,
      confirmedAt: ts(cfg.measurementConfirmedAt),
      createdAt: ts(cfg.measurementCreatedAt),
      updatedAt: ts(cfg.measurementUpdatedAt),
    },
  });
  await tx.progressMeasurementLine.createMany({
    data: lines.map((line) => ({
      id: seedUuid(`measurement-line-${ctx.key}-${seq}-${line.item.code}`),
      measurementId,
      sovItemId: line.item.id,
      cumQty: line.cumQty === null ? null : new Prisma.Decimal(line.cumQty),
      cumPercentBp: line.cumBp,
      earnedCumValue: line.earned,
      sortOrder: line.item.sortOrder,
    })),
  });

  const isCertified = cfg.applicationStatus === 'CERTIFIED';
  const certifiedLinesPayload = lines.map((line) => ({
    sovItemId: line.item.id,
    certifiedCumQty: line.cumQty,
    certifiedCumBp: line.cumBp,
    certifiedCumValue: Number(line.earned),
    note: null,
  }));
  await tx.paymentApplication.create({
    data: {
      id: applicationId,
      contractId: ctx.contractId,
      periodId,
      number: applicationNumber,
      kind: 'PROGRESS',
      status: cfg.applicationStatus,
      currentRevisionId: revisionId,
      currentRevisionNo: 1,
      createdByUserId: ctx.qsId,
      createdAt: ts(cfg.applicationCreatedAt),
      updatedAt: ts(cfg.applicationUpdatedAt),
      submittedAt: ts(cfg.submittedAt),
      certifiedAt: isCertified && cfg.certificate ? ts(cfg.certificate.certifiedAt) : null,
      certifiedByUserId: isCertified ? ctx.ownerReviewerId : null,
      ownerDecision: isCertified ? 'CERTIFY' : null,
      ownerDecisionComment: isCertified ? 'Disetujui sesuai opname bersama' : null,
      ownerDecidedAt: isCertified && cfg.certificate ? ts(cfg.certificate.certifiedAt) : null,
      ownerDecidedByUserId: isCertified ? ctx.ownerReviewerId : null,
      certifiedLines: isCertified
        ? (certifiedLinesPayload as unknown as Prisma.InputJsonArray)
        : undefined,
    },
  });
  await tx.paymentApplicationRevision.create({
    data: {
      id: revisionId,
      applicationId,
      revisionNo: 1,
      contractVersionId: ctx.contractVersionId,
      measurementId,
      changeReason: null,
      staleFlags: [],
      createdByUserId: ctx.qsId,
      createdAt: ts(cfg.applicationCreatedAt),
    },
  });
  const previousByItem = ctx.previousCertified;
  await tx.applicationLine.createMany({
    data: lines.map((line) => {
      const prev = previousByItem.get(line.item.id) ?? {
        qty: line.item.measurementMode === 'QUANTITY' ? '0.0000' : null,
        bp: line.item.measurementMode === 'WEIGHT' ? 0 : null,
        value: 0n,
      };
      return {
        id: seedUuid(`application-line-${ctx.key}-${seq}-${line.item.code}`),
        revisionId,
        sovItemId: line.item.id,
        claimedCumQty: line.cumQty === null ? null : new Prisma.Decimal(line.cumQty),
        claimedCumBp: line.cumBp,
        claimedCumValue: line.earned,
        prevCertifiedCumQty: prev.qty === null ? null : new Prisma.Decimal(prev.qty),
        prevCertifiedCumBp: prev.bp,
        prevCertifiedCumValue: prev.value,
        sortOrder: line.item.sortOrder,
      };
    }),
  });
  const adjustments = cfg.adjustments ?? [];
  if (adjustments.length > 0) {
    await tx.applicationAdjustment.createMany({
      data: adjustments.map((adjustment, index) => ({
        id: seedUuid(`application-adjustment-${ctx.key}-${seq}-${index}`),
        revisionId,
        category: adjustment.category,
        description: adjustment.description,
        amount: adjustment.amount,
        affectsInvoiceDpp: adjustment.affectsInvoiceDpp,
        referenceCertificateId: null,
        metadata: undefined,
        sortOrder: index,
      })),
    });
  }

  const approvalRequestId = seedUuid(`approval-request-${ctx.key}-${seq}`);
  await tx.approvalRequest.create({
    data: {
      id: approvalRequestId,
      organizationId: ctx.contractorOrgId,
      entityType: 'PAYMENT_APPLICATION',
      entityId: applicationId,
      status: 'APPROVED',
      currentStepNo: 2,
      revisionNo: 1,
      createdAt: ts(cfg.submittedAt),
      closedAt: ts(cfg.finDecidedAt),
      steps: {
        create: [
          {
            id: seedUuid(`approval-step-${ctx.key}-${seq}-1`),
            stepNo: 1,
            requiredRole: 'PROJECT_MANAGER',
            status: 'APPROVED',
            decidedByUserId: ctx.pmId,
            decidedAt: ts(cfg.pmDecidedAt),
            comment: null,
          },
          {
            id: seedUuid(`approval-step-${ctx.key}-${seq}-2`),
            stepNo: 2,
            requiredRole: 'FINANCE_AR',
            status: 'APPROVED',
            decidedByUserId: ctx.financeId,
            decidedAt: ts(cfg.finDecidedAt),
            comment: null,
          },
        ],
      },
    },
  });

  ctx.audits.push(
    {
      occurredAt: ts(cfg.submittedAt),
      organizationId: ctx.contractorOrgId,
      actorUserId: ctx.qsId,
      actorOrgId: ctx.contractorOrgId,
      actorRoles: ctx.contractorRoles,
      entityType: 'PaymentApplication',
      entityId: applicationId,
      action: 'payment_application.submitted',
      summary: `Pengajuan ${applicationNumber} revisi 1 disubmit ke approval internal`,
      metadata: { contractId: ctx.contractId, periodId, revisionNo: 1 },
    },
    {
      occurredAt: ts(cfg.finDecidedAt),
      organizationId: ctx.contractorOrgId,
      actorUserId: ctx.financeId,
      actorOrgId: ctx.contractorOrgId,
      actorRoles: ctx.contractorRoles,
      entityType: 'PaymentApplication',
      entityId: applicationId,
      action: 'payment_application.internal_approved',
      summary: `Pengajuan ${applicationNumber} lolos approval internal dan menunggu review owner`,
      metadata: { contractId: ctx.contractId, periodId, revisionNo: 1 },
    },
  );

  if (!isCertified || !cfg.certificate) {
    return {
      periodId,
      measurementId,
      applicationId,
      revisionId,
      certificateId: null,
      certificateNetPayable: null,
    };
  }

  const issueDate = dateOnly(cfg.certificate.issueDate);
  const issueDateOnly = cfg.certificate.issueDate;
  const dueDate = addDays(issueDate, ctx.policy.paymentTermsDays);
  const engineAdjustments: AdjustmentInput[] = adjustments.map((adjustment) => ({
    category: adjustment.category,
    description: adjustment.description,
    amount: adjustment.amount,
    affectsInvoiceDpp: adjustment.affectsInvoiceDpp,
  }));
  const computation = computeProgressCertificate({
    contractSum: ctx.contractSum,
    policy: ctx.policy,
    certifiedLines: lines.map((line) => ({
      itemId: line.item.id,
      previousCertifiedCumValue: previousByItem.get(line.item.id)?.value ?? 0n,
      certifiedCumValue: line.earned,
    })),
    ledger: {
      advanceAmount: ctx.advanceAmount,
      advanceRecoveredTotal: ctx.advanceRecovered,
      retentionWithheldTotal: ctx.retentionWithheld,
      retentionCapBasisContractSum: ctx.contractSum,
    },
    adjustments: engineAdjustments,
    taxRuleSet: ctx.taxRuleSet,
  });

  const certificateId = seedUuid(`certificate-${ctx.key}-${seq}`);
  const certificateNo = `PC-${ctx.contractNumber}-${ctx.pcSequence}`;
  const invoiceNo = `INV-${ctx.contractNumber}-${ctx.invSequence}`;
  ctx.pcSequence += 1;
  ctx.invSequence += 1;
  const snapshotObject = {
    engine: jsonBigInt(computation),
    adjustments: adjustments.map((adjustment) => ({
      category: adjustment.category,
      description: adjustment.description,
      amount: adjustment.amount.toString(),
      affectsInvoiceDpp: adjustment.affectsInvoiceDpp,
      referenceCertificateId: null,
      metadata: null,
    })),
    certifiedLines: lines.map((line) => ({
      sovItemId: line.item.id,
      certifiedCumQty: line.cumQty,
      certifiedCumBp: line.cumBp,
      certifiedCumValue: line.earned.toString(),
      note: null,
    })),
    policyPresetCode: ctx.policy.presetCode,
    issueDate: issueDateOnly,
  };

  await tx.paymentCertificate.create({
    data: {
      id: certificateId,
      contractId: ctx.contractId,
      contractVersionId: ctx.contractVersionId,
      periodId,
      applicationId,
      applicationRevisionId: revisionId,
      previousCertificateId: ctx.previousCertificateId,
      kind: 'PROGRESS',
      certificateNo,
      invoiceNo,
      issueDate,
      dueDate,
      certifiedByUserId: ctx.ownerReviewerId,
      currentWorkValue: computation.currentWorkValue,
      advanceRecovery: computation.advanceRecovery,
      retentionWithheld: computation.retentionWithheld,
      retentionCapBasisContractSum: computation.retentionCapBasisContractSum,
      retentionCapAmount: computation.retentionCapAmount,
      adjustmentsInDpp: computation.adjustmentsInDpp,
      invoiceDpp: computation.invoiceDpp,
      ppnBase: computation.ppnBase,
      ppnAmount: computation.ppnAmount,
      pphBase: computation.pphBase,
      pphAmount: computation.pphAmount,
      ppnChargedToOwner: computation.ppnChargedToOwner,
      pphDeducted: computation.pphDeducted,
      adjustmentsPostTax: computation.adjustmentsPostTax,
      netPayable: computation.netPayable,
      taxRuleSetId: ctx.taxRuleSet.id,
      ppnRateBp: computation.ppnRateBp,
      ppnDppFactorNum: computation.ppnDppFactorNum,
      ppnDppFactorDen: computation.ppnDppFactorDen,
      pphCategory: computation.pphCategory,
      pphRateBp: computation.pphRateBp,
      snapshot: jsonBigInt(snapshotObject) as Prisma.InputJsonObject,
      createdAt: ts(cfg.certificate.createdAt),
    },
  });
  await tx.certificateLine.createMany({
    data: lines.map((line) => {
      const prev = previousByItem.get(line.item.id) ?? {
        qty: line.item.measurementMode === 'QUANTITY' ? '0.0000' : null,
        bp: line.item.measurementMode === 'WEIGHT' ? 0 : null,
        value: 0n,
      };
      return {
        id: seedUuid(`certificate-line-${ctx.key}-${seq}-${line.item.code}`),
        certificateId,
        sovItemId: line.item.id,
        prevCertifiedCumQty: prev.qty === null ? null : new Prisma.Decimal(prev.qty),
        prevCertifiedCumBp: prev.bp,
        prevCertifiedCumValue: prev.value,
        certifiedCumQty: line.cumQty === null ? null : new Prisma.Decimal(line.cumQty),
        certifiedCumBp: line.cumBp,
        certifiedCumValue: line.earned,
        currentValue: line.earned - prev.value,
        note: null,
      };
    }),
  });
  if (computation.advanceRecovery > 0n) {
    await tx.advanceLedgerEntry.create({
      data: {
        id: seedUuid(`advance-recovery-${ctx.key}-${seq}`),
        contractId: ctx.contractId,
        entryType: 'RECOVERED',
        amount: computation.advanceRecovery,
        certificateId,
        occurredAt: issueDate,
        createdByUserId: ctx.ownerReviewerId,
      },
    });
  }
  if (computation.retentionWithheld > 0n) {
    await tx.retentionLedgerEntry.create({
      data: {
        id: seedUuid(`retention-withheld-${ctx.key}-${seq}`),
        contractId: ctx.contractId,
        entryType: 'WITHHELD',
        amount: computation.retentionWithheld,
        certificateId,
        occurredAt: issueDate,
        createdByUserId: ctx.ownerReviewerId,
      },
    });
  }

  ctx.audits.push(
    {
      occurredAt: ts(cfg.certificate.certifiedAt),
      organizationId: ctx.contractorOrgId,
      actorUserId: ctx.ownerReviewerId,
      actorOrgId: ctx.ownerOrgId,
      actorRoles: ctx.ownerReviewerRoles,
      entityType: 'PaymentApplication',
      entityId: applicationId,
      action: 'payment_application.owner_certified',
      summary: `Owner menyertifikasi pengajuan ${applicationNumber}`,
      metadata: {
        contractId: ctx.contractId,
        periodId,
        revisionNo: 1,
        certificateId,
        certificateNo,
        invoiceNo,
      },
    },
    {
      occurredAt: ts(cfg.certificate.createdAt),
      organizationId: ctx.contractorOrgId,
      actorUserId: ctx.ownerReviewerId,
      actorOrgId: ctx.ownerOrgId,
      actorRoles: ctx.ownerReviewerRoles,
      entityType: 'PaymentCertificate',
      entityId: certificateId,
      action: 'certificate.issued',
      summary: `Sertifikat ${certificateNo} / invoice ${invoiceNo} diterbitkan`,
      metadata: {
        contractId: ctx.contractId,
        applicationId,
        certificateNo,
        invoiceNo,
        issueDate: issueDateOnly,
        dueDate: dueDate.toISOString().slice(0, 10),
      },
    },
  );

  ctx.previousCertificateId = certificateId;
  ctx.advanceRecovered += computation.advanceRecovery;
  ctx.retentionWithheld += computation.retentionWithheld;
  for (const line of lines) {
    ctx.previousCertified.set(line.item.id, {
      qty: line.cumQty,
      bp: line.cumBp,
      value: line.earned,
    });
  }

  return {
    periodId,
    measurementId,
    applicationId,
    revisionId,
    certificateId,
    certificateNetPayable: computation.netPayable,
  };
}

async function seedData(tx: Prisma.TransactionClient): Promise<void> {
  const ids = {
    contractorOrg: seedUuid('org-contractor'),
    ownerOrgPrivate: seedUuid('org-owner-private'),
    ownerOrgGovernment: seedUuid('org-owner-government'),
    admin: seedUuid('user-admin'),
    qs: seedUuid('user-qs'),
    pm: seedUuid('user-pm'),
    finance: seedUuid('user-finance'),
    ownerReviewerPrivate: seedUuid('user-owner-reviewer-private'),
    ownerViewerPrivate: seedUuid('user-owner-viewer-private'),
    ownerReviewerGovernment: seedUuid('user-owner-reviewer-government'),
    ownerViewerGovernment: seedUuid('user-owner-viewer-government'),
    projectPrivate: seedUuid('project-private'),
    projectGovernment: seedUuid('project-government'),
    contractPrivate: seedUuid('contract-private'),
    contractGovernment: seedUuid('contract-government'),
    versionPrivate: seedUuid('contract-version-private-0'),
    versionGovernment: seedUuid('contract-version-government-0'),
    taxRuleSet: seedUuid('tax-rule-set-2026'),
  };
  const CONTRACTOR_ROLES: OrgRole[] = [
    'CONTRACTOR_ADMIN',
    'QS_ENGINEER',
    'PROJECT_MANAGER',
    'FINANCE_AR',
  ];
  const OWNER_REVIEWER_ROLES: OrgRole[] = ['OWNER_REVIEWER'];

  if (PRIVATE_ITEMS.reduce((sum, item) => sum + item.amount, 0n) !== PRIVATE_CONTRACT_SUM) {
    throw new Error('Total item SOV swasta tidak sesuai nilai kontrak');
  }
  if (GOVERNMENT_ITEMS.reduce((sum, item) => sum + item.amount, 0n) !== GOVERNMENT_CONTRACT_SUM) {
    throw new Error('Total item SOV pemerintah tidak sesuai nilai kontrak');
  }

  const taxRuleSet: TaxRuleSet = { id: ids.taxRuleSet, ...TAX_RULE_SET_SEED_2026 };
  await tx.taxRuleSet.create({
    data: {
      id: taxRuleSet.id,
      code: taxRuleSet.code,
      name: taxRuleSet.name,
      effectiveFrom: taxRuleSet.effectiveFrom,
      effectiveTo: taxRuleSet.effectiveTo,
      ppnRateBp: taxRuleSet.ppnRateBp,
      ppnDppFactorNum: taxRuleSet.ppnDppFactorNum,
      ppnDppFactorDen: taxRuleSet.ppnDppFactorDen,
      pphRatesBp: taxRuleSet.pphRatesBp as unknown as Prisma.InputJsonObject,
      notes: taxRuleSet.notes,
      sourceUrl: taxRuleSet.sourceUrl,
      createdByUserId: null,
      createdAt: ts('2026-01-01T00:00:00.000Z'),
      updatedAt: ts('2026-01-01T00:00:00.000Z'),
    },
  });

  await tx.organization.createMany({
    data: [
      {
        id: ids.contractorOrg,
        type: 'CONTRACTOR',
        name: 'PT Situpay Konstruksi (sintetis)',
        address: 'Jl. Contoh Sintetis No. 1, Jakarta',
        taxId: '01.234.567.8-901.000',
        createdAt: ts('2026-01-02T01:00:00.000Z'),
        updatedAt: ts('2026-01-02T01:00:00.000Z'),
      },
      {
        id: ids.ownerOrgPrivate,
        type: 'OWNER',
        name: 'PT Klien Swasta Nusantara (sintetis)',
        address: 'Jl. Klien Sintetis No. 2, Bandung',
        taxId: '02.345.678.9-012.000',
        createdAt: ts('2026-01-02T01:05:00.000Z'),
        updatedAt: ts('2026-01-02T01:05:00.000Z'),
      },
      {
        id: ids.ownerOrgGovernment,
        type: 'OWNER',
        name: 'Kementerian Pekerjaan Sintetis',
        address: 'Jl. Pemerintah Sintetis No. 3, Jakarta',
        taxId: '00.000.000.0-000.000',
        createdAt: ts('2026-01-02T01:10:00.000Z'),
        updatedAt: ts('2026-01-02T01:10:00.000Z'),
      },
    ],
  });

  const users = [
    {
      id: ids.admin,
      email: 'admin@situpay.test',
      name: 'Admin Kontraktor',
      org: ids.contractorOrg,
      roles: ['CONTRACTOR_ADMIN'] as OrgRole[],
    },
    {
      id: ids.qs,
      email: 'qs@situpay.test',
      name: 'Quantity Surveyor',
      org: ids.contractorOrg,
      roles: ['QS_ENGINEER'] as OrgRole[],
    },
    {
      id: ids.pm,
      email: 'pm@situpay.test',
      name: 'Project Manager',
      org: ids.contractorOrg,
      roles: ['PROJECT_MANAGER'] as OrgRole[],
    },
    {
      id: ids.finance,
      email: 'finance@situpay.test',
      name: 'Finance AR',
      org: ids.contractorOrg,
      roles: ['FINANCE_AR'] as OrgRole[],
    },
    {
      id: ids.ownerReviewerPrivate,
      email: 'owner.reviewer@klien.test',
      name: 'Reviewer Klien Swasta',
      org: ids.ownerOrgPrivate,
      roles: ['OWNER_REVIEWER'] as OrgRole[],
    },
    {
      id: ids.ownerViewerPrivate,
      email: 'owner.viewer@klien.test',
      name: 'Viewer Klien Swasta',
      org: ids.ownerOrgPrivate,
      roles: ['OWNER_VIEWER'] as OrgRole[],
    },
    {
      id: ids.ownerReviewerGovernment,
      email: 'owner.reviewer@pemerintah.test',
      name: 'Reviewer Pemerintah',
      org: ids.ownerOrgGovernment,
      roles: ['OWNER_REVIEWER'] as OrgRole[],
    },
    {
      id: ids.ownerViewerGovernment,
      email: 'owner.viewer@pemerintah.test',
      name: 'Viewer Pemerintah',
      org: ids.ownerOrgGovernment,
      roles: ['OWNER_VIEWER'] as OrgRole[],
    },
  ];
  let userIndex = 0;
  for (const user of users) {
    userIndex += 1;
    const createdAt = ts(`2026-01-02T02:00:${String(userIndex).padStart(2, '0')}.000Z`);
    await tx.user.create({
      data: {
        id: user.id,
        email: user.email,
        passwordHash: DEMO_PASSWORD_HASH,
        name: user.name,
        isActive: true,
        createdAt,
        updatedAt: createdAt,
        memberships: {
          create: {
            id: seedUuid(`membership-${user.email}`),
            organizationId: user.org,
            createdAt,
            roles: { create: user.roles.map((role) => ({ role })) },
          },
        },
      },
    });
  }

  await tx.project.createMany({
    data: [
      {
        id: ids.projectPrivate,
        contractorOrgId: ids.contractorOrg,
        ownerOrgId: ids.ownerOrgPrivate,
        code: 'PRJ-SWASTA-01',
        name: 'Pembangunan Gedung Perkantoran Sintetis',
        location: 'Jakarta Selatan (sintetis)',
        status: 'ACTIVE',
        createdAt: ts('2026-01-03T01:00:00.000Z'),
        updatedAt: ts('2026-01-03T01:00:00.000Z'),
      },
      {
        id: ids.projectGovernment,
        contractorOrgId: ids.contractorOrg,
        ownerOrgId: ids.ownerOrgGovernment,
        code: 'PRJ-PEMERINTAH-01',
        name: 'Rehabilitasi Jembatan Sungai Sintetis',
        location: 'Jawa Barat (sintetis)',
        status: 'ACTIVE',
        createdAt: ts('2026-01-03T01:30:00.000Z'),
        updatedAt: ts('2026-01-03T01:30:00.000Z'),
      },
    ],
  });
  await tx.projectOwnerAccess.createMany({
    data: [
      {
        projectId: ids.projectPrivate,
        userId: ids.ownerReviewerPrivate,
        invitationId: null,
        createdAt: ts('2026-01-04T01:00:00.000Z'),
      },
      {
        projectId: ids.projectPrivate,
        userId: ids.ownerViewerPrivate,
        invitationId: null,
        createdAt: ts('2026-01-04T01:05:00.000Z'),
      },
      {
        projectId: ids.projectGovernment,
        userId: ids.ownerReviewerGovernment,
        invitationId: null,
        createdAt: ts('2026-01-04T01:10:00.000Z'),
      },
      {
        projectId: ids.projectGovernment,
        userId: ids.ownerViewerGovernment,
        invitationId: null,
        createdAt: ts('2026-01-04T01:15:00.000Z'),
      },
    ],
  });

  const audits: AuditSeed[] = [];

  const createContractBundle = async (input: {
    key: 'private' | 'government';
    projectId: string;
    contractId: string;
    versionId: string;
    number: string;
    title: string;
    contractSum: bigint;
    policy: ContractPolicy;
    items: ItemDef[];
    createdIso: string;
    activatedIso: string;
    startDate: string;
    plannedCompletionDate: string;
    defectLiabilityMonths: number;
    advanceAmount: bigint;
  }): Promise<SeededItem[]> => {
    await tx.contract.create({
      data: {
        id: input.contractId,
        projectId: input.projectId,
        contractorOrgId: ids.contractorOrg,
        number: input.number,
        title: input.title,
        status: 'ACTIVE',
        baselineContractSum: input.contractSum,
        currentVersionId: input.versionId,
        currentVersionNo: 0,
        startDate: dateOnly(input.startDate),
        plannedCompletionDate: dateOnly(input.plannedCompletionDate),
        defectLiabilityMonths: input.defectLiabilityMonths,
        activatedAt: ts(input.activatedIso),
        activatedByUserId: ids.admin,
        createdAt: ts(input.createdIso),
        updatedAt: ts(input.activatedIso),
      },
    });
    await tx.contractVersion.create({
      data: {
        id: input.versionId,
        contractId: input.contractId,
        versionNo: 0,
        contractSum: input.contractSum,
        policy: input.policy as unknown as Prisma.InputJsonObject,
        sourceChangeOrderId: null,
        effectiveDate: dateOnly(input.startDate),
        createdAt: ts(input.createdIso),
        approvedAt: ts(input.activatedIso),
      },
    });
    const items: SeededItem[] = input.items.map((item, index) => ({
      ...item,
      id: seedUuid(`sov-${input.key}-${item.code}`),
      sortOrder: index,
    }));
    await tx.sovItem.createMany({
      data: items.map((item) => ({
        id: item.id,
        contractId: input.contractId,
        code: item.code,
        description: item.description,
        category: item.category,
        measurementMode: item.measurementMode,
        unit: item.unit,
        quantity: item.quantity === null ? null : new Prisma.Decimal(`${item.quantity}.0000`),
        unitRate: item.unitRate === null ? null : new Prisma.Decimal(`${item.unitRate}.00`),
        amount: item.amount,
        addedInVersionNo: 0,
        sourceChangeOrderId: null,
        sortOrder: item.sortOrder,
        createdAt: ts(input.createdIso),
      })),
    });
    if (input.advanceAmount > 0n) {
      await tx.advanceLedgerEntry.create({
        data: {
          id: seedUuid(`advance-established-${input.key}`),
          contractId: input.contractId,
          entryType: 'ESTABLISHED',
          amount: input.advanceAmount,
          certificateId: null,
          occurredAt: ts(input.activatedIso),
          createdByUserId: ids.admin,
        },
      });
    }
    audits.push({
      occurredAt: ts(input.activatedIso),
      organizationId: ids.contractorOrg,
      actorUserId: ids.admin,
      actorOrgId: ids.contractorOrg,
      actorRoles: ['CONTRACTOR_ADMIN'],
      entityType: 'Contract',
      entityId: input.contractId,
      action: 'contract.activated',
      summary: `Kontrak ${input.number} diaktivasi`,
      metadata: {
        contractId: input.contractId,
        advanceAmount: input.advanceAmount.toString(),
        versionNo: 0,
      },
    });
    return items;
  };

  const privateAdvance = 10_000_000_000n; // 20% x 50 miliar
  const privateItems = await createContractBundle({
    key: 'private',
    projectId: ids.projectPrivate,
    contractId: ids.contractPrivate,
    versionId: ids.versionPrivate,
    number: 'KTR-SWASTA-01',
    title: 'Pembangunan Gedung Perkantoran Sintetis',
    contractSum: PRIVATE_CONTRACT_SUM,
    policy: PRIVATE_DEFAULT_POLICY,
    items: PRIVATE_ITEMS,
    createdIso: '2026-01-05T01:00:00.000Z',
    activatedIso: '2026-01-10T02:00:00.000Z',
    startDate: '2026-01-10',
    plannedCompletionDate: '2027-06-30',
    defectLiabilityMonths: 12,
    advanceAmount: privateAdvance,
  });

  const governmentAdvance = weightedValueToRupiah(GOVERNMENT_CONTRACT_SUM, 1500);
  const governmentItems = await createContractBundle({
    key: 'government',
    projectId: ids.projectGovernment,
    contractId: ids.contractGovernment,
    versionId: ids.versionGovernment,
    number: 'KTR-PEMERINTAH-01',
    title: 'Rehabilitasi Jembatan Sungai Sintetis',
    contractSum: GOVERNMENT_CONTRACT_SUM,
    policy: GOVERNMENT_SEED_POLICY,
    items: GOVERNMENT_ITEMS,
    createdIso: '2026-01-12T01:00:00.000Z',
    activatedIso: '2026-01-20T02:00:00.000Z',
    startDate: '2026-01-20',
    plannedCompletionDate: '2026-12-31',
    defectLiabilityMonths: 12,
    advanceAmount: governmentAdvance,
  });

  await tx.numberSequence.createMany({
    data: [
      { contractId: ids.contractPrivate, series: 'PA', nextValue: 4 },
      { contractId: ids.contractPrivate, series: 'PC', nextValue: 3 },
      { contractId: ids.contractPrivate, series: 'INV', nextValue: 3 },
      { contractId: ids.contractGovernment, series: 'PA', nextValue: 2 },
      { contractId: ids.contractGovernment, series: 'PC', nextValue: 2 },
      { contractId: ids.contractGovernment, series: 'INV', nextValue: 2 },
    ],
  });

  const privateCtx: FlowContractContext = {
    key: 'private',
    contractId: ids.contractPrivate,
    contractVersionId: ids.versionPrivate,
    contractNumber: 'KTR-SWASTA-01',
    contractorOrgId: ids.contractorOrg,
    ownerOrgId: ids.ownerOrgPrivate,
    adminId: ids.admin,
    qsId: ids.qs,
    pmId: ids.pm,
    financeId: ids.finance,
    ownerReviewerId: ids.ownerReviewerPrivate,
    ownerReviewerRoles: OWNER_REVIEWER_ROLES,
    contractorRoles: CONTRACTOR_ROLES,
    contractSum: PRIVATE_CONTRACT_SUM,
    policy: PRIVATE_DEFAULT_POLICY,
    taxRuleSet,
    items: privateItems,
    advanceAmount: privateAdvance,
    advanceRecovered: 0n,
    retentionWithheld: 0n,
    previousCertificateId: null,
    previousCertified: new Map(),
    paSequence: 1,
    pcSequence: 1,
    invSequence: 1,
    audits,
  };

  const privatePeriod1 = await seedFlowPeriod(tx, privateCtx, {
    sequence: 1,
    label: 'Termin 1 — Januari 2026',
    startDate: '2026-01-01',
    endDate: '2026-01-31',
    cutoffDate: '2026-01-31',
    periodStatus: 'CLOSED',
    createdAt: '2026-01-15T01:00:00.000Z',
    updatedAt: '2026-02-10T03:00:00.000Z',
    closedAt: '2026-02-10T03:00:00.000Z',
    measurementCreatedAt: '2026-01-20T02:00:00.000Z',
    measurementUpdatedAt: '2026-01-28T04:00:00.000Z',
    measurementConfirmedAt: '2026-01-28T04:00:00.000Z',
    measurementNote: 'Opname bersama periode 1 (sintetis)',
    pctOf: (factor) => Math.round(factor * 0.35),
    applicationStatus: 'CERTIFIED',
    applicationCreatedAt: '2026-01-29T02:00:00.000Z',
    applicationUpdatedAt: '2026-02-05T03:00:00.000Z',
    submittedAt: '2026-01-30T02:00:00.000Z',
    pmDecidedAt: '2026-02-01T02:00:00.000Z',
    finDecidedAt: '2026-02-03T02:00:00.000Z',
    certificate: {
      issueDate: '2026-02-05',
      certifiedAt: '2026-02-05T03:00:00.000Z',
      createdAt: '2026-02-05T03:00:00.000Z',
    },
  });
  await seedFlowPeriod(tx, privateCtx, {
    sequence: 2,
    label: 'Termin 2 — Februari 2026',
    startDate: '2026-02-01',
    endDate: '2026-02-28',
    cutoffDate: '2026-02-28',
    periodStatus: 'CLOSED',
    createdAt: '2026-02-01T01:00:00.000Z',
    updatedAt: '2026-03-10T03:00:00.000Z',
    closedAt: '2026-03-10T03:00:00.000Z',
    measurementCreatedAt: '2026-02-20T02:00:00.000Z',
    measurementUpdatedAt: '2026-02-26T04:00:00.000Z',
    measurementConfirmedAt: '2026-02-26T04:00:00.000Z',
    measurementNote: 'Opname bersama periode 2 (sintetis)',
    pctOf: (factor) => Math.round(factor * 0.7),
    applicationStatus: 'CERTIFIED',
    applicationCreatedAt: '2026-02-27T02:00:00.000Z',
    applicationUpdatedAt: '2026-03-05T03:00:00.000Z',
    submittedAt: '2026-02-28T02:00:00.000Z',
    pmDecidedAt: '2026-03-01T02:00:00.000Z',
    finDecidedAt: '2026-03-02T02:00:00.000Z',
    adjustments: [
      {
        category: 'PENALTY',
        description: 'Denda keterlambatan dokumen (sintetis)',
        amount: -1_500_000n,
        affectsInvoiceDpp: false,
      },
    ],
    certificate: {
      issueDate: '2026-03-05',
      certifiedAt: '2026-03-05T03:00:00.000Z',
      createdAt: '2026-03-05T03:00:00.000Z',
    },
  });
  const privatePeriod3 = await seedFlowPeriod(tx, privateCtx, {
    sequence: 3,
    label: 'Termin 3 — Maret 2026',
    startDate: '2026-03-01',
    endDate: '2026-03-31',
    cutoffDate: '2026-03-31',
    periodStatus: 'OPEN',
    createdAt: '2026-03-01T01:00:00.000Z',
    updatedAt: '2026-03-28T05:00:00.000Z',
    measurementCreatedAt: '2026-03-18T02:00:00.000Z',
    measurementUpdatedAt: '2026-03-25T04:00:00.000Z',
    measurementConfirmedAt: '2026-03-25T04:00:00.000Z',
    measurementNote: 'Opname bersama periode 3 (sintetis)',
    pctOf: (factor) => Math.round(factor * 0.85),
    applicationStatus: 'OWNER_REVIEW',
    applicationCreatedAt: '2026-03-26T02:00:00.000Z',
    applicationUpdatedAt: '2026-03-28T05:00:00.000Z',
    submittedAt: '2026-03-27T02:00:00.000Z',
    pmDecidedAt: '2026-03-27T04:00:00.000Z',
    finDecidedAt: '2026-03-28T05:00:00.000Z',
  });

  if (privatePeriod1.certificateId && privatePeriod1.certificateNetPayable) {
    const paymentId = seedUuid('payment-private-1');
    const paymentAmount = privatePeriod1.certificateNetPayable;
    await tx.payment.create({
      data: {
        id: paymentId,
        contractId: ids.contractPrivate,
        amount: paymentAmount,
        paidAt: dateOnly('2026-03-02'),
        reference: 'TRF/2026/0001',
        method: 'BANK_TRANSFER',
        note: 'Pelunasan sertifikat termin 1 (sintetis)',
        status: 'ACTIVE',
        recordedByUserId: ids.finance,
        createdAt: ts('2026-03-02T05:00:00.000Z'),
      },
    });
    await tx.paymentAllocation.create({
      data: {
        id: seedUuid('payment-allocation-private-1'),
        paymentId,
        certificateId: privatePeriod1.certificateId,
        direction: 'ALLOCATE',
        amount: paymentAmount,
        reversesAllocationId: null,
        reversalReason: null,
        allocatedByUserId: ids.finance,
        allocatedAt: ts('2026-03-02T05:05:00.000Z'),
      },
    });
    audits.push({
      occurredAt: ts('2026-03-02T05:00:00.000Z'),
      organizationId: ids.contractorOrg,
      actorUserId: ids.finance,
      actorOrgId: ids.contractorOrg,
      actorRoles: ['FINANCE_AR'],
      entityType: 'Payment',
      entityId: paymentId,
      action: 'payment.recorded',
      summary: `Pembayaran TRF/2026/0001 sebesar ${paymentAmount.toString()} dicatat`,
      metadata: {
        contractId: ids.contractPrivate,
        paymentId,
        reference: 'TRF/2026/0001',
        amount: paymentAmount.toString(),
      },
    });
  }

  const governmentCtx: FlowContractContext = {
    key: 'government',
    contractId: ids.contractGovernment,
    contractVersionId: ids.versionGovernment,
    contractNumber: 'KTR-PEMERINTAH-01',
    contractorOrgId: ids.contractorOrg,
    ownerOrgId: ids.ownerOrgGovernment,
    adminId: ids.admin,
    qsId: ids.qs,
    pmId: ids.pm,
    financeId: ids.finance,
    ownerReviewerId: ids.ownerReviewerGovernment,
    ownerReviewerRoles: OWNER_REVIEWER_ROLES,
    contractorRoles: CONTRACTOR_ROLES,
    contractSum: GOVERNMENT_CONTRACT_SUM,
    policy: GOVERNMENT_SEED_POLICY,
    taxRuleSet,
    items: governmentItems,
    advanceAmount: governmentAdvance,
    advanceRecovered: 0n,
    retentionWithheld: 0n,
    previousCertificateId: null,
    previousCertified: new Map(),
    paSequence: 1,
    pcSequence: 1,
    invSequence: 1,
    audits,
  };
  await seedFlowPeriod(tx, governmentCtx, {
    sequence: 1,
    label: 'Termin 1 — Januari 2026',
    startDate: '2026-01-01',
    endDate: '2026-01-31',
    cutoffDate: '2026-01-31',
    periodStatus: 'CLOSED',
    createdAt: '2026-01-20T02:00:00.000Z',
    updatedAt: '2026-03-10T03:00:00.000Z',
    closedAt: '2026-03-10T03:00:00.000Z',
    measurementCreatedAt: '2026-01-25T02:00:00.000Z',
    measurementUpdatedAt: '2026-02-18T04:00:00.000Z',
    measurementConfirmedAt: '2026-02-18T04:00:00.000Z',
    measurementNote: 'Opname 100% untuk serah terima pertama (sintetis)',
    pctOf: () => 100,
    applicationStatus: 'CERTIFIED',
    applicationCreatedAt: '2026-02-19T02:00:00.000Z',
    applicationUpdatedAt: '2026-02-20T03:00:00.000Z',
    submittedAt: '2026-02-19T04:00:00.000Z',
    pmDecidedAt: '2026-02-19T06:00:00.000Z',
    finDecidedAt: '2026-02-20T02:00:00.000Z',
    certificate: {
      issueDate: '2026-02-20',
      certifiedAt: '2026-02-20T03:00:00.000Z',
      createdAt: '2026-02-20T03:00:00.000Z',
    },
  });

  const handoverId = seedUuid('handover-government-pho');
  await tx.handoverEvent.create({
    data: {
      id: handoverId,
      contractId: ids.contractGovernment,
      kind: 'PHO',
      eventDate: dateOnly('2026-03-15'),
      note: 'Serah terima pertama (PHO) — data sintetis',
      status: 'PENDING_OWNER',
      createdByUserId: ids.finance,
      createdAt: ts('2026-03-16T02:00:00.000Z'),
    },
  });
  audits.push({
    occurredAt: ts('2026-03-16T02:00:00.000Z'),
    organizationId: ids.contractorOrg,
    actorUserId: ids.finance,
    actorOrgId: ids.contractorOrg,
    actorRoles: ['FINANCE_AR'],
    entityType: 'HandoverEvent',
    entityId: handoverId,
    action: 'handover_event.created',
    summary: 'Event PHO 2026-03-15 dicatat',
    metadata: {
      contractId: ids.contractGovernment,
      kind: 'PHO',
      eventDate: '2026-03-15',
    },
  });

  await tx.auditEvent.createMany({ data: audits });

  const privatePendingAppId = privatePeriod3.applicationId;
  const privatePendingAppNumber = `PA-KTR-SWASTA-01-3`;
  await tx.notification.createMany({
    data: [
      {
        id: seedUuid('notification-owner-private-reviewer'),
        userId: ids.ownerReviewerPrivate,
        organizationId: ids.ownerOrgPrivate,
        type: 'PAYMENT_APPLICATION_OWNER_REVIEW',
        title: `Pengajuan ${privatePendingAppNumber} menunggu review owner`,
        body: 'Pengajuan PA-KTR-SWASTA-01-3 untuk proyek Pembangunan Gedung Perkantoran Sintetis sudah lolos approval internal dan menunggu keputusan owner.',
        entityType: 'PaymentApplication',
        entityId: privatePendingAppId,
        contractId: ids.contractPrivate,
        readAt: null,
        createdAt: ts('2026-03-28T05:05:00.000Z'),
      },
      {
        id: seedUuid('notification-owner-private-viewer'),
        userId: ids.ownerViewerPrivate,
        organizationId: ids.ownerOrgPrivate,
        type: 'PAYMENT_APPLICATION_OWNER_REVIEW',
        title: `Pengajuan ${privatePendingAppNumber} menunggu review owner`,
        body: 'Pengajuan PA-KTR-SWASTA-01-3 untuk proyek Pembangunan Gedung Perkantoran Sintetis sudah lolos approval internal dan menunggu keputusan owner.',
        entityType: 'PaymentApplication',
        entityId: privatePendingAppId,
        contractId: ids.contractPrivate,
        readAt: null,
        createdAt: ts('2026-03-28T05:05:00.000Z'),
      },
      {
        id: seedUuid('notification-owner-government-reviewer'),
        userId: ids.ownerReviewerGovernment,
        organizationId: ids.ownerOrgGovernment,
        type: 'HANDOVER_PENDING_OWNER',
        title: 'Event PHO menunggu konfirmasi owner',
        body: 'Event PHO tanggal 2026-03-15 untuk proyek Rehabilitasi Jembatan Sungai Sintetis menunggu konfirmasi owner.',
        entityType: 'HandoverEvent',
        entityId: handoverId,
        contractId: ids.contractGovernment,
        readAt: null,
        createdAt: ts('2026-03-16T02:05:00.000Z'),
      },
      {
        id: seedUuid('notification-owner-government-viewer'),
        userId: ids.ownerViewerGovernment,
        organizationId: ids.ownerOrgGovernment,
        type: 'HANDOVER_PENDING_OWNER',
        title: 'Event PHO menunggu konfirmasi owner',
        body: 'Event PHO tanggal 2026-03-15 untuk proyek Rehabilitasi Jembatan Sungai Sintetis menunggu konfirmasi owner.',
        entityType: 'HandoverEvent',
        entityId: handoverId,
        contractId: ids.contractGovernment,
        readAt: null,
        createdAt: ts('2026-03-16T02:05:00.000Z'),
      },
    ],
  });
}

export async function runSeed(
  prisma: PrismaClient,
  options: SeedOptions = {},
): Promise<SeedResult> {
  const reset = options.reset === true;
  const nodeEnv = process.env.NODE_ENV ?? 'development';
  if (reset && nodeEnv === 'production') {
    throw new Error('seed:reset ditolak saat NODE_ENV=production (data demo hanya untuk sintetis)');
  }
  return prisma.$transaction(
    async (tx) => {
      if (reset) {
        await tx.$executeRawUnsafe(TRUNCATE_SQL);
      } else {
        const existingSeed = await tx.organization.findUnique({
          where: { id: seedUuid('org-contractor') },
          select: { id: true },
        });
        if (existingSeed) {
          return { seeded: false, message: 'Data demo sudah ada; seed dilewati (idempotent).' };
        }
        const [orgCount, userCount] = await Promise.all([tx.organization.count(), tx.user.count()]);
        if (orgCount > 0 || userCount > 0) {
          throw new Error(
            'Database sudah berisi data non-seed; gunakan "pnpm --filter @situpay/api seed:reset" untuk membersihkan lalu seed ulang.',
          );
        }
        // Tax rule set bawaan bisa sudah dibuat otomatis oleh aplikasi pada DB kosong.
        await tx.taxRuleSet.deleteMany({});
      }
      await seedData(tx);
      return {
        seeded: true,
        message:
          'Seed demo deterministik selesai: 1 org kontraktor, 2 org owner, 2 proyek (swasta & pemerintah), 8 akun demo.',
      };
    },
    { timeout: 120_000, maxWait: 20_000 },
  );
}

async function main(): Promise<void> {
  const reset = process.argv.includes('--reset');
  const prisma = new PrismaClient();
  try {
    const result = await runSeed(prisma, { reset });
    console.log(result.message);
    console.log(`Kata sandi semua akun demo (sintetis): ${DEMO_PASSWORD}`);
    console.log('Akun demo:');
    for (const account of DEMO_ACCOUNTS) {
      console.log(`  - ${account.email} (${account.role}) — ${account.organization}`);
    }
  } finally {
    await prisma.$disconnect();
  }
}

if (require.main === module) {
  void main().catch((error: unknown) => {
    console.error(error instanceof Error ? error.message : error);
    process.exit(1);
  });
}
