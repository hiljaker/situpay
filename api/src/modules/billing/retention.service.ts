import { Injectable } from '@nestjs/common';
import type { HandoverKind, PaymentCertificateKind, Prisma } from '@prisma/client';
import { computeRetentionRelease } from '../../domain/billing-engine';
import { weightedValueToRupiah } from '../../domain/money';
import { normalizePolicy } from '../../domain/policy';
import { ApiError } from '../../platform/http/api-error';
import { PrismaService } from '../../platform/prisma/prisma.service';
import { AuditService } from '../audit/audit.service';
import { NumberSequenceService } from '../contracts/number-sequence.service';
import type { AuthContext } from '../identity/auth.types';
import { TaxRuleSetsService } from '../tax/tax-rule-sets.service';
import { DocumentsService } from '../documents/documents.service';
import { NotificationsService } from '../notifications/notifications.service';
import { CertificatesService } from './certificates.service';
import type { CertificateView } from './certificates.service';
import type { CreateRetentionReleaseDto } from './dto/retention.dto';

export type RetentionEntryType = 'WITHHELD' | 'RELEASED';

export interface RetentionLedgerEntryView {
  id: string;
  entryType: RetentionEntryType;
  amount: number;
  occurredAt: Date;
  certificateId: string | null;
  certificateNo: string | null;
  invoiceNo: string | null;
  certificateKind: PaymentCertificateKind | null;
  certificateIssueDate: string | null;
  releaseMilestone: HandoverKind | null;
  runningBalance: number;
  createdByUserId: string | null;
}

export interface RetentionLedgerView {
  contractId: string;
  retentionRateBp: number;
  capPercentBp: number;
  capBasisContractSum: number;
  capAmount: number;
  withheldTotal: number;
  releasedTotal: number;
  heldBalance: number;
  remainingCap: number;
  entryCount: number;
  entries: RetentionLedgerEntryView[];
}

function toMoney(value: bigint): number {
  if (value > BigInt(Number.MAX_SAFE_INTEGER) || value < BigInt(Number.MIN_SAFE_INTEGER)) {
    throw new Error('Nominal di luar rentang aman JSON');
  }
  return Number(value);
}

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

function todayGmt7(): string {
  return new Date(Date.now() + 7 * 60 * 60 * 1000).toISOString().slice(0, 10);
}

@Injectable()
export class RetentionService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly sequences: NumberSequenceService,
    private readonly taxRuleSets: TaxRuleSetsService,
    private readonly certificates: CertificatesService,
    private readonly documents: DocumentsService,
    private readonly notifications: NotificationsService,
  ) {}

  async getLedger(auth: AuthContext, contractId: string): Promise<RetentionLedgerView> {
    const contract = await this.prisma.contract.findFirst({
      where: { id: contractId, contractorOrgId: auth.organizationId },
      select: { id: true },
    });
    if (!contract) {
      throw ApiError.notFound('Kontrak tidak ditemukan');
    }
    const [entries, versions] = await Promise.all([
      this.prisma.retentionLedgerEntry.findMany({
        where: { contractId: contract.id },
        orderBy: [{ occurredAt: 'asc' }, { id: 'asc' }],
      }),
      this.prisma.contractVersion.findMany({
        where: { contractId: contract.id },
        orderBy: { versionNo: 'desc' },
        select: { contractSum: true, policy: true },
      }),
    ]);
    const latestVersion = versions[0];
    const policy = latestVersion
      ? normalizePolicy(latestVersion.policy, { allowIncompletePreset: true })
      : null;
    const capBasisContractSum = versions.reduce(
      (max, version) => (version.contractSum > max ? version.contractSum : max),
      0n,
    );
    const capAmount = policy
      ? weightedValueToRupiah(capBasisContractSum, policy.retention.capPercentBp)
      : 0n;

    const certificateIds = [
      ...new Set(
        entries.map((entry) => entry.certificateId).filter((id): id is string => id !== null),
      ),
    ];
    const certificates =
      certificateIds.length > 0
        ? await this.prisma.paymentCertificate.findMany({
            where: { id: { in: certificateIds } },
            select: {
              id: true,
              certificateNo: true,
              invoiceNo: true,
              issueDate: true,
              kind: true,
              releaseMilestone: true,
            },
          })
        : [];
    const certificateById = new Map(
      certificates.map((certificate) => [certificate.id, certificate] as const),
    );

    let withheldTotal = 0n;
    let releasedTotal = 0n;
    let runningBalance = 0n;
    const views: RetentionLedgerEntryView[] = entries.map((entry) => {
      if (entry.entryType === 'WITHHELD') {
        withheldTotal += entry.amount;
        runningBalance += entry.amount;
      } else {
        releasedTotal += entry.amount;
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
        certificateKind: certificate?.kind ?? null,
        certificateIssueDate: certificate ? certificate.issueDate.toISOString().slice(0, 10) : null,
        releaseMilestone: certificate?.releaseMilestone ?? null,
        runningBalance: toMoney(runningBalance),
        createdByUserId: entry.createdByUserId,
      };
    });
    const heldBalance = withheldTotal > releasedTotal ? withheldTotal - releasedTotal : 0n;
    const remainingCap = capAmount > withheldTotal ? capAmount - withheldTotal : 0n;
    return {
      contractId: contract.id,
      retentionRateBp: policy?.retention.percentBp ?? 0,
      capPercentBp: policy?.retention.capPercentBp ?? 0,
      capBasisContractSum: toMoney(capBasisContractSum),
      capAmount: toMoney(capAmount),
      withheldTotal: toMoney(withheldTotal),
      releasedTotal: toMoney(releasedTotal),
      heldBalance: toMoney(heldBalance),
      remainingCap: toMoney(remainingCap),
      entryCount: views.length,
      entries: views,
    };
  }

  async issueRelease(
    auth: AuthContext,
    contractId: string,
    dto: CreateRetentionReleaseDto,
  ): Promise<CertificateView> {
    const issueDateOnly = todayGmt7();
    const issueDate = new Date(`${issueDateOnly}T00:00:00.000Z`);
    const taxRuleSet = await this.taxRuleSets.resolveEffectiveRuleSet(issueDate);

    const certificateId = await this.prisma.$transaction(async (tx) => {
      const candidate = await tx.contract.findFirst({
        where: { id: contractId, contractorOrgId: auth.organizationId },
        select: { id: true },
      });
      if (!candidate) {
        throw ApiError.notFound('Kontrak tidak ditemukan');
      }
      await tx.$queryRaw`
        SELECT id FROM contracts WHERE id = ${candidate.id}::uuid FOR UPDATE
      `;
      const contract = await tx.contract.findUniqueOrThrow({
        where: { id: candidate.id },
        include: { project: { select: { name: true } } },
      });
      if (contract.status !== 'ACTIVE') {
        throw ApiError.conflict(
          'CONTRACT_STATE_CONFLICT',
          `Pelepasan retensi hanya dapat diterbitkan pada kontrak ACTIVE (status ${contract.status})`,
        );
      }
      const event = await tx.handoverEvent.findFirst({
        where: { contractId: contract.id, kind: dto.milestone, status: 'CONFIRMED' },
        select: { id: true },
      });
      if (!event) {
        throw ApiError.conflict(
          'RELEASE_NOT_ELIGIBLE',
          `Event ${dto.milestone} belum dikonfirmasi owner`,
          [{ field: 'milestone', reason: 'event_not_confirmed', milestone: dto.milestone }],
        );
      }
      const existingRelease = await tx.paymentCertificate.findFirst({
        where: {
          contractId: contract.id,
          kind: 'RETENTION_RELEASE',
          releaseMilestone: dto.milestone,
        },
        select: { id: true },
      });
      if (existingRelease) {
        throw ApiError.conflict(
          'RELEASE_ALREADY_ISSUED',
          `Sertifikat pelepasan retensi ${dto.milestone} sudah diterbitkan`,
          [{ field: 'milestone', reason: 'already_issued', milestone: dto.milestone }],
        );
      }
      const versions = await tx.contractVersion.findMany({
        where: { contractId: contract.id },
        orderBy: { versionNo: 'desc' },
      });
      const version = versions[0];
      if (!version) {
        throw ApiError.conflict('CONTRACT_STATE_CONFLICT', 'Versi kontrak tidak ditemukan');
      }
      const policy = normalizePolicy(version.policy, { allowIncompletePreset: true });
      const ledgerEntries = await tx.retentionLedgerEntry.findMany({
        where: { contractId: contract.id },
        select: { entryType: true, amount: true },
      });
      let withheldTotal = 0n;
      let releasedBefore = 0n;
      for (const entry of ledgerEntries) {
        if (entry.entryType === 'WITHHELD') {
          withheldTotal += entry.amount;
        } else {
          releasedBefore += entry.amount;
        }
      }
      const computation = computeRetentionRelease({
        milestone: dto.milestone,
        policy,
        withheldTotal,
        releasedBefore,
        taxRuleSet,
      });

      const capBasisContractSum = versions.reduce(
        (max, entry) => (entry.contractSum > max ? entry.contractSum : max),
        version.contractSum,
      );
      const capAmount = weightedValueToRupiah(capBasisContractSum, policy.retention.capPercentBp);
      const previousCertificate = await tx.paymentCertificate.findFirst({
        where: { contractId: contract.id },
        orderBy: [{ issueDate: 'desc' }, { createdAt: 'desc' }],
        select: { id: true },
      });
      const pcSequence = await this.sequences.next(contract.id, 'PC', tx);
      const invoiceSequence = await this.sequences.next(contract.id, 'INV', tx);
      const certificateNo = `PC-${contract.number}-${pcSequence}`;
      const invoiceNo = `INV-${contract.number}-${invoiceSequence}`;
      const dueDate = new Date(issueDate.getTime() + policy.paymentTermsDays * 24 * 60 * 60 * 1000);
      const snapshot = {
        engine: jsonBigInt(computation),
        milestone: dto.milestone,
        issueDate: issueDateOnly,
        policyPresetCode: policy.presetCode,
        retention: {
          capBasisContractSum: capBasisContractSum.toString(),
          capAmount: capAmount.toString(),
          retentionRateBp: policy.retention.percentBp,
          capPercentBp: policy.retention.capPercentBp,
          phoReleaseBp: policy.retention.phoReleaseBp,
          fhoReleaseBp: policy.retention.fhoReleaseBp,
        },
      };
      const certificate = await tx.paymentCertificate.create({
        data: {
          contractId: contract.id,
          contractVersionId: version.id,
          periodId: null,
          applicationId: null,
          applicationRevisionId: null,
          previousCertificateId: previousCertificate?.id ?? null,
          kind: 'RETENTION_RELEASE',
          releaseMilestone: dto.milestone,
          releaseAmount: computation.releaseAmount,
          certificateNo,
          invoiceNo,
          issueDate,
          dueDate,
          certifiedByUserId: null,
          issuedByUserId: auth.userId,
          currentWorkValue: 0n,
          advanceRecovery: 0n,
          retentionWithheld: 0n,
          retentionCapBasisContractSum: capBasisContractSum,
          retentionCapAmount: capAmount,
          adjustmentsInDpp: 0n,
          invoiceDpp: computation.releaseAmount,
          ppnBase: computation.ppnBase,
          ppnAmount: computation.ppnAmount,
          pphBase: computation.pphBase,
          pphAmount: computation.pphAmount,
          ppnChargedToOwner: computation.ppnChargedToOwner,
          pphDeducted: computation.pphDeducted,
          adjustmentsPostTax: 0n,
          netPayable: computation.netPayable,
          taxRuleSetId: taxRuleSet.id,
          ppnRateBp: taxRuleSet.ppnRateBp,
          ppnDppFactorNum: taxRuleSet.ppnDppFactorNum,
          ppnDppFactorDen: taxRuleSet.ppnDppFactorDen,
          pphCategory: computation.pphCategory,
          pphRateBp: computation.pphRateBp,
          snapshot: jsonBigInt(snapshot) as unknown as Prisma.InputJsonObject,
        },
      });
      await tx.retentionLedgerEntry.create({
        data: {
          contractId: contract.id,
          entryType: 'RELEASED',
          amount: computation.releaseAmount,
          certificateId: certificate.id,
          createdByUserId: auth.userId,
        },
      });
      await this.audit.record({
        auth,
        organizationId: contract.contractorOrgId,
        entityType: 'PaymentCertificate',
        entityId: certificate.id,
        action: 'certificate.issued',
        summary: `Sertifikat pelepasan retensi ${certificateNo} / invoice ${invoiceNo} (${dto.milestone}) diterbitkan`,
        metadata: {
          contractId: contract.id,
          kind: 'RETENTION_RELEASE',
          milestone: dto.milestone,
          certificateNo,
          invoiceNo,
          issueDate: issueDateOnly,
          dueDate: dueDate.toISOString().slice(0, 10),
          releaseAmount: computation.releaseAmount.toString(),
          netPayable: computation.netPayable.toString(),
          ppnAmount: computation.ppnAmount.toString(),
          pphAmount: computation.pphAmount.toString(),
          taxRuleSetId: taxRuleSet.id,
        },
        client: tx,
      });
      await this.documents.createCertificateDocuments(tx, certificate.id);
      await this.notifications.notifyContractor(tx, contract.id, {
        type: 'CERTIFICATE_ISSUED',
        title: `Sertifikat pelepasan retensi ${certificateNo} diterbitkan`,
        body: `Sertifikat ${certificateNo} / invoice ${invoiceNo} untuk proyek ${contract.project.name} telah diterbitkan.`,
        entityType: 'PaymentCertificate',
        entityId: certificate.id,
      });
      return certificate.id;
    });
    return this.certificates.get(auth, certificateId);
  }
}
