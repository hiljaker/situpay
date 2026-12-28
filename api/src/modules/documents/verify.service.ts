import { Injectable } from '@nestjs/common';
import type { DocumentType } from '@prisma/client';
import { ApiError } from '../../platform/http/api-error';
import { PrismaService } from '../../platform/prisma/prisma.service';

export interface PublicVerificationView {
  status: 'VALID';
  documentType: DocumentType;
  documentNumber: string;
  revision: number;
  projectName: string;
  contractorOrgName: string;
  ownerOrgName: string | null;
  issuedAt: string;
  snapshotSha256: string;
  pdfSha256: string;
}

function asRecord(value: unknown): Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

function asString(value: unknown): string | null {
  return typeof value === 'string' && value.length > 0 ? value : null;
}

function datePart(value: unknown): string | null {
  if (typeof value !== 'string' || value.length < 10) {
    return null;
  }
  const candidate = value.slice(0, 10);
  return /^\d{4}-\d{2}-\d{2}$/.test(candidate) ? candidate : null;
}

@Injectable()
export class VerifyService {
  constructor(private readonly prisma: PrismaService) {}

  async verifyByCode(rawCode: string): Promise<PublicVerificationView> {
    const code = rawCode.trim().toUpperCase();
    if (code.length < 8) {
      throw ApiError.notFound('Dokumen tidak ditemukan atau belum terverifikasi');
    }
    const document = await this.prisma.document.findUnique({
      where: { verificationCode: code },
    });
    if (!document || document.status !== 'READY' || !document.pdfSha256) {
      throw ApiError.notFound('Dokumen tidak ditemukan atau belum terverifikasi');
    }
    const snapshot = asRecord(document.snapshot);
    const project = asRecord(snapshot.project);
    const contractor = asRecord(snapshot.contractorOrg);
    const owner = asRecord(snapshot.ownerOrg);
    const certificate = asRecord(snapshot.certificate);
    const application = asRecord(snapshot.application);
    const changeOrder = asRecord(snapshot.changeOrder);
    const issuedAt =
      datePart(certificate.issueDate) ??
      datePart(application.submittedAt) ??
      datePart(changeOrder.approvedAt) ??
      datePart(changeOrder.effectiveDate) ??
      document.createdAt.toISOString().slice(0, 10);
    return {
      status: 'VALID',
      documentType: document.documentType,
      documentNumber: document.documentNumber,
      revision: document.revision,
      projectName: asString(project.name) ?? '—',
      contractorOrgName: asString(contractor.name) ?? '—',
      ownerOrgName: asString(owner.name),
      issuedAt,
      snapshotSha256: document.snapshotSha256,
      pdfSha256: document.pdfSha256,
    };
  }
}
