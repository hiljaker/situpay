import { Injectable } from '@nestjs/common';
import { ApiError } from '../../platform/http/api-error';
import { PrismaService } from '../../platform/prisma/prisma.service';
import type { AuthContext } from '../identity/auth.types';

export type AdvanceLedgerEntryType = 'ESTABLISHED' | 'RECOVERED';

export interface AdvanceLedgerEntryView {
  id: string;
  entryType: AdvanceLedgerEntryType;
  amount: number;
  occurredAt: Date;
  certificateId: string | null;
  certificateNo: string | null;
  invoiceNo: string | null;
  certificateIssueDate: string | null;
  runningBalance: number;
  createdByUserId: string | null;
}

export interface AdvanceLedgerView {
  contractId: string;
  advanceAmount: number;
  advanceRecovered: number;
  balance: number;
  entryCount: number;
  entries: AdvanceLedgerEntryView[];
}

function toMoney(value: bigint): number {
  if (value > BigInt(Number.MAX_SAFE_INTEGER) || value < BigInt(Number.MIN_SAFE_INTEGER)) {
    throw new Error('Nominal di luar rentang aman JSON');
  }
  return Number(value);
}

@Injectable()
export class AdvanceLedgerService {
  constructor(private readonly prisma: PrismaService) {}

  async get(auth: AuthContext, contractId: string): Promise<AdvanceLedgerView> {
    const contract = await this.prisma.contract.findFirst({
      where: { id: contractId, contractorOrgId: auth.organizationId },
      select: { id: true },
    });
    if (!contract) {
      throw ApiError.notFound('Kontrak tidak ditemukan');
    }
    const entries = await this.prisma.advanceLedgerEntry.findMany({
      where: { contractId: contract.id },
      orderBy: [{ occurredAt: 'asc' }, { id: 'asc' }],
    });
    const certificateIds = [
      ...new Set(
        entries.map((entry) => entry.certificateId).filter((id): id is string => id !== null),
      ),
    ];
    const certificates =
      certificateIds.length > 0
        ? await this.prisma.paymentCertificate.findMany({
            where: { id: { in: certificateIds } },
            select: { id: true, certificateNo: true, invoiceNo: true, issueDate: true },
          })
        : [];
    const certificateById = new Map(
      certificates.map((certificate) => [certificate.id, certificate] as const),
    );

    let advanceAmount = 0n;
    let advanceRecovered = 0n;
    let runningBalance = 0n;
    const views: AdvanceLedgerEntryView[] = entries.map((entry) => {
      if (entry.entryType === 'ESTABLISHED') {
        advanceAmount += entry.amount;
        runningBalance += entry.amount;
      } else {
        advanceRecovered += entry.amount;
        runningBalance -= entry.amount;
        if (runningBalance < 0n) {
          runningBalance = 0n;
        }
      }
      const certificate = entry.certificateId
        ? certificateById.get(entry.certificateId)
        : undefined;
      return {
        id: entry.id,
        entryType: entry.entryType,
        amount: toMoney(entry.amount),
        occurredAt: entry.occurredAt,
        certificateId: entry.certificateId,
        certificateNo: certificate?.certificateNo ?? null,
        invoiceNo: certificate?.invoiceNo ?? null,
        certificateIssueDate: certificate ? certificate.issueDate.toISOString().slice(0, 10) : null,
        runningBalance: toMoney(runningBalance),
        createdByUserId: entry.createdByUserId,
      };
    });
    const balance = advanceAmount > advanceRecovered ? advanceAmount - advanceRecovered : 0n;
    return {
      contractId: contract.id,
      advanceAmount: toMoney(advanceAmount),
      advanceRecovered: toMoney(advanceRecovered),
      balance: toMoney(balance),
      entryCount: views.length,
      entries: views,
    };
  }
}
