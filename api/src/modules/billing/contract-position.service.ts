import { Injectable } from '@nestjs/common';
import type { PaymentCertificateKind, Prisma } from '@prisma/client';
import { parseScaledDecimal } from '../../domain/money';
import { ApiError } from '../../platform/http/api-error';
import { PrismaService } from '../../platform/prisma/prisma.service';
import type { AuthContext } from '../identity/auth.types';
import type { ArExportResult } from './ar.service';
import { toCsv } from './csv.util';

export interface PositionItemView {
  sovItemId: string;
  code: string;
  description: string;
  measurementMode: 'QUANTITY' | 'WEIGHT';
  unit: string | null;
  itemAmount: number;
  earnedProgress: string | number;
  certifiedProgress: string | number;
  progressGap: string | number;
  claimedProgress: string | number | null;
  earnedCumValue: number;
  certifiedCumValue: number;
  claimedCumValue: number;
  unbilledValueSigned: number;
  underbilling: number;
  unbilledDeduction: number;
  overbillingValue: number;
  overbillingProgress: string | number;
}

export interface ContractPositionView {
  contractId: string;
  asOf: string;
  contractVersionNo: number;
  contractSum: number;
  earnedCum: number;
  certifiedCum: number;
  claimedCum: number;
  paidCum: number;
  retentionHeld: number;
  advanceAmount: number;
  advanceRecovered: number;
  dpRemaining: number;
  arOutstanding: number;
  unbilledWorkTotal: number;
  unbilledDeductionTotal: number;
  netUnbilled: number;
  overbillingTotal: number;
  latestMeasurement: {
    id: string;
    periodId: string;
    periodLabel: string;
    periodSequence: number;
    revisionNo: number;
    confirmedAt: Date | null;
  } | null;
  latestCertificate: {
    id: string;
    certificateNo: string;
    kind: PaymentCertificateKind;
    issueDate: string;
    netPayable: number;
  } | null;
  latestApplication: {
    id: string;
    number: string;
    status: string;
    submittedAt: Date | null;
  } | null;
  items: PositionItemView[];
}

export interface BillingSummaryView {
  contractId: string;
  contractNumber: string;
  asOf: string;
  scope: 'full' | 'summary';
  contractVersionNo: number;
  contractSum: number;
  totals: {
    earnedCum: number;
    certifiedCum: number;
    claimedCum: number;
    paidCum: number;
    retentionHeld: number;
    advanceAmount: number;
    advanceRecovered: number;
    dpRemaining: number;
    arOutstanding: number;
    unbilledWorkTotal: number;
    unbilledDeductionTotal: number;
    netUnbilled: number;
    overbillingTotal: number;
  };
  latestMeasurement: ContractPositionView['latestMeasurement'];
  latestCertificate: ContractPositionView['latestCertificate'];
  latestApplication: ContractPositionView['latestApplication'];
  items: PositionItemView[];
}

export interface UnderbillingReportView {
  contractId: string;
  asOf: string;
  totals: {
    earnedCum: number;
    certifiedCum: number;
    unbilledWorkTotal: number;
    unbilledDeductionTotal: number;
    netUnbilled: number;
    overbillingTotal: number;
  };
  items: PositionItemView[];
}

const SUBMITTED_APPLICATION_STATUSES = [
  'INTERNAL_REVIEW',
  'OWNER_REVIEW',
  'CHANGES_REQUESTED',
  'CERTIFIED',
] as const;

function toMoney(value: bigint): number {
  if (value > BigInt(Number.MAX_SAFE_INTEGER) || value < BigInt(Number.MIN_SAFE_INTEGER)) {
    throw new Error('Nominal di luar rentang aman JSON');
  }
  return Number(value);
}

function formatScaled(value: bigint, scale: number): string {
  const sign = value < 0n ? '-' : '';
  const abs = value < 0n ? -value : value;
  const factor = 10n ** BigInt(scale);
  const whole = abs / factor;
  const fraction = (abs % factor).toString().padStart(scale, '0').replace(/0+$/, '');
  return `${sign}${whole.toString()}${fraction.length > 0 ? `.${fraction}` : ''}`;
}

function parseAsOf(raw: string | undefined): { dateOnly: string; start: Date; end: Date } {
  const dateOnly = raw ?? new Date(Date.now() + 7 * 60 * 60 * 1000).toISOString().slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(dateOnly)) {
    throw ApiError.validation('asOf harus berformat YYYY-MM-DD', [
      { field: 'asOf', reason: 'invalid_date' },
    ]);
  }
  const start = new Date(`${dateOnly}T00:00:00.000Z`);
  if (Number.isNaN(start.getTime()) || start.toISOString().slice(0, 10) !== dateOnly) {
    throw ApiError.validation('asOf bukan tanggal yang valid', [
      { field: 'asOf', reason: 'invalid_date' },
    ]);
  }
  const end = new Date(`${dateOnly}T23:59:59.999Z`);
  return { dateOnly, start, end };
}

@Injectable()
export class ContractPositionService {
  constructor(private readonly prisma: PrismaService) {}

  async getPosition(
    auth: AuthContext,
    contractId: string,
    asOfRaw?: string,
  ): Promise<ContractPositionView> {
    return this.compute(auth, contractId, asOfRaw, true);
  }

  async getUnderbillingReport(
    auth: AuthContext,
    contractId: string,
    asOfRaw?: string,
  ): Promise<UnderbillingReportView> {
    const position = await this.compute(auth, contractId, asOfRaw, false);
    return {
      contractId: position.contractId,
      asOf: position.asOf,
      totals: {
        earnedCum: position.earnedCum,
        certifiedCum: position.certifiedCum,
        unbilledWorkTotal: position.unbilledWorkTotal,
        unbilledDeductionTotal: position.unbilledDeductionTotal,
        netUnbilled: position.netUnbilled,
        overbillingTotal: position.overbillingTotal,
      },
      items: position.items,
    };
  }

  async getBillingSummary(
    auth: AuthContext,
    contractId: string,
    asOfRaw: string | undefined,
    format: 'json' | 'csv',
  ): Promise<ArExportResult<BillingSummaryView>> {
    const isOwner = auth.organizationType === 'OWNER';
    const position = await this.compute(auth, contractId, asOfRaw, true, true);
    const contract = await this.prisma.contract.findUniqueOrThrow({
      where: { id: position.contractId },
      select: { number: true },
    });
    const body: BillingSummaryView = {
      contractId: position.contractId,
      contractNumber: contract.number,
      asOf: position.asOf,
      scope: isOwner ? 'summary' : 'full',
      contractVersionNo: position.contractVersionNo,
      contractSum: position.contractSum,
      totals: {
        earnedCum: position.earnedCum,
        certifiedCum: position.certifiedCum,
        claimedCum: position.claimedCum,
        paidCum: position.paidCum,
        retentionHeld: position.retentionHeld,
        advanceAmount: position.advanceAmount,
        advanceRecovered: position.advanceRecovered,
        dpRemaining: position.dpRemaining,
        arOutstanding: position.arOutstanding,
        unbilledWorkTotal: position.unbilledWorkTotal,
        unbilledDeductionTotal: position.unbilledDeductionTotal,
        netUnbilled: position.netUnbilled,
        overbillingTotal: position.overbillingTotal,
      },
      latestMeasurement: position.latestMeasurement,
      latestCertificate: position.latestCertificate,
      latestApplication: isOwner ? null : position.latestApplication,
      items: isOwner ? [] : position.items,
    };
    if (format === 'json') {
      return { kind: 'json', body };
    }
    if (isOwner) {
      throw ApiError.forbidden(
        'FORBIDDEN_ROLE',
        'Ekspor CSV ringkasan hanya tersedia untuk peran kontraktor',
      );
    }
    const header = [
      'asOf',
      'contractNumber',
      'contractVersionNo',
      'contractSum',
      'earnedCum',
      'certifiedCum',
      'claimedCum',
      'paidCum',
      'retentionHeld',
      'advanceAmount',
      'advanceRecovered',
      'dpRemaining',
      'arOutstanding',
      'unbilledWorkTotal',
      'unbilledDeductionTotal',
      'netUnbilled',
      'overbillingTotal',
    ];
    const row = [
      body.asOf,
      body.contractNumber,
      body.contractVersionNo,
      body.contractSum,
      body.totals.earnedCum,
      body.totals.certifiedCum,
      body.totals.claimedCum,
      body.totals.paidCum,
      body.totals.retentionHeld,
      body.totals.advanceAmount,
      body.totals.advanceRecovered,
      body.totals.dpRemaining,
      body.totals.arOutstanding,
      body.totals.unbilledWorkTotal,
      body.totals.unbilledDeductionTotal,
      body.totals.netUnbilled,
      body.totals.overbillingTotal,
    ];
    return {
      kind: 'csv',
      fileName: `summary-${body.contractNumber}-${body.asOf}.csv`,
      content: toCsv(header, [row]),
    };
  }

  async getUnderbillingExport(
    auth: AuthContext,
    contractId: string,
    asOfRaw: string | undefined,
    format: 'json' | 'csv',
  ): Promise<ArExportResult<UnderbillingReportView>> {
    const report = await this.getUnderbillingReport(auth, contractId, asOfRaw);
    if (format === 'json') {
      return { kind: 'json', body: report };
    }
    const header = [
      'code',
      'description',
      'measurementMode',
      'unit',
      'itemAmount',
      'earnedProgress',
      'certifiedProgress',
      'progressGap',
      'claimedProgress',
      'earnedCumValue',
      'certifiedCumValue',
      'claimedCumValue',
      'unbilledValueSigned',
      'underbilling',
      'unbilledDeduction',
      'overbillingValue',
      'overbillingProgress',
    ];
    const rows = report.items.map((item) => [
      item.code,
      item.description,
      item.measurementMode,
      item.unit,
      item.itemAmount,
      item.earnedProgress,
      item.certifiedProgress,
      item.progressGap,
      item.claimedProgress,
      item.earnedCumValue,
      item.certifiedCumValue,
      item.claimedCumValue,
      item.unbilledValueSigned,
      item.underbilling,
      item.unbilledDeduction,
      item.overbillingValue,
      item.overbillingProgress,
    ]);
    return {
      kind: 'csv',
      fileName: `underbilling-${report.contractId}-${report.asOf}.csv`,
      content: toCsv(header, rows),
    };
  }

  private async compute(
    auth: AuthContext,
    contractId: string,
    asOfRaw: string | undefined,
    includeMeta: boolean,
    allowOwner = false,
  ): Promise<ContractPositionView> {
    const useOwnerScope = allowOwner && auth.organizationType === 'OWNER';
    const contract = await this.prisma.contract.findFirst({
      where: useOwnerScope
        ? {
            id: contractId,
            status: { in: ['ACTIVE', 'CLOSED'] },
            project: {
              ownerOrgId: auth.organizationId,
              ownerAccess: { some: { userId: auth.userId } },
            },
          }
        : { id: contractId, contractorOrgId: auth.organizationId },
    });
    if (!contract) {
      throw ApiError.notFound('Kontrak tidak ditemukan');
    }
    const { dateOnly, start, end } = parseAsOf(asOfRaw);
    const version = await this.prisma.contractVersion.findUnique({
      where: {
        contractId_versionNo: {
          contractId: contract.id,
          versionNo: contract.currentVersionNo,
        },
      },
    });
    if (!version) {
      throw ApiError.conflict('CONTRACT_STATE_CONFLICT', 'Versi kontrak aktif tidak ditemukan');
    }
    const items = await this.prisma.sovItem.findMany({
      where: { contractId: contract.id, addedInVersionNo: { lte: version.versionNo } },
      orderBy: [{ sortOrder: 'asc' }, { code: 'asc' }],
    });

    // Earned: latest CONFIRMED/SUPERSEDED measurement confirmed on or before asOf.
    const measurement = await this.prisma.progressMeasurement.findFirst({
      where: {
        contractId: contract.id,
        status: { in: ['CONFIRMED', 'SUPERSEDED'] },
        confirmedAt: { lte: end },
      },
      orderBy: [{ period: { sequence: 'desc' } }, { revisionNo: 'desc' }],
      include: { period: true, lines: true },
    });
    const earnedByItem = new Map(
      (measurement?.lines ?? []).map((line) => [line.sovItemId, line] as const),
    );

    // Certified: latest PROGRESS certificate issued on or before asOf.
    const latestCertificate = await this.prisma.paymentCertificate.findFirst({
      where: {
        contractId: contract.id,
        kind: 'PROGRESS',
        issueDate: { lte: start },
      },
      orderBy: [{ issueDate: 'desc' }, { createdAt: 'desc' }],
      include: { lines: true },
    });
    const certifiedByItem = new Map(
      (latestCertificate?.lines ?? []).map((line) => [line.sovItemId, line] as const),
    );

    // Claimed: latest submitted payment application as of date.
    const application = await this.prisma.paymentApplication.findFirst({
      where: {
        contractId: contract.id,
        status: { in: [...SUBMITTED_APPLICATION_STATUSES] },
        submittedAt: { lte: end },
      },
      orderBy: [{ submittedAt: 'desc' }, { createdAt: 'desc' }],
    });
    let claimedByItem = new Map<
      string,
      { claimedCumQty: Prisma.Decimal | null; claimedCumBp: number | null; claimedCumValue: bigint }
    >();
    if (application) {
      let revision = application.currentRevisionId
        ? await this.prisma.paymentApplicationRevision.findUnique({
            where: { id: application.currentRevisionId },
            include: { lines: true },
          })
        : null;
      if (!revision) {
        revision = await this.prisma.paymentApplicationRevision.findFirst({
          where: { applicationId: application.id },
          orderBy: { revisionNo: 'desc' },
          include: { lines: true },
        });
      }
      if (revision) {
        claimedByItem = new Map(
          revision.lines.map((line) => [
            line.sovItemId,
            {
              claimedCumQty: line.claimedCumQty,
              claimedCumBp: line.claimedCumBp,
              claimedCumValue: line.claimedCumValue,
            },
          ]),
        );
      }
    }

    // Payments/AR: active allocations of ACTIVE payments up to asOf.
    const certificatesAsOf = await this.prisma.paymentCertificate.findMany({
      where: { contractId: contract.id, issueDate: { lte: start } },
      select: { id: true, netPayable: true },
    });
    const allocations = await this.prisma.paymentAllocation.findMany({
      where: {
        certificate: { contractId: contract.id },
        payment: { status: 'ACTIVE' },
        allocatedAt: { lte: end },
      },
      select: { certificateId: true, direction: true, amount: true },
    });
    const allocatedByCertificate = new Map<string, bigint>();
    let paidCum = 0n;
    for (const allocation of allocations) {
      const signed = allocation.direction === 'ALLOCATE' ? allocation.amount : -allocation.amount;
      allocatedByCertificate.set(
        allocation.certificateId,
        (allocatedByCertificate.get(allocation.certificateId) ?? 0n) + signed,
      );
      paidCum += signed;
    }
    let arOutstanding = 0n;
    for (const certificate of certificatesAsOf) {
      const allocated = allocatedByCertificate.get(certificate.id) ?? 0n;
      const outstanding = certificate.netPayable - allocated;
      if (outstanding > 0n) {
        arOutstanding += outstanding;
      }
    }

    // Advance & retention ledgers up to asOf.
    const advanceEntries = await this.prisma.advanceLedgerEntry.findMany({
      where: { contractId: contract.id, occurredAt: { lte: end } },
      select: { entryType: true, amount: true },
    });
    let advanceAmount = 0n;
    let advanceRecovered = 0n;
    for (const entry of advanceEntries) {
      if (entry.entryType === 'ESTABLISHED') {
        advanceAmount += entry.amount;
      } else {
        advanceRecovered += entry.amount;
      }
    }
    const dpRemaining = advanceAmount > advanceRecovered ? advanceAmount - advanceRecovered : 0n;

    const retentionEntries = await this.prisma.retentionLedgerEntry.findMany({
      where: { contractId: contract.id, occurredAt: { lte: end } },
      select: { entryType: true, amount: true },
    });
    let retentionHeld = 0n;
    for (const entry of retentionEntries) {
      if (entry.entryType === 'WITHHELD') {
        retentionHeld += entry.amount;
      } else {
        retentionHeld -= entry.amount;
      }
    }
    if (retentionHeld < 0n) {
      retentionHeld = 0n;
    }

    let earnedTotal = 0n;
    let certifiedTotal = 0n;
    let claimedTotal = 0n;
    let unbilledWorkTotal = 0n;
    let unbilledDeductionTotal = 0n;
    let overbillingTotal = 0n;
    const outputItems: PositionItemView[] = [];

    for (const item of items) {
      const earnedLine = earnedByItem.get(item.id);
      const certifiedLine = certifiedByItem.get(item.id);
      const claimedLine = claimedByItem.get(item.id);
      const earnedCumValue = earnedLine?.earnedCumValue ?? 0n;
      const certifiedCumValue = certifiedLine?.certifiedCumValue ?? 0n;
      const claimedCumValue = claimedLine?.claimedCumValue ?? 0n;
      const unbilledSigned = earnedCumValue - certifiedCumValue;
      const underbilling = unbilledSigned > 0n ? unbilledSigned : 0n;
      const deduction = unbilledSigned < 0n ? -unbilledSigned : 0n;

      let earnedProgress: string | number;
      let certifiedProgress: string | number;
      let progressGap: string | number;
      let claimedProgress: string | number | null;
      let overbillingProgress: string | number;
      let hasGap: boolean;
      let hasOverbillingProgress: boolean;

      if (item.measurementMode === 'QUANTITY') {
        const earnedQty = earnedLine?.cumQty
          ? parseScaledDecimal(earnedLine.cumQty.toString(), 4)
          : 0n;
        const certifiedQty = certifiedLine?.certifiedCumQty
          ? parseScaledDecimal(certifiedLine.certifiedCumQty.toString(), 4)
          : 0n;
        const gap = earnedQty - certifiedQty;
        const over = certifiedQty > earnedQty ? certifiedQty - earnedQty : 0n;
        earnedProgress = formatScaled(earnedQty, 4);
        certifiedProgress = formatScaled(certifiedQty, 4);
        progressGap = formatScaled(gap, 4);
        overbillingProgress = formatScaled(over, 4);
        hasOverbillingProgress = over > 0n;
        claimedProgress =
          claimedLine?.claimedCumQty !== null && claimedLine?.claimedCumQty !== undefined
            ? formatScaled(parseScaledDecimal(claimedLine.claimedCumQty.toString(), 4), 4)
            : null;
        hasGap = gap !== 0n;
      } else {
        const earnedBp = earnedLine?.cumPercentBp ?? 0;
        const certifiedBp = certifiedLine?.certifiedCumBp ?? 0;
        const gap = earnedBp - certifiedBp;
        earnedProgress = earnedBp;
        certifiedProgress = certifiedBp;
        progressGap = gap;
        overbillingProgress = certifiedBp > earnedBp ? certifiedBp - earnedBp : 0;
        hasOverbillingProgress = certifiedBp > earnedBp;
        claimedProgress = claimedLine?.claimedCumBp ?? null;
        hasGap = gap !== 0;
      }

      // Overbilling is measured in progress units; value magnitude only when progress is over-certified.
      const overbillingValue = hasOverbillingProgress
        ? certifiedCumValue > earnedCumValue
          ? certifiedCumValue - earnedCumValue
          : earnedCumValue - certifiedCumValue
        : 0n;
      earnedTotal += earnedCumValue;
      certifiedTotal += certifiedCumValue;
      claimedTotal += claimedCumValue;
      unbilledWorkTotal += underbilling;
      unbilledDeductionTotal += deduction;
      overbillingTotal += overbillingValue;

      // PG-12: items without a progress gap (and no value discrepancy) are not listed.
      if (!hasGap && unbilledSigned === 0n) {
        continue;
      }
      outputItems.push({
        sovItemId: item.id,
        code: item.code,
        description: item.description,
        measurementMode: item.measurementMode,
        unit: item.unit,
        itemAmount: toMoney(item.amount),
        earnedProgress,
        certifiedProgress,
        progressGap,
        claimedProgress,
        earnedCumValue: toMoney(earnedCumValue),
        certifiedCumValue: toMoney(certifiedCumValue),
        claimedCumValue: toMoney(claimedCumValue),
        unbilledValueSigned: toMoney(unbilledSigned),
        underbilling: toMoney(underbilling),
        unbilledDeduction: toMoney(deduction),
        overbillingValue: toMoney(overbillingValue),
        overbillingProgress,
      });
    }

    return {
      contractId: contract.id,
      asOf: dateOnly,
      contractVersionNo: version.versionNo,
      contractSum: toMoney(version.contractSum),
      earnedCum: toMoney(earnedTotal),
      certifiedCum: toMoney(certifiedTotal),
      claimedCum: toMoney(claimedTotal),
      paidCum: toMoney(paidCum),
      retentionHeld: toMoney(retentionHeld),
      advanceAmount: toMoney(advanceAmount),
      advanceRecovered: toMoney(advanceRecovered),
      dpRemaining: toMoney(dpRemaining),
      arOutstanding: toMoney(arOutstanding),
      unbilledWorkTotal: toMoney(unbilledWorkTotal),
      unbilledDeductionTotal: toMoney(unbilledDeductionTotal),
      netUnbilled: toMoney(unbilledWorkTotal - unbilledDeductionTotal),
      overbillingTotal: toMoney(overbillingTotal),
      latestMeasurement:
        includeMeta && measurement
          ? {
              id: measurement.id,
              periodId: measurement.periodId,
              periodLabel: measurement.period.label,
              periodSequence: measurement.period.sequence,
              revisionNo: measurement.revisionNo,
              confirmedAt: measurement.confirmedAt,
            }
          : null,
      latestCertificate:
        includeMeta && latestCertificate
          ? {
              id: latestCertificate.id,
              certificateNo: latestCertificate.certificateNo,
              kind: latestCertificate.kind,
              issueDate: latestCertificate.issueDate.toISOString().slice(0, 10),
              netPayable: toMoney(latestCertificate.netPayable),
            }
          : null,
      latestApplication:
        includeMeta && application
          ? {
              id: application.id,
              number: application.number,
              status: application.status,
              submittedAt: application.submittedAt,
            }
          : null,
      items: outputItems,
    };
  }
}
