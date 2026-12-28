import { Inject, Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { Document, DocumentStatus, DocumentType, Prisma } from '@prisma/client';
import { ApiError } from '../../platform/http/api-error';
import { OBJECT_STORAGE, type ObjectStorage } from '../../platform/storage/object-storage';
import { PrismaService } from '../../platform/prisma/prisma.service';
import { AuditService } from '../audit/audit.service';
import type { AuthContext } from '../identity/auth.types';
import { snapshotSha256 } from './canonical-json';
import type { ListDocumentsQueryDto } from './dto/list-documents.dto';
import type { ReissueDocumentDto } from './dto/reissue-document.dto';
import { generateVerificationCode } from './verification-code';

export interface DocumentView {
  id: string;
  contractId: string;
  documentType: DocumentType;
  documentNumber: string;
  revision: number;
  previousRevisionDocumentId: string | null;
  revisionReason: string | null;
  reissuedByUserId: string | null;
  entityType: string;
  entityId: string;
  status: DocumentStatus;
  verificationCode: string;
  verifyUrl: string;
  downloadUrl: string;
  snapshotSha256: string;
  pdfSha256: string | null;
  sizeBytes: number | null;
  errorMessage: string | null;
  createdAt: Date;
  readyAt: Date | null;
}

interface CreateDocumentInput {
  organizationId: string;
  contractId: string;
  documentType: DocumentType;
  documentNumber: string;
  revision: number;
  previousRevisionDocumentId?: string | null;
  revisionReason?: string | null;
  reissuedByUserId?: string | null;
  entityType: string;
  entityId: string;
  snapshot: Record<string, unknown>;
}

type Tx = Prisma.TransactionClient;

function toNumber(value: bigint): number {
  if (value > BigInt(Number.MAX_SAFE_INTEGER) || value < BigInt(Number.MIN_SAFE_INTEGER)) {
    throw new Error('Nominal di luar rentang aman JSON');
  }
  return Number(value);
}

function dateOnly(date: Date): string {
  return date.toISOString().slice(0, 10);
}

function decimalString(value: { toString(): string } | null): string | null {
  return value === null ? null : value.toString();
}

function safeBigInt(value: unknown): bigint {
  if (typeof value === 'bigint') {
    return value;
  }
  if (typeof value === 'string' && /^-?\d+$/.test(value)) {
    return BigInt(value);
  }
  if (typeof value === 'number' && Number.isSafeInteger(value)) {
    return BigInt(value);
  }
  return 0n;
}

function party(org: { name: string; address: string | null; taxId: string | null } | null) {
  return org ? { name: org.name, address: org.address, taxId: org.taxId } : null;
}

interface ActorSummary {
  name: string | null;
}

@Injectable()
export class DocumentsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly config: ConfigService,
    private readonly audit: AuditService,
    @Inject(OBJECT_STORAGE) private readonly storage: ObjectStorage,
  ) {}

  private webUrl(): string {
    return this.config.get<string>('WEB_URL', 'http://localhost:3000');
  }

  async listForEntity(auth: AuthContext, query: ListDocumentsQueryDto): Promise<DocumentView[]> {
    await this.assertEntityVisible(auth, query.entityType, query.entityId);
    const documents = await this.prisma.document.findMany({
      where: { entityType: query.entityType, entityId: query.entityId },
      orderBy: [
        { documentType: 'asc' },
        { documentNumber: 'asc' },
        { revision: 'asc' },
        { createdAt: 'asc' },
      ],
    });
    return documents.map((document) => this.toView(document));
  }

  async getById(auth: AuthContext, documentId: string): Promise<DocumentView> {
    const document = await this.prisma.document.findUnique({ where: { id: documentId } });
    if (!document) {
      throw ApiError.notFound('Dokumen tidak ditemukan');
    }
    await this.assertEntityVisible(
      auth,
      this.requireEntityType(document.entityType),
      document.entityId,
    );
    return this.toView(document);
  }

  async getDownloadUrl(auth: AuthContext, documentId: string): Promise<string> {
    const document = await this.prisma.document.findUnique({ where: { id: documentId } });
    if (!document) {
      throw ApiError.notFound('Dokumen tidak ditemukan');
    }
    await this.assertEntityVisible(
      auth,
      this.requireEntityType(document.entityType),
      document.entityId,
    );
    if (document.status !== 'READY' || !document.storageKey) {
      throw ApiError.conflict(
        'DOCUMENT_NOT_READY',
        `Dokumen berstatus ${document.status} belum dapat diunduh`,
        [{ field: 'status', reason: 'not_ready', status: document.status }],
      );
    }
    return this.storage.getSignedUrl(document.storageKey, 300);
  }

  private requireEntityType(entityType: string): ListDocumentsQueryDto['entityType'] {
    if (
      entityType === 'PaymentApplication' ||
      entityType === 'PaymentCertificate' ||
      entityType === 'ChangeOrder'
    ) {
      return entityType;
    }
    throw ApiError.notFound('Dokumen tidak ditemukan');
  }

  async createPaymentApplicationDocument(tx: Tx, applicationId: string): Promise<Document> {
    const application = await tx.paymentApplication.findUniqueOrThrow({
      where: { id: applicationId },
      include: {
        period: true,
        contract: {
          include: {
            project: { include: { contractorOrg: true, ownerOrg: true } },
          },
        },
      },
    });
    if (!application.currentRevisionId) {
      throw new Error('Revisi pengajuan tidak ditemukan');
    }
    const revision = await tx.paymentApplicationRevision.findUniqueOrThrow({
      where: { id: application.currentRevisionId },
      include: {
        contractVersion: { select: { versionNo: true, contractSum: true } },
        measurement: { select: { id: true, revisionNo: true } },
        lines: {
          include: { sovItem: true },
          orderBy: { sortOrder: 'asc' },
        },
        adjustments: { orderBy: { sortOrder: 'asc' } },
      },
    });
    const existing = await tx.document.findUnique({
      where: {
        organizationId_documentType_documentNumber_revision: {
          organizationId: application.contract.contractorOrgId,
          documentType: 'PAYMENT_APPLICATION',
          documentNumber: application.number,
          revision: revision.revisionNo,
        },
      },
    });
    if (existing) {
      return existing;
    }
    const approvalRequest = await tx.approvalRequest.findFirst({
      where: { entityType: 'PAYMENT_APPLICATION', entityId: application.id },
      orderBy: { revisionNo: 'desc' },
      include: { steps: { orderBy: { stepNo: 'asc' } } },
    });
    const actors = await this.loadActors(tx, [
      application.createdByUserId,
      ...(approvalRequest?.steps.map((step) => step.decidedByUserId) ?? []),
    ]);
    const lines = revision.lines.map((line) => ({
      code: line.sovItem.code,
      description: line.sovItem.description,
      category: line.sovItem.category,
      measurementMode: line.sovItem.measurementMode,
      unit: line.sovItem.unit,
      quantity: decimalString(line.sovItem.quantity),
      unitRate: decimalString(line.sovItem.unitRate),
      previousCertified: {
        qty: decimalString(line.prevCertifiedCumQty),
        bp: line.prevCertifiedCumBp,
        value: toNumber(line.prevCertifiedCumValue),
      },
      claimed: {
        qty: decimalString(line.claimedCumQty),
        bp: line.claimedCumBp,
        value: toNumber(line.claimedCumValue),
      },
      currentClaimValue: toNumber(line.claimedCumValue - line.prevCertifiedCumValue),
    }));
    const claimedCumValue = revision.lines.reduce((sum, line) => sum + line.claimedCumValue, 0n);
    const prevCertifiedCumValue = revision.lines.reduce(
      (sum, line) => sum + line.prevCertifiedCumValue,
      0n,
    );
    const snapshot = {
      snapshotVersion: 1,
      documentType: 'PAYMENT_APPLICATION',
      documentNumber: application.number,
      revision: revision.revisionNo,
      contract: {
        id: application.contract.id,
        number: application.contract.number,
        title: application.contract.title,
      },
      project: {
        code: application.contract.project.code,
        name: application.contract.project.name,
        location: application.contract.project.location,
      },
      contractorOrg: party(application.contract.project.contractorOrg),
      ownerOrg: party(application.contract.project.ownerOrg),
      period: {
        id: application.period.id,
        sequence: application.period.sequence,
        label: application.period.label,
        startDate: dateOnly(application.period.startDate),
        endDate: dateOnly(application.period.endDate),
        cutoffDate: dateOnly(application.period.cutoffDate),
      },
      contractVersion: {
        versionNo: revision.contractVersion.versionNo,
        contractSum: toNumber(revision.contractVersion.contractSum),
      },
      measurement: {
        id: revision.measurement.id,
        revisionNo: revision.measurement.revisionNo,
      },
      application: {
        id: application.id,
        number: application.number,
        status: application.status,
        changeReason: revision.changeReason,
        submittedAt: application.submittedAt?.toISOString() ?? null,
        submittedBy: this.actorOf(actors, application.createdByUserId),
      },
      approvals:
        approvalRequest?.steps.map((step) => ({
          stepNo: step.stepNo,
          role: step.requiredRole,
          status: step.status,
          actor: this.actorOf(actors, step.decidedByUserId),
          decidedAt: step.decidedAt?.toISOString() ?? null,
          comment: step.comment,
        })) ?? [],
      lines,
      adjustments: revision.adjustments.map((adjustment) => ({
        category: adjustment.category,
        description: adjustment.description,
        amount: toNumber(adjustment.amount),
        affectsInvoiceDpp: adjustment.affectsInvoiceDpp,
        referenceCertificateId: adjustment.referenceCertificateId,
      })),
      totals: {
        claimedCumValue: toNumber(claimedCumValue),
        prevCertifiedCumValue: toNumber(prevCertifiedCumValue),
        claimedCurrentValue: toNumber(claimedCumValue - prevCertifiedCumValue),
      },
    };
    return this.createDocument(tx, {
      organizationId: application.contract.contractorOrgId,
      contractId: application.contractId,
      documentType: 'PAYMENT_APPLICATION',
      documentNumber: application.number,
      revision: revision.revisionNo,
      entityType: 'PaymentApplication',
      entityId: application.id,
      snapshot,
    });
  }

  async createCertificateDocuments(tx: Tx, certificateId: string): Promise<Document[]> {
    const certificate = await tx.paymentCertificate.findUniqueOrThrow({
      where: { id: certificateId },
      include: {
        contract: {
          include: {
            project: { include: { contractorOrg: true, ownerOrg: true } },
          },
        },
        taxRuleSet: { select: { code: true, name: true } },
        lines: { include: { sovItem: true } },
      },
    });
    const contractVersion = certificate.contractVersionId
      ? await tx.contractVersion.findUnique({
          where: { id: certificate.contractVersionId },
          select: { versionNo: true },
        })
      : null;
    const isRelease = certificate.kind === 'RETENTION_RELEASE';
    const documentNumber = certificate.certificateNo;
    const certificateDocType: DocumentType = isRelease
      ? 'RETENTION_RELEASE_CERTIFICATE'
      : 'PAYMENT_CERTIFICATE';
    const invoiceDocType: DocumentType = isRelease ? 'RETENTION_RELEASE_INVOICE' : 'INVOICE';
    const existing = await tx.document.findMany({
      where: {
        organizationId: certificate.contract.contractorOrgId,
        entityType: 'PaymentCertificate',
        entityId: certificate.id,
      },
    });
    if (existing.length >= 2) {
      return existing;
    }

    const progressApplication = certificate.applicationId
      ? await tx.paymentApplication.findUnique({
          where: { id: certificate.applicationId },
          select: { id: true, number: true, certifiedAt: true },
        })
      : null;
    const applicationRevision = certificate.applicationRevisionId
      ? await tx.paymentApplicationRevision.findUnique({
          where: { id: certificate.applicationRevisionId },
          include: { adjustments: { orderBy: { sortOrder: 'asc' } } },
        })
      : null;
    const approvalRequest = certificate.applicationId
      ? await tx.approvalRequest.findFirst({
          where: { entityType: 'PAYMENT_APPLICATION', entityId: certificate.applicationId },
          orderBy: { revisionNo: 'desc' },
          include: { steps: { orderBy: { stepNo: 'asc' } } },
        })
      : null;
    const confirmedEvent =
      isRelease && certificate.releaseMilestone
        ? await tx.handoverEvent.findFirst({
            where: {
              contractId: certificate.contractId,
              kind: certificate.releaseMilestone,
              status: 'CONFIRMED',
            },
            orderBy: { createdAt: 'desc' },
            select: { id: true, eventDate: true, confirmedAt: true },
          })
        : null;
    const actors = await this.loadActors(tx, [
      certificate.certifiedByUserId,
      certificate.issuedByUserId,
      ...(approvalRequest?.steps.map((step) => step.decidedByUserId) ?? []),
    ]);

    const rawSnapshot =
      certificate.snapshot !== null &&
      typeof certificate.snapshot === 'object' &&
      !Array.isArray(certificate.snapshot)
        ? (certificate.snapshot as Record<string, unknown>)
        : {};
    const engine =
      rawSnapshot.engine !== null &&
      typeof rawSnapshot.engine === 'object' &&
      !Array.isArray(rawSnapshot.engine)
        ? (rawSnapshot.engine as Record<string, unknown>)
        : {};
    const withheldTotal = safeBigInt(engine.withheldTotal);
    const releasedBefore = safeBigInt(engine.releasedBefore);
    const heldBalanceBefore = safeBigInt(engine.heldBalance);
    const releaseAmount = certificate.releaseAmount ?? 0n;

    const summary = {
      currentWorkValue: toNumber(certificate.currentWorkValue),
      advanceRecovery: toNumber(certificate.advanceRecovery),
      retentionWithheld: toNumber(certificate.retentionWithheld),
      retentionCapBasisContractSum:
        certificate.retentionCapBasisContractSum === null
          ? null
          : toNumber(certificate.retentionCapBasisContractSum),
      retentionCapAmount:
        certificate.retentionCapAmount === null ? null : toNumber(certificate.retentionCapAmount),
      adjustmentsInDpp: toNumber(certificate.adjustmentsInDpp),
      invoiceDpp: toNumber(certificate.invoiceDpp),
      ppnBase: toNumber(certificate.ppnBase),
      ppnRateBp: certificate.ppnRateBp,
      ppnDppFactorNum: certificate.ppnDppFactorNum,
      ppnDppFactorDen: certificate.ppnDppFactorDen,
      ppnAmount: toNumber(certificate.ppnAmount),
      ppnChargedToOwner: toNumber(certificate.ppnChargedToOwner),
      pphCategory: certificate.pphCategory,
      pphRateBp: certificate.pphRateBp,
      pphBase: toNumber(certificate.pphBase),
      pphAmount: toNumber(certificate.pphAmount),
      pphDeducted: toNumber(certificate.pphDeducted),
      adjustmentsPostTax: toNumber(certificate.adjustmentsPostTax),
      netPayable: toNumber(certificate.netPayable),
    };
    const baseSnapshot: Record<string, unknown> = {
      snapshotVersion: 1,
      contract: {
        id: certificate.contract.id,
        number: certificate.contract.number,
        title: certificate.contract.title,
      },
      project: {
        code: certificate.contract.project.code,
        name: certificate.contract.project.name,
        location: certificate.contract.project.location,
      },
      contractorOrg: party(certificate.contract.project.contractorOrg),
      ownerOrg: party(certificate.contract.project.ownerOrg),
      certificate: isRelease
        ? {
            kind: certificate.kind,
            certificateNo: certificate.certificateNo,
            invoiceNo: certificate.invoiceNo,
            issueDate: dateOnly(certificate.issueDate),
            dueDate: certificate.dueDate ? dateOnly(certificate.dueDate) : null,
            contractVersionNo: contractVersion?.versionNo ?? null,
            releaseMilestone: certificate.releaseMilestone,
          }
        : {
            kind: certificate.kind,
            certificateNo: certificate.certificateNo,
            invoiceNo: certificate.invoiceNo,
            issueDate: dateOnly(certificate.issueDate),
            dueDate: certificate.dueDate ? dateOnly(certificate.dueDate) : null,
            contractVersionNo: contractVersion?.versionNo ?? null,
            applicationId: progressApplication?.id ?? null,
            applicationNumber: progressApplication?.number ?? null,
            applicationRevisionNo: applicationRevision?.revisionNo ?? null,
          },
      taxRuleSet: certificate.taxRuleSet
        ? { code: certificate.taxRuleSet.code, name: certificate.taxRuleSet.name }
        : null,
      summary,
      actors: {
        certifiedBy: this.actorOf(actors, certificate.certifiedByUserId),
        certifiedAt: progressApplication?.certifiedAt?.toISOString() ?? null,
        issuedAt: certificate.createdAt.toISOString(),
        issuedBy: this.actorOf(actors, certificate.issuedByUserId),
        approvals:
          approvalRequest?.steps.map((step) => ({
            stepNo: step.stepNo,
            role: step.requiredRole,
            status: step.status,
            actor: this.actorOf(actors, step.decidedByUserId),
            decidedAt: step.decidedAt?.toISOString() ?? null,
          })) ?? [],
      },
    };
    const progressDetails = isRelease
      ? {
          retention: {
            withheldTotal: toNumber(withheldTotal),
            releasedBefore: toNumber(releasedBefore),
            heldBalanceBefore: toNumber(heldBalanceBefore),
            releaseAmount: toNumber(releaseAmount),
            heldBalanceAfter: toNumber(
              heldBalanceBefore > releaseAmount ? heldBalanceBefore - releaseAmount : 0n,
            ),
          },
          event: confirmedEvent
            ? {
                id: confirmedEvent.id,
                eventDate: dateOnly(confirmedEvent.eventDate),
                confirmedAt: confirmedEvent.confirmedAt?.toISOString() ?? null,
              }
            : null,
        }
      : {
          lines: [...certificate.lines]
            .sort((a, b) => {
              const orderDiff = a.sovItem.sortOrder - b.sovItem.sortOrder;
              return orderDiff !== 0 ? orderDiff : a.sovItem.code.localeCompare(b.sovItem.code);
            })
            .map((line) => ({
              code: line.sovItem.code,
              description: line.sovItem.description,
              unit: line.sovItem.unit,
              measurementMode: line.sovItem.measurementMode,
              previousCertified: {
                qty: decimalString(line.prevCertifiedCumQty),
                bp: line.prevCertifiedCumBp,
                value: toNumber(line.prevCertifiedCumValue),
              },
              certified: {
                qty: decimalString(line.certifiedCumQty),
                bp: line.certifiedCumBp,
                value: toNumber(line.certifiedCumValue),
              },
              currentValue: toNumber(line.currentValue),
              note: line.note,
            })),
          adjustments:
            applicationRevision?.adjustments.map((adjustment) => ({
              category: adjustment.category,
              description: adjustment.description,
              amount: toNumber(adjustment.amount),
              affectsInvoiceDpp: adjustment.affectsInvoiceDpp,
            })) ?? [],
        };
    const certificateSnapshot = {
      ...baseSnapshot,
      documentType: certificateDocType,
      documentNumber,
      revision: 1,
      ...progressDetails,
    };
    const invoiceNumber = certificate.invoiceNo ?? certificate.certificateNo;
    const invoiceSnapshot = {
      ...baseSnapshot,
      documentType: invoiceDocType,
      documentNumber: invoiceNumber,
      revision: 1,
      ...progressDetails,
    };
    const created: Document[] = [];
    const certificateDoc = await this.createDocument(tx, {
      organizationId: certificate.contract.contractorOrgId,
      contractId: certificate.contractId,
      documentType: certificateDocType,
      documentNumber,
      revision: 1,
      entityType: 'PaymentCertificate',
      entityId: certificate.id,
      snapshot: certificateSnapshot,
    });
    created.push(certificateDoc);
    const invoiceDoc = await this.createDocument(tx, {
      organizationId: certificate.contract.contractorOrgId,
      contractId: certificate.contractId,
      documentType: invoiceDocType,
      documentNumber: invoiceNumber,
      revision: 1,
      entityType: 'PaymentCertificate',
      entityId: certificate.id,
      snapshot: invoiceSnapshot,
    });
    created.push(invoiceDoc);
    return created;
  }

  async createChangeOrderDocument(tx: Tx, changeOrderId: string): Promise<Document> {
    const order = await tx.changeOrder.findUniqueOrThrow({
      where: { id: changeOrderId },
      include: {
        lines: { orderBy: { sortOrder: 'asc' } },
        contract: {
          include: {
            project: { include: { contractorOrg: true, ownerOrg: true } },
          },
        },
      },
    });
    const existing = await tx.document.findUnique({
      where: {
        organizationId_documentType_documentNumber_revision: {
          organizationId: order.contract.contractorOrgId,
          documentType: 'CHANGE_ORDER',
          documentNumber: order.number,
          revision: 1,
        },
      },
    });
    if (existing) {
      return existing;
    }
    const newVersion = await tx.contractVersion.findFirst({
      where: { contractId: order.contractId, sourceChangeOrderId: order.id },
      orderBy: { versionNo: 'desc' },
    });
    const previousVersion =
      newVersion && newVersion.versionNo > 0
        ? await tx.contractVersion.findUnique({
            where: {
              contractId_versionNo: {
                contractId: order.contractId,
                versionNo: newVersion.versionNo - 1,
              },
            },
          })
        : null;
    const approvalRequest = await tx.approvalRequest.findFirst({
      where: { entityType: 'CHANGE_ORDER', entityId: order.id },
      orderBy: { revisionNo: 'desc' },
      include: { steps: { orderBy: { stepNo: 'asc' } } },
    });
    const actors = await this.loadActors(tx, [
      order.ownerDecidedByUserId,
      ...(approvalRequest?.steps.map((step) => step.decidedByUserId) ?? []),
    ]);
    const snapshot = {
      snapshotVersion: 1,
      documentType: 'CHANGE_ORDER',
      documentNumber: order.number,
      revision: 1,
      contract: {
        id: order.contract.id,
        number: order.contract.number,
        title: order.contract.title,
      },
      project: {
        code: order.contract.project.code,
        name: order.contract.project.name,
        location: order.contract.project.location,
      },
      contractorOrg: party(order.contract.project.contractorOrg),
      ownerOrg: party(order.contract.project.ownerOrg),
      changeOrder: {
        id: order.id,
        number: order.number,
        title: order.title,
        reason: order.reason,
        effectiveDate: order.effectiveDate ? dateOnly(order.effectiveDate) : null,
        revisionNo: order.revisionNo,
        status: order.status,
        approvedAt: order.approvedAt?.toISOString() ?? null,
        ownerDecisionComment: order.ownerDecisionComment,
      },
      contractVersion: {
        previousVersionNo: previousVersion?.versionNo ?? null,
        previousContractSum:
          previousVersion === null
            ? toNumber(order.contract.baselineContractSum)
            : toNumber(previousVersion.contractSum),
        newVersionNo: newVersion?.versionNo ?? null,
        newContractSum: newVersion ? toNumber(newVersion.contractSum) : null,
      },
      lines: order.lines.map((line) => ({
        code: line.sovCode,
        description: line.description,
        category: line.category,
        measurementMode: line.measurementMode,
        unit: line.unit,
        quantity: decimalString(line.quantity),
        unitRate: decimalString(line.unitRate),
        amount: toNumber(line.amount),
      })),
      actors: {
        approvals:
          approvalRequest?.steps.map((step) => ({
            stepNo: step.stepNo,
            role: step.requiredRole,
            status: step.status,
            actor: this.actorOf(actors, step.decidedByUserId),
            decidedAt: step.decidedAt?.toISOString() ?? null,
            comment: step.comment,
          })) ?? [],
        ownerDecidedBy: this.actorOf(actors, order.ownerDecidedByUserId),
        ownerDecidedAt: order.ownerDecidedAt?.toISOString() ?? null,
      },
    };
    return this.createDocument(tx, {
      organizationId: order.contract.contractorOrgId,
      contractId: order.contractId,
      documentType: 'CHANGE_ORDER',
      documentNumber: order.number,
      revision: 1,
      entityType: 'ChangeOrder',
      entityId: order.id,
      snapshot,
    });
  }

  async reissue(
    auth: AuthContext,
    documentId: string,
    dto: ReissueDocumentDto,
  ): Promise<DocumentView> {
    const reason = dto.reason.trim();
    if (reason.length < 5) {
      throw ApiError.validation('Alasan revisi minimal 5 karakter', [
        { field: 'reason', reason: 'too_short' },
      ]);
    }
    const created = await this.prisma.$transaction(async (tx) => {
      const candidate = await tx.document.findUnique({
        where: { id: documentId },
        select: { id: true, organizationId: true },
      });
      if (!candidate || candidate.organizationId !== auth.organizationId) {
        throw ApiError.notFound('Dokumen tidak ditemukan');
      }
      await tx.$queryRaw`
        SELECT id FROM documents WHERE id = ${candidate.id}::uuid FOR UPDATE
      `;
      const source = await tx.document.findUniqueOrThrow({ where: { id: candidate.id } });
      if (source.status !== 'READY') {
        throw ApiError.conflict(
          'DOCUMENT_NOT_READY',
          `Hanya dokumen READY yang dapat direvisi (status ${source.status})`,
          [{ field: 'status', reason: 'not_ready', status: source.status }],
        );
      }
      const latest = await tx.document.findFirst({
        where: {
          organizationId: source.organizationId,
          documentType: source.documentType,
          documentNumber: source.documentNumber,
        },
        orderBy: { revision: 'desc' },
        select: { revision: true, id: true },
      });
      if (latest && latest.revision > source.revision) {
        throw ApiError.conflict(
          'DOCUMENT_REVISION_CONFLICT',
          'Revisi yang lebih baru sudah ada; terbitkan revisi dari dokumen terbaru',
          [
            {
              field: 'revision',
              reason: 'newer_revision_exists',
              latestRevision: latest.revision,
              latestDocumentId: latest.id,
            },
          ],
        );
      }
      const newRevision = source.revision + 1;
      const actor = await tx.user.findUnique({
        where: { id: auth.userId },
        select: { name: true },
      });
      const sourceSnapshot =
        source.snapshot !== null &&
        typeof source.snapshot === 'object' &&
        !Array.isArray(source.snapshot)
          ? (source.snapshot as Record<string, unknown>)
          : {};
      const snapshot: Record<string, unknown> = {
        ...sourceSnapshot,
        revision: newRevision,
        previousRevision: source.revision,
        previousSnapshotSha256: source.snapshotSha256,
        reissue: {
          reason,
          reissuedBy: { name: actor?.name ?? null },
          reissuedAt: new Date().toISOString(),
        },
      };
      const createdDocument = await this.createDocument(tx, {
        organizationId: source.organizationId,
        contractId: source.contractId,
        documentType: source.documentType,
        documentNumber: source.documentNumber,
        revision: newRevision,
        previousRevisionDocumentId: source.id,
        revisionReason: reason,
        reissuedByUserId: auth.userId,
        entityType: source.entityType,
        entityId: source.entityId,
        snapshot,
      });
      await this.audit.record({
        auth,
        organizationId: source.organizationId,
        entityType: 'Document',
        entityId: createdDocument.id,
        action: 'document.reissued',
        summary: `Revisi dokumen ${source.documentNumber} r${newRevision} diterbitkan`,
        metadata: {
          documentId: createdDocument.id,
          previousDocumentId: source.id,
          contractId: source.contractId,
          documentType: source.documentType,
          documentNumber: source.documentNumber,
          previousRevision: source.revision,
          revision: newRevision,
          reason,
        },
        client: tx,
      });
      return createdDocument;
    });
    return this.toView(created);
  }

  private async createDocument(tx: Tx, input: CreateDocumentInput): Promise<Document> {
    const hash = snapshotSha256(input.snapshot);
    let verificationCode = generateVerificationCode();
    while (await tx.document.findUnique({ where: { verificationCode }, select: { id: true } })) {
      verificationCode = generateVerificationCode();
    }
    const document = await tx.document.create({
      data: {
        organizationId: input.organizationId,
        contractId: input.contractId,
        documentType: input.documentType,
        documentNumber: input.documentNumber,
        revision: input.revision,
        previousRevisionDocumentId: input.previousRevisionDocumentId ?? null,
        revisionReason: input.revisionReason ?? null,
        reissuedByUserId: input.reissuedByUserId ?? null,
        entityType: input.entityType,
        entityId: input.entityId,
        snapshot: input.snapshot as unknown as Prisma.InputJsonObject,
        snapshotSha256: hash,
        status: 'PENDING',
        verificationCode,
      },
    });
    await tx.job.create({
      data: {
        type: 'DOCUMENT_RENDER',
        payload: {
          documentId: document.id,
          organizationId: input.organizationId,
          contractId: input.contractId,
        },
        maxAttempts: 5,
      },
    });
    return document;
  }

  private async loadActors(
    tx: Tx,
    userIds: (string | null | undefined)[],
  ): Promise<Map<string, ActorSummary>> {
    const ids = [...new Set(userIds.filter((id): id is string => typeof id === 'string'))];
    if (ids.length === 0) {
      return new Map();
    }
    const users = await tx.user.findMany({
      where: { id: { in: ids } },
      select: { id: true, name: true },
    });
    return new Map(users.map((user) => [user.id, { name: user.name }] as const));
  }

  private actorOf(
    actors: Map<string, ActorSummary>,
    userId: string | null | undefined,
  ): ActorSummary | null {
    if (!userId) {
      return null;
    }
    return actors.get(userId) ?? null;
  }

  private toView(document: Document): DocumentView {
    return {
      id: document.id,
      contractId: document.contractId,
      documentType: document.documentType,
      documentNumber: document.documentNumber,
      revision: document.revision,
      previousRevisionDocumentId: document.previousRevisionDocumentId,
      revisionReason: document.revisionReason,
      reissuedByUserId: document.reissuedByUserId,
      entityType: document.entityType,
      entityId: document.entityId,
      status: document.status,
      verificationCode: document.verificationCode,
      verifyUrl: `${this.webUrl()}/verify/${document.verificationCode}`,
      downloadUrl: `/api/v1/documents/${document.id}/download`,
      snapshotSha256: document.snapshotSha256,
      pdfSha256: document.pdfSha256,
      sizeBytes: document.sizeBytes,
      errorMessage: document.errorMessage,
      createdAt: document.createdAt,
      readyAt: document.readyAt,
    };
  }

  private async assertEntityVisible(
    auth: AuthContext,
    entityType: ListDocumentsQueryDto['entityType'],
    entityId: string,
  ): Promise<void> {
    if (entityType === 'PaymentApplication') {
      if (auth.organizationType === 'OWNER') {
        const application = await this.prisma.paymentApplication.findFirst({
          where: {
            id: entityId,
            contract: {
              status: { in: ['ACTIVE', 'CLOSED'] },
              project: {
                ownerOrgId: auth.organizationId,
                ownerAccess: { some: { userId: auth.userId } },
              },
            },
          },
          select: { id: true, status: true },
        });
        if (!application) {
          throw ApiError.notFound('Pengajuan pembayaran tidak ditemukan');
        }
        const statusVisible = ['OWNER_REVIEW', 'CERTIFIED', 'REJECTED', 'CANCELLED'].includes(
          application.status,
        );
        if (statusVisible) {
          return;
        }
        if (application.status === 'CHANGES_REQUESTED') {
          const approved = await this.prisma.approvalRequest.findFirst({
            where: {
              entityType: 'PAYMENT_APPLICATION',
              entityId: application.id,
              status: 'APPROVED',
            },
            select: { id: true },
          });
          if (approved) {
            return;
          }
        }
        throw ApiError.notFound('Pengajuan pembayaran tidak ditemukan');
      }
      const application = await this.prisma.paymentApplication.findFirst({
        where: { id: entityId, contract: { contractorOrgId: auth.organizationId } },
        select: { id: true },
      });
      if (!application) {
        throw ApiError.notFound('Pengajuan pembayaran tidak ditemukan');
      }
      return;
    }
    if (entityType === 'PaymentCertificate') {
      const certificate = await this.prisma.paymentCertificate.findFirst({
        where:
          auth.organizationType === 'OWNER'
            ? {
                id: entityId,
                contract: {
                  status: { in: ['ACTIVE', 'CLOSED'] },
                  project: {
                    ownerOrgId: auth.organizationId,
                    ownerAccess: { some: { userId: auth.userId } },
                  },
                },
              }
            : { id: entityId, contract: { contractorOrgId: auth.organizationId } },
        select: { id: true },
      });
      if (!certificate) {
        throw ApiError.notFound('Sertifikat tidak ditemukan');
      }
      return;
    }
    const order = await this.prisma.changeOrder.findFirst({
      where:
        auth.organizationType === 'OWNER'
          ? {
              id: entityId,
              status: { notIn: ['DRAFT', 'INTERNAL_REVIEW'] },
              contract: {
                project: {
                  ownerOrgId: auth.organizationId,
                  ownerAccess: { some: { userId: auth.userId } },
                },
              },
            }
          : { id: entityId, contract: { contractorOrgId: auth.organizationId } },
      select: { id: true },
    });
    if (!order) {
      throw ApiError.notFound('Addendum tidak ditemukan');
    }
  }
}
