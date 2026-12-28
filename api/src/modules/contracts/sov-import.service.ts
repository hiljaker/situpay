import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { ApiError } from '../../platform/http/api-error';
import { PrismaService } from '../../platform/prisma/prisma.service';
import { sha256Hex } from '../../platform/security/token';
import { AuditService } from '../audit/audit.service';
import type { AuthContext } from '../identity/auth.types';
import {
  parseSovFile,
  type ImportIssue,
  type ImportLocale,
  type ParsedSovRow,
} from './sov-import.parser';

const IMPORT_TTL_MS = 24 * 60 * 60 * 1000;
const MAX_FILE_BYTES = 5 * 1024 * 1024;

export interface SovImportPreviewRow {
  rowNumber: number;
  code: string;
  description: string;
  category: string | null;
  measurementMode: 'QUANTITY' | 'WEIGHT';
  unit: string | null;
  quantity: string | null;
  unitRate: string | null;
  amount: number;
  sortOrder: number;
}

export interface SovImportPreviewResponse {
  importId: string;
  fileName: string;
  fileHash: string;
  locale: ImportLocale;
  totalRows: number;
  validRows: number;
  errorRows: number;
  totalAmount: number;
  rows: SovImportPreviewRow[];
  errors: ImportIssue[];
  expiresAt: Date;
}

interface StoredPreview {
  locale: ImportLocale;
  rows: SovImportPreviewRow[];
  errors: ImportIssue[];
}

function toMoney(value: bigint): number {
  if (value > BigInt(Number.MAX_SAFE_INTEGER) || value < BigInt(Number.MIN_SAFE_INTEGER)) {
    throw new Error('Nominal di luar rentang aman JSON');
  }
  return Number(value);
}

@Injectable()
export class SovImportService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  async preview(
    auth: AuthContext,
    contractId: string,
    file: { originalname: string; mimetype: string; buffer: Buffer; size: number } | undefined,
    localeRaw: string | undefined,
  ): Promise<SovImportPreviewResponse> {
    const contract = await this.getDraftContract(auth, contractId);
    if (!file || !file.buffer || file.buffer.length === 0) {
      throw ApiError.validation('File impor wajib diunggah', [
        { field: 'file', reason: 'required' },
      ]);
    }
    if (file.size > MAX_FILE_BYTES || file.buffer.length > MAX_FILE_BYTES) {
      throw new ApiError(400, 'IMPORT_FILE_TOO_LARGE', 'Ukuran file melebihi 5 MB');
    }
    const locale = this.parseLocale(localeRaw);
    const kind = this.detectKind(file.originalname, file.mimetype, file.buffer);

    const fileHash = sha256Hex(file.buffer.toString('base64'));
    const now = new Date();
    const duplicate = await this.prisma.sovImport.findFirst({
      where: {
        contractId: contract.id,
        fileHash,
        createdAt: { gte: new Date(now.getTime() - IMPORT_TTL_MS) },
        status: { in: ['PREVIEWED', 'COMMITTED'] },
      },
      select: { id: true },
    });
    if (duplicate) {
      throw ApiError.conflict(
        'IMPORT_DUPLICATE',
        'File yang sama sudah diunggah untuk kontrak ini dalam 24 jam terakhir',
      );
    }

    const existingItems = await this.prisma.sovItem.findMany({
      where: { contractId: contract.id },
      select: { code: true },
    });

    let parsed;
    try {
      parsed = await parseSovFile(
        file.buffer,
        kind,
        locale,
        existingItems.map((item) => item.code),
      );
    } catch (error) {
      const code = error instanceof Error ? error.message : 'IMPORT_PARSE_FAILED';
      if (code === 'IMPORT_TOO_MANY_ROWS') {
        throw ApiError.conflict('IMPORT_TOO_MANY_ROWS', 'File melebihi batas 5.000 baris data');
      }
      if (code.startsWith('IMPORT_MISSING_COLUMNS')) {
        const missing = code.split(':')[1] ?? '';
        throw new ApiError(400, 'IMPORT_VALIDATION_FAILED', 'Format file tidak dikenali', [
          { field: 'file', reason: 'missing_columns', columns: missing },
        ]);
      }
      throw new ApiError(
        400,
        'IMPORT_VALIDATION_FAILED',
        'File tidak dapat dibaca sebagai CSV/XLSX',
      );
    }

    const previewRows: SovImportPreviewRow[] = parsed.rows.map((row) => this.toPreviewRow(row));
    const storedPreview: StoredPreview = { locale, rows: previewRows, errors: parsed.errors };

    const imported = await this.prisma.sovImport.create({
      data: {
        contractId: contract.id,
        fileName: file.originalname.slice(0, 255),
        fileHash,
        status: 'PREVIEWED',
        preview: storedPreview as unknown as Prisma.InputJsonObject,
        totalRows: parsed.totalRows,
        validRows: parsed.rows.length,
        errorRows: new Set(parsed.errors.map((issue) => issue.rowNumber)).size,
        totalAmount: parsed.totalAmount,
        createdByUserId: auth.userId,
        expiresAt: new Date(now.getTime() + IMPORT_TTL_MS),
      },
    });

    await this.audit.record({
      auth,
      entityType: 'SovImport',
      entityId: imported.id,
      action: 'sov.import_previewed',
      summary: `Preview impor SOV ${file.originalname}`,
      metadata: {
        contractId: contract.id,
        totalRows: parsed.totalRows,
        validRows: parsed.rows.length,
        errorRows: imported.errorRows,
      },
    });

    return {
      importId: imported.id,
      fileName: imported.fileName,
      fileHash,
      locale,
      totalRows: parsed.totalRows,
      validRows: parsed.rows.length,
      errorRows: imported.errorRows,
      totalAmount: toMoney(parsed.totalAmount),
      rows: previewRows,
      errors: parsed.errors,
      expiresAt: imported.expiresAt,
    };
  }

  async commit(
    auth: AuthContext,
    contractId: string,
    importId: string,
  ): Promise<{ importId: string; imported: number; totalAmount: number }> {
    return this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM contracts WHERE id = ${contractId}::uuid FOR UPDATE`;
      const contract = await tx.contract.findFirst({
        where: { id: contractId, contractorOrgId: auth.organizationId },
      });
      if (!contract) {
        throw ApiError.notFound('Kontrak tidak ditemukan');
      }
      if (contract.status !== 'DRAFT') {
        throw ApiError.conflict(
          'CONTRACT_NOT_DRAFT',
          'SOV hanya dapat diubah saat kontrak masih draft',
        );
      }

      const imported = await tx.sovImport.findFirst({
        where: { id: importId, contractId: contract.id },
      });
      if (!imported) {
        throw ApiError.notFound('Impor SOV tidak ditemukan');
      }
      if (imported.status !== 'PREVIEWED' || imported.expiresAt.getTime() <= Date.now()) {
        if (imported.status === 'PREVIEWED') {
          await tx.sovImport.update({ where: { id: imported.id }, data: { status: 'EXPIRED' } });
        }
        throw ApiError.conflict(
          'SOV_IMPORT_EXPIRED',
          'Preview impor sudah kedaluwarsa atau sudah dipakai',
        );
      }
      if (imported.errorRows > 0) {
        throw ApiError.conflict(
          'IMPORT_VALIDATION_FAILED',
          'File memiliki baris error; perbaiki file lalu unggah ulang',
        );
      }

      const preview = imported.preview as unknown as StoredPreview;
      const rows = preview.rows ?? [];
      const codes = rows.map((row) => row.code);
      const existing = await tx.sovItem.findMany({
        where: { contractId: contract.id, code: { in: codes } },
        select: { code: true },
      });
      if (existing.length > 0) {
        throw ApiError.conflict(
          'SOV_CODE_CONFLICT',
          'Kode item SOV sudah dipakai pada kontrak ini',
          [{ field: 'code', codes: existing.map((item) => item.code) }],
        );
      }

      await tx.sovItem.createMany({
        data: rows.map((row) => ({
          contractId: contract.id,
          code: row.code,
          description: row.description,
          category: row.category,
          measurementMode: row.measurementMode,
          unit: row.unit,
          quantity: row.quantity === null ? null : new Prisma.Decimal(row.quantity),
          unitRate: row.unitRate === null ? null : new Prisma.Decimal(row.unitRate),
          amount: BigInt(row.amount),
          addedInVersionNo: 0,
          sortOrder: row.sortOrder,
        })),
      });
      await tx.sovImport.update({
        where: { id: imported.id },
        data: { status: 'COMMITTED', committedAt: new Date() },
      });
      await this.audit.record({
        auth,
        entityType: 'Contract',
        entityId: contract.id,
        action: 'sov.imported',
        summary: `Impor SOV ${imported.fileName} di-commit`,
        metadata: {
          importId: imported.id,
          imported: rows.length,
          totalAmount: imported.totalAmount.toString(),
        },
        client: tx,
      });
      return {
        importId: imported.id,
        imported: rows.length,
        totalAmount: toMoney(imported.totalAmount),
      };
    });
  }

  private parseLocale(raw: string | undefined): ImportLocale {
    if (raw === undefined || raw === '') {
      return 'id';
    }
    if (raw !== 'id' && raw !== 'en') {
      throw ApiError.validation('locale harus id atau en', [
        { field: 'locale', reason: 'invalid_locale' },
      ]);
    }
    return raw;
  }

  private detectKind(name: string, mimetype: string, buffer: Buffer): 'csv' | 'xlsx' {
    const lowerName = name.toLowerCase();
    if (
      buffer.subarray(0, 5).toString('utf8') === '%PDF-' ||
      lowerName.endsWith('.pdf') ||
      mimetype === 'application/pdf'
    ) {
      throw new ApiError(
        400,
        'IMPORT_UNSUPPORTED_FILE',
        'File PDF tidak didukung; gunakan CSV atau XLSX',
      );
    }
    const isXlsxMagic = buffer.length > 4 && buffer[0] === 0x50 && buffer[1] === 0x4b;
    if (
      lowerName.endsWith('.xlsx') ||
      mimetype === 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
    ) {
      if (!isXlsxMagic) {
        throw new ApiError(400, 'IMPORT_UNSUPPORTED_FILE', 'File XLSX tidak valid');
      }
      return 'xlsx';
    }
    if (lowerName.endsWith('.csv') || mimetype.includes('csv') || mimetype === 'text/plain') {
      return 'csv';
    }
    throw new ApiError(
      400,
      'IMPORT_UNSUPPORTED_FILE',
      'Format file tidak didukung; gunakan CSV atau XLSX',
    );
  }

  private toPreviewRow(row: ParsedSovRow): SovImportPreviewRow {
    return {
      rowNumber: row.rowNumber,
      code: row.code,
      description: row.description,
      category: row.category,
      measurementMode: row.measurementMode,
      unit: row.unit,
      quantity: row.quantity,
      unitRate: row.unitRate,
      amount: toMoney(row.amount),
      sortOrder: row.sortOrder,
    };
  }

  private async getDraftContract(auth: AuthContext, contractId: string) {
    const contract = await this.prisma.contract.findFirst({
      where: { id: contractId, contractorOrgId: auth.organizationId },
    });
    if (!contract) {
      throw ApiError.notFound('Kontrak tidak ditemukan');
    }
    if (contract.status !== 'DRAFT') {
      throw ApiError.conflict(
        'CONTRACT_NOT_DRAFT',
        'SOV hanya dapat diubah saat kontrak masih draft',
      );
    }
    return contract;
  }
}
