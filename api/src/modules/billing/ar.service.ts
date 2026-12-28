import { Injectable } from '@nestjs/common';
import type { HandoverKind, PaymentCertificateKind } from '@prisma/client';
import { ApiError } from '../../platform/http/api-error';
import { PrismaService } from '../../platform/prisma/prisma.service';
import type { AuthContext } from '../identity/auth.types';

export type AgingBucket = 'CURRENT' | 'D1_30' | 'D31_60' | 'D61_90' | 'D90_PLUS';

export const AGING_BUCKETS: AgingBucket[] = ['CURRENT', 'D1_30', 'D31_60', 'D61_90', 'D90_PLUS'];

export interface ReceivableItemView {
  certificateId: string;
  certificateNo: string;
  invoiceNo: string | null;
  kind: PaymentCertificateKind;
  releaseMilestone: HandoverKind | null;
  issueDate: string;
  dueDate: string;
  netPayable: number;
  paidAmount: number;
  outstanding: number;
  paymentStatus: 'UNPAID' | 'PARTIALLY_PAID' | 'PAID';
  daysOverdue: number;
  agingBucket: AgingBucket;
}

export interface ReceivablesView {
  contractId: string;
  contractNumber: string;
  asOf: string;
  currency: 'IDR';
  totals: {
    netPayable: number;
    paid: number;
    outstanding: number;
  };
  items: ReceivableItemView[];
}

export interface ArAgingBucketView {
  bucket: AgingBucket;
  count: number;
  amount: number;
}

export interface ArAgingView {
  contractId: string;
  contractNumber: string;
  asOf: string;
  currency: 'IDR';
  scope: 'full' | 'summary';
  totals: {
    netPayable: number;
    paid: number;
    outstanding: number;
  };
  buckets: ArAgingBucketView[];
  certificates: ReceivableItemView[];
}

export type ArExportResult<T> =
  { kind: 'json'; body: T } | { kind: 'csv'; fileName: string; content: string };

const DAY_MS = 24 * 60 * 60 * 1000;
const EXPORT_ROLES = ['CONTRACTOR_ADMIN', 'FINANCE_AR'] as const;

function toMoney(value: bigint): number {
  if (value > BigInt(Number.MAX_SAFE_INTEGER) || value < BigInt(Number.MIN_SAFE_INTEGER)) {
    throw new Error('Nominal di luar rentang aman JSON');
  }
  return Number(value);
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

function agingFor(dueDate: Date, asOfStart: Date): { daysOverdue: number; bucket: AgingBucket } {
  const diffDays = Math.floor((asOfStart.getTime() - dueDate.getTime()) / DAY_MS);
  const daysOverdue = diffDays > 0 ? diffDays : 0;
  if (daysOverdue === 0) {
    return { daysOverdue, bucket: 'CURRENT' };
  }
  if (daysOverdue <= 30) {
    return { daysOverdue, bucket: 'D1_30' };
  }
  if (daysOverdue <= 60) {
    return { daysOverdue, bucket: 'D31_60' };
  }
  if (daysOverdue <= 90) {
    return { daysOverdue, bucket: 'D61_90' };
  }
  return { daysOverdue, bucket: 'D90_PLUS' };
}

function csvEscape(value: string | number | null): string {
  const text = value === null ? '' : String(value);
  if (/[",\n\r]/.test(text)) {
    return `"${text.replace(/"/g, '""')}"`;
  }
  return text;
}

function toCsv(header: string[], rows: (string | number | null)[][]): string {
  const lines = [header.join(','), ...rows.map((row) => row.map(csvEscape).join(','))];
  return `${lines.join('\n')}\n`;
}

@Injectable()
export class ArService {
  constructor(private readonly prisma: PrismaService) {}

  async getReceivables(
    auth: AuthContext,
    contractId: string,
    asOfRaw: string | undefined,
    format: 'json' | 'csv',
  ): Promise<ArExportResult<ReceivablesView>> {
    const contract = await this.prisma.contract.findFirst({
      where: { id: contractId, contractorOrgId: auth.organizationId },
      select: { id: true, number: true },
    });
    if (!contract) {
      throw ApiError.notFound('Kontrak tidak ditemukan');
    }
    const { dateOnly, start, end } = parseAsOf(asOfRaw);
    const items = await this.buildItems(contract.id, start, end);
    const netPayable = items.reduce((sum, item) => sum + BigInt(item.netPayable), 0n);
    const paid = items.reduce((sum, item) => sum + BigInt(item.paidAmount), 0n);
    const outstanding = items.reduce((sum, item) => sum + BigInt(item.outstanding), 0n);
    const body: ReceivablesView = {
      contractId: contract.id,
      contractNumber: contract.number,
      asOf: dateOnly,
      currency: 'IDR',
      totals: {
        netPayable: toMoney(netPayable),
        paid: toMoney(paid),
        outstanding: toMoney(outstanding),
      },
      items,
    };
    if (format === 'json') {
      return { kind: 'json', body };
    }
    this.assertCanExport(auth);
    const header = [
      'certificateNo',
      'invoiceNo',
      'kind',
      'releaseMilestone',
      'issueDate',
      'dueDate',
      'netPayable',
      'paidAmount',
      'outstanding',
      'paymentStatus',
      'daysOverdue',
      'agingBucket',
    ];
    const rows = items.map((item) => [
      item.certificateNo,
      item.invoiceNo,
      item.kind,
      item.releaseMilestone,
      item.issueDate,
      item.dueDate,
      item.netPayable,
      item.paidAmount,
      item.outstanding,
      item.paymentStatus,
      item.daysOverdue,
      item.agingBucket,
    ]);
    return {
      kind: 'csv',
      fileName: `receivables-${contract.number}-${dateOnly}.csv`,
      content: toCsv(header, rows),
    };
  }

  async getAging(
    auth: AuthContext,
    contractId: string,
    asOfRaw: string | undefined,
    format: 'json' | 'csv',
  ): Promise<ArExportResult<ArAgingView>> {
    const isOwner = auth.organizationType === 'OWNER';
    const contract = await this.prisma.contract.findFirst({
      where: isOwner
        ? {
            id: contractId,
            status: { in: ['ACTIVE', 'CLOSED'] },
            project: {
              ownerOrgId: auth.organizationId,
              ownerAccess: { some: { userId: auth.userId } },
            },
          }
        : { id: contractId, contractorOrgId: auth.organizationId },
      select: { id: true, number: true },
    });
    if (!contract) {
      throw ApiError.notFound('Kontrak tidak ditemukan');
    }
    const { dateOnly, start, end } = parseAsOf(asOfRaw);
    const allItems = await this.buildItems(contract.id, start, end);
    const netPayable = allItems.reduce((sum, item) => sum + BigInt(item.netPayable), 0n);
    const paid = allItems.reduce((sum, item) => sum + BigInt(item.paidAmount), 0n);
    const outstanding = allItems.reduce((sum, item) => sum + BigInt(item.outstanding), 0n);
    const openItems = allItems.filter((item) => item.outstanding > 0);
    const bucketAmounts = new Map<AgingBucket, bigint>(AGING_BUCKETS.map((bucket) => [bucket, 0n]));
    const bucketCounts = new Map<AgingBucket, number>(AGING_BUCKETS.map((bucket) => [bucket, 0]));
    for (const item of openItems) {
      bucketAmounts.set(
        item.agingBucket,
        (bucketAmounts.get(item.agingBucket) ?? 0n) + BigInt(item.outstanding),
      );
      bucketCounts.set(item.agingBucket, (bucketCounts.get(item.agingBucket) ?? 0) + 1);
    }
    const body: ArAgingView = {
      contractId: contract.id,
      contractNumber: contract.number,
      asOf: dateOnly,
      currency: 'IDR',
      scope: isOwner ? 'summary' : 'full',
      totals: {
        netPayable: toMoney(netPayable),
        paid: toMoney(paid),
        outstanding: toMoney(outstanding),
      },
      buckets: AGING_BUCKETS.map((bucket) => ({
        bucket,
        count: bucketCounts.get(bucket) ?? 0,
        amount: toMoney(bucketAmounts.get(bucket) ?? 0n),
      })),
      certificates: isOwner ? [] : openItems,
    };
    if (format === 'json') {
      return { kind: 'json', body };
    }
    this.assertCanExport(auth);
    const header = [
      'certificateNo',
      'invoiceNo',
      'kind',
      'releaseMilestone',
      'issueDate',
      'dueDate',
      'netPayable',
      'paidAmount',
      'outstanding',
      'daysOverdue',
      'agingBucket',
    ];
    const rows = openItems.map((item) => [
      item.certificateNo,
      item.invoiceNo,
      item.kind,
      item.releaseMilestone,
      item.issueDate,
      item.dueDate,
      item.netPayable,
      item.paidAmount,
      item.outstanding,
      item.daysOverdue,
      item.agingBucket,
    ]);
    return {
      kind: 'csv',
      fileName: `ar-aging-${contract.number}-${dateOnly}.csv`,
      content: toCsv(header, rows),
    };
  }

  private assertCanExport(auth: AuthContext): void {
    const allowed =
      auth.organizationType === 'CONTRACTOR' &&
      EXPORT_ROLES.some((role) => auth.roles.includes(role));
    if (!allowed) {
      throw ApiError.forbidden(
        'FORBIDDEN_ROLE',
        'Ekspor CSV hanya tersedia untuk Contractor Admin atau Finance AR',
      );
    }
  }

  private async buildItems(
    contractId: string,
    asOfStart: Date,
    asOfEnd: Date,
  ): Promise<ReceivableItemView[]> {
    const certificates = await this.prisma.paymentCertificate.findMany({
      where: { contractId, issueDate: { lte: asOfEnd } },
      orderBy: [{ issueDate: 'asc' }, { createdAt: 'asc' }],
      select: {
        id: true,
        certificateNo: true,
        invoiceNo: true,
        kind: true,
        releaseMilestone: true,
        issueDate: true,
        dueDate: true,
        netPayable: true,
      },
    });
    if (certificates.length === 0) {
      return [];
    }
    const allocations = await this.prisma.paymentAllocation.findMany({
      where: {
        certificateId: { in: certificates.map((certificate) => certificate.id) },
        payment: { status: 'ACTIVE' },
        allocatedAt: { lte: asOfEnd },
      },
      select: { certificateId: true, direction: true, amount: true },
    });
    const paidByCertificate = new Map<string, bigint>();
    for (const allocation of allocations) {
      const signed = allocation.direction === 'ALLOCATE' ? allocation.amount : -allocation.amount;
      paidByCertificate.set(
        allocation.certificateId,
        (paidByCertificate.get(allocation.certificateId) ?? 0n) + signed,
      );
    }
    return certificates.map((certificate) => {
      const paidRaw = paidByCertificate.get(certificate.id) ?? 0n;
      const paid = paidRaw > 0n ? paidRaw : 0n;
      const outstandingRaw = certificate.netPayable - paid;
      const outstanding = outstandingRaw > 0n ? outstandingRaw : 0n;
      const paymentStatus: ReceivableItemView['paymentStatus'] =
        certificate.netPayable > 0n && paid >= certificate.netPayable
          ? 'PAID'
          : paid > 0n
            ? 'PARTIALLY_PAID'
            : 'UNPAID';
      const dueDate = certificate.dueDate ?? certificate.issueDate;
      const aging = agingFor(dueDate, asOfStart);
      return {
        certificateId: certificate.id,
        certificateNo: certificate.certificateNo,
        invoiceNo: certificate.invoiceNo,
        kind: certificate.kind,
        releaseMilestone: certificate.releaseMilestone,
        issueDate: certificate.issueDate.toISOString().slice(0, 10),
        dueDate: dueDate.toISOString().slice(0, 10),
        netPayable: toMoney(certificate.netPayable),
        paidAmount: toMoney(paid),
        outstanding: toMoney(outstanding),
        paymentStatus,
        daysOverdue: aging.daysOverdue,
        agingBucket: aging.bucket,
      };
    });
  }
}
