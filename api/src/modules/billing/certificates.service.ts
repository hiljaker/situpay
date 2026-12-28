import { Injectable } from '@nestjs/common';
import type { DocumentStatus, DocumentType, PaymentCertificateKind, Prisma } from '@prisma/client';
import { ApiError } from '../../platform/http/api-error';
import { PrismaService } from '../../platform/prisma/prisma.service';
import type { AuthContext } from '../identity/auth.types';

export interface CertificateLineView {
  id: string;
  sovItemId: string;
  code: string;
  description: string;
  measurementMode: 'QUANTITY' | 'WEIGHT';
  unit: string | null;
  prevCertifiedCumQty: string | null;
  prevCertifiedCumBp: number | null;
  prevCertifiedCumValue: number;
  certifiedCumQty: string | null;
  certifiedCumBp: number | null;
  certifiedCumValue: number;
  currentValue: number;
  note: string | null;
}

export interface CertificateAdjustmentView {
  category: 'CORRECTION' | 'PENALTY' | 'OTHER';
  description: string;
  amount: number;
  affectsInvoiceDpp: boolean;
  referenceCertificateId: string | null;
  metadata: unknown;
}

export interface CertificateDocumentView {
  id: string;
  documentType: DocumentType;
  documentNumber: string;
  revision: number;
  status: DocumentStatus;
  verificationCode: string;
  createdAt: Date;
  readyAt: Date | null;
  downloadUrl: string;
}

export interface CertificateView {
  id: string;
  contractId: string;
  contractVersionId: string | null;
  contractVersionNo: number | null;
  periodId: string | null;
  applicationId: string | null;
  applicationRevisionId: string | null;
  previousCertificateId: string | null;
  kind: PaymentCertificateKind;
  releaseMilestone: 'PHO' | 'FHO' | null;
  releaseAmount: number | null;
  certificateNo: string;
  invoiceNo: string | null;
  issueDate: string;
  dueDate: string | null;
  certifiedByUserId: string | null;
  issuedByUserId: string | null;
  paymentStatus: 'UNPAID' | 'PARTIALLY_PAID' | 'PAID';
  paidAmount: number;
  outstanding: number;
  netPayable: number;
  currentWorkValue: number;
  advanceRecovery: number;
  retentionWithheld: number;
  retentionCapBasisContractSum: number | null;
  retentionCapAmount: number | null;
  adjustmentsInDpp: number;
  invoiceDpp: number;
  ppnBase: number;
  ppnRateBp: number | null;
  ppnDppFactorNum: number | null;
  ppnDppFactorDen: number | null;
  ppnAmount: number;
  pphCategory: string | null;
  pphRateBp: number | null;
  pphBase: number;
  pphAmount: number;
  ppnChargedToOwner: number;
  pphDeducted: number;
  adjustmentsPostTax: number;
  taxRuleSet: { id: string; code: string; name: string } | null;
  lines: CertificateLineView[];
  adjustments: CertificateAdjustmentView[];
  documents: CertificateDocumentView[];
}

const CERTIFICATE_INCLUDE = {
  taxRuleSet: { select: { id: true, code: true, name: true } },
  lines: { include: { sovItem: true } },
} satisfies Prisma.PaymentCertificateInclude;

type CertificateWithDetails = Prisma.PaymentCertificateGetPayload<{
  include: typeof CERTIFICATE_INCLUDE;
}>;

function toMoney(value: bigint): number {
  if (value > BigInt(Number.MAX_SAFE_INTEGER) || value < BigInt(Number.MIN_SAFE_INTEGER)) {
    throw new Error('Nominal di luar rentang aman JSON');
  }
  return Number(value);
}

function parseSnapshotAdjustments(raw: Prisma.JsonValue | null): CertificateAdjustmentView[] {
  if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) {
    return [];
  }
  const list = (raw as Record<string, unknown>).adjustments;
  if (!Array.isArray(list)) {
    return [];
  }
  const result: CertificateAdjustmentView[] = [];
  for (const entry of list) {
    if (entry === null || typeof entry !== 'object' || Array.isArray(entry)) {
      continue;
    }
    const record = entry as Record<string, unknown>;
    const category = record.category;
    if (category !== 'CORRECTION' && category !== 'PENALTY' && category !== 'OTHER') {
      continue;
    }
    const amountRaw = record.amount;
    const amount =
      typeof amountRaw === 'string'
        ? Number(amountRaw)
        : typeof amountRaw === 'number'
          ? amountRaw
          : Number.NaN;
    if (!Number.isInteger(amount)) {
      continue;
    }
    result.push({
      category,
      description: typeof record.description === 'string' ? record.description : '',
      amount,
      affectsInvoiceDpp: record.affectsInvoiceDpp === true,
      referenceCertificateId:
        typeof record.referenceCertificateId === 'string' ? record.referenceCertificateId : null,
      metadata: record.metadata ?? null,
    });
  }
  return result;
}

@Injectable()
export class CertificatesService {
  constructor(private readonly prisma: PrismaService) {}

  async list(auth: AuthContext, contractId: string): Promise<CertificateView[]> {
    const contract = await this.prisma.contract.findFirst({
      where: { id: contractId, ...this.contractVisibilityWhere(auth) },
      select: { id: true },
    });
    if (!contract) {
      throw ApiError.notFound('Kontrak tidak ditemukan');
    }
    const certificates = await this.prisma.paymentCertificate.findMany({
      where: { contractId: contract.id },
      orderBy: [{ issueDate: 'asc' }, { createdAt: 'asc' }],
      include: CERTIFICATE_INCLUDE,
    });
    return this.toViews(certificates);
  }

  async get(auth: AuthContext, certificateId: string): Promise<CertificateView> {
    const certificate = await this.prisma.paymentCertificate.findFirst({
      where: { id: certificateId, contract: this.contractVisibilityWhere(auth) },
      include: CERTIFICATE_INCLUDE,
    });
    if (!certificate) {
      throw ApiError.notFound('Sertifikat tidak ditemukan');
    }
    const [view] = await this.toViews([certificate]);
    if (!view) {
      throw ApiError.notFound('Sertifikat tidak ditemukan');
    }
    return view;
  }

  private async toViews(certificates: CertificateWithDetails[]): Promise<CertificateView[]> {
    if (certificates.length === 0) {
      return [];
    }
    const allocations = await this.prisma.paymentAllocation.findMany({
      where: {
        certificateId: { in: certificates.map((certificate) => certificate.id) },
        payment: { status: 'ACTIVE' },
      },
      select: { certificateId: true, direction: true, amount: true },
    });
    const certificateDocuments = await this.prisma.document.findMany({
      where: {
        entityType: 'PaymentCertificate',
        entityId: { in: certificates.map((certificate) => certificate.id) },
      },
      orderBy: [{ documentType: 'asc' }, { createdAt: 'asc' }],
      select: {
        id: true,
        entityId: true,
        documentType: true,
        documentNumber: true,
        revision: true,
        status: true,
        verificationCode: true,
        createdAt: true,
        readyAt: true,
      },
    });
    const documentsByCertificate = new Map<string, CertificateDocumentView[]>();
    for (const document of certificateDocuments) {
      const entry: CertificateDocumentView = {
        id: document.id,
        documentType: document.documentType,
        documentNumber: document.documentNumber,
        revision: document.revision,
        status: document.status,
        verificationCode: document.verificationCode,
        createdAt: document.createdAt,
        readyAt: document.readyAt,
        downloadUrl: `/api/v1/documents/${document.id}/download`,
      };
      const list = documentsByCertificate.get(document.entityId) ?? [];
      list.push(entry);
      documentsByCertificate.set(document.entityId, list);
    }
    const paidByCertificate = new Map<string, bigint>();
    for (const allocation of allocations) {
      const signed = allocation.direction === 'ALLOCATE' ? allocation.amount : -allocation.amount;
      paidByCertificate.set(
        allocation.certificateId,
        (paidByCertificate.get(allocation.certificateId) ?? 0n) + signed,
      );
    }
    const versionIds = [
      ...new Set(
        certificates
          .map((certificate) => certificate.contractVersionId)
          .filter((id): id is string => id !== null),
      ),
    ];
    const versions =
      versionIds.length > 0
        ? await this.prisma.contractVersion.findMany({
            where: { id: { in: versionIds } },
            select: { id: true, versionNo: true },
          })
        : [];
    const versionNoById = new Map(versions.map((version) => [version.id, version.versionNo]));
    return certificates.map((certificate) => {
      const paidRaw = paidByCertificate.get(certificate.id) ?? 0n;
      const paid = paidRaw > 0n ? paidRaw : 0n;
      const outstandingRaw = certificate.netPayable - paid;
      const outstanding = outstandingRaw > 0n ? outstandingRaw : 0n;
      const paymentStatus: CertificateView['paymentStatus'] =
        certificate.netPayable > 0n && paid >= certificate.netPayable
          ? 'PAID'
          : paid > 0n
            ? 'PARTIALLY_PAID'
            : 'UNPAID';
      return {
        id: certificate.id,
        contractId: certificate.contractId,
        contractVersionId: certificate.contractVersionId,
        contractVersionNo: certificate.contractVersionId
          ? (versionNoById.get(certificate.contractVersionId) ?? null)
          : null,
        periodId: certificate.periodId,
        applicationId: certificate.applicationId,
        applicationRevisionId: certificate.applicationRevisionId,
        previousCertificateId: certificate.previousCertificateId,
        kind: certificate.kind,
        releaseMilestone: certificate.releaseMilestone,
        releaseAmount:
          certificate.releaseAmount === null ? null : toMoney(certificate.releaseAmount),
        certificateNo: certificate.certificateNo,
        invoiceNo: certificate.invoiceNo,
        issueDate: certificate.issueDate.toISOString().slice(0, 10),
        dueDate: certificate.dueDate ? certificate.dueDate.toISOString().slice(0, 10) : null,
        certifiedByUserId: certificate.certifiedByUserId,
        issuedByUserId: certificate.issuedByUserId,
        paymentStatus,
        paidAmount: toMoney(paid),
        outstanding: toMoney(outstanding),
        netPayable: toMoney(certificate.netPayable),
        currentWorkValue: toMoney(certificate.currentWorkValue),
        advanceRecovery: toMoney(certificate.advanceRecovery),
        retentionWithheld: toMoney(certificate.retentionWithheld),
        retentionCapBasisContractSum:
          certificate.retentionCapBasisContractSum === null
            ? null
            : toMoney(certificate.retentionCapBasisContractSum),
        retentionCapAmount:
          certificate.retentionCapAmount === null ? null : toMoney(certificate.retentionCapAmount),
        adjustmentsInDpp: toMoney(certificate.adjustmentsInDpp),
        invoiceDpp: toMoney(certificate.invoiceDpp),
        ppnBase: toMoney(certificate.ppnBase),
        ppnRateBp: certificate.ppnRateBp,
        ppnDppFactorNum: certificate.ppnDppFactorNum,
        ppnDppFactorDen: certificate.ppnDppFactorDen,
        ppnAmount: toMoney(certificate.ppnAmount),
        pphCategory: certificate.pphCategory,
        pphRateBp: certificate.pphRateBp,
        pphBase: toMoney(certificate.pphBase),
        pphAmount: toMoney(certificate.pphAmount),
        ppnChargedToOwner: toMoney(certificate.ppnChargedToOwner),
        pphDeducted: toMoney(certificate.pphDeducted),
        adjustmentsPostTax: toMoney(certificate.adjustmentsPostTax),
        taxRuleSet: certificate.taxRuleSet,
        lines: [...certificate.lines]
          .sort((a, b) => {
            const orderDiff = a.sovItem.sortOrder - b.sovItem.sortOrder;
            return orderDiff !== 0 ? orderDiff : a.sovItem.code.localeCompare(b.sovItem.code);
          })
          .map((line) => ({
            id: line.id,
            sovItemId: line.sovItemId,
            code: line.sovItem.code,
            description: line.sovItem.description,
            measurementMode: line.sovItem.measurementMode,
            unit: line.sovItem.unit,
            prevCertifiedCumQty: line.prevCertifiedCumQty?.toString() ?? null,
            prevCertifiedCumBp: line.prevCertifiedCumBp,
            prevCertifiedCumValue: toMoney(line.prevCertifiedCumValue),
            certifiedCumQty: line.certifiedCumQty?.toString() ?? null,
            certifiedCumBp: line.certifiedCumBp,
            certifiedCumValue: toMoney(line.certifiedCumValue),
            currentValue: toMoney(line.currentValue),
            note: line.note,
          })),
        adjustments: parseSnapshotAdjustments(certificate.snapshot),
        documents: documentsByCertificate.get(certificate.id) ?? [],
      };
    });
  }

  private contractVisibilityWhere(auth: AuthContext): Prisma.ContractWhereInput {
    if (auth.organizationType === 'OWNER') {
      return {
        status: { in: ['ACTIVE', 'CLOSED'] },
        project: {
          ownerOrgId: auth.organizationId,
          ownerAccess: { some: { userId: auth.userId } },
        },
      };
    }
    return { contractorOrgId: auth.organizationId };
  }
}
