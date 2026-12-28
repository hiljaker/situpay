import { Inject, Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { Prisma } from '@prisma/client';
import { pinoLogger } from '../../platform/observability/logger';
import { PrismaService } from '../../platform/prisma/prisma.service';
import { OBJECT_STORAGE, type ObjectStorage } from '../../platform/storage/object-storage';
import { JobHandlersRegistry, type JobHandler } from '../jobs/job-handlers.registry';
import { sha256Hex } from './canonical-json';
import { renderDocumentPdf } from './pdf-renderer';

function asRecord(value: unknown): Record<string, unknown> | null {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

@Injectable()
export class DocumentRenderService implements JobHandler {
  constructor(
    private readonly prisma: PrismaService,
    private readonly config: ConfigService,
    @Inject(OBJECT_STORAGE) private readonly storage: ObjectStorage,
    registry: JobHandlersRegistry,
  ) {
    registry.register('DOCUMENT_RENDER', this);
  }

  async handle(payload: Record<string, unknown>): Promise<void> {
    const documentId = payload.documentId;
    if (typeof documentId !== 'string' || documentId.length === 0) {
      throw new Error('Invalid DOCUMENT_RENDER payload');
    }
    const document = await this.prisma.document.findUnique({ where: { id: documentId } });
    if (!document) {
      throw new Error(`Dokumen tidak ditemukan: ${documentId}`);
    }
    if (document.status === 'READY') {
      return;
    }
    const snapshot = asRecord(document.snapshot);
    if (!snapshot) {
      await this.markFailed(document.id, 'Snapshot dokumen tidak valid');
      throw new Error('Snapshot dokumen tidak valid');
    }
    try {
      const pdf = await renderDocumentPdf(snapshot, {
        verificationCode: document.verificationCode,
        webUrl: this.config.get<string>('WEB_URL', 'http://localhost:3000'),
      });
      const storageKey = `${document.organizationId}/${document.contractId}/${document.documentType}/${document.documentNumber}-r${document.revision}.pdf`;
      await this.storage.putObject(storageKey, pdf, 'application/pdf');
      const pdfSha256 = sha256Hex(pdf);
      await this.prisma.document.updateMany({
        where: { id: document.id, status: { not: 'READY' } },
        data: {
          status: 'READY',
          pdfSha256,
          storageKey,
          sizeBytes: pdf.length,
          readyAt: new Date(),
          errorMessage: null,
        },
      });
    } catch (error) {
      const message = (error instanceof Error ? error.message : String(error)).slice(0, 1_000);
      await this.markFailed(document.id, message);
      pinoLogger.error(
        { event: 'document_render_failed', documentId: document.id, error: message },
        'document render failed',
      );
      throw error;
    }
  }

  private async markFailed(documentId: string, message: string): Promise<void> {
    const data: Prisma.DocumentUpdateManyMutationInput = {
      status: 'FAILED',
      errorMessage: message,
    };
    await this.prisma.document.updateMany({
      where: { id: documentId, status: { not: 'READY' } },
      data,
    });
  }
}
