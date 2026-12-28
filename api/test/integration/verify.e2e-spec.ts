import { createHash, randomUUID } from 'node:crypto';
import type { NestExpressApplication } from '@nestjs/platform-express';
import request from 'supertest';
import { snapshotSha256 } from '../../src/modules/documents/canonical-json';
import { generateVerificationCode } from '../../src/modules/documents/verification-code';
import { WorkerService } from '../../src/modules/jobs/worker.service';
import { RateLimitService } from '../../src/platform/http/rate-limit.service';
import { PrismaService } from '../../src/platform/prisma/prisma.service';
import {
  InMemoryObjectStorage,
  OBJECT_STORAGE,
  type ObjectStorage,
} from '../../src/platform/storage/object-storage';
import { createTestApp, resetDatabase } from '../test-app';

const suffix = () => `${Date.now()}-${Math.random().toString(36).slice(2)}`;

function sha256(buffer: Buffer): string {
  return createHash('sha256').update(buffer).digest('hex');
}

describe('Public document verification /verify/{code} (e2e)', () => {
  let app: NestExpressApplication;
  let prisma: PrismaService;
  let worker: WorkerService;
  let storage: InMemoryObjectStorage;

  beforeAll(async () => {
    const created = await createTestApp();
    app = created.app;
    prisma = created.prisma;
    worker = app.get(WorkerService);
    const resolved = app.get<ObjectStorage>(OBJECT_STORAGE);
    if (!(resolved instanceof InMemoryObjectStorage)) {
      throw new Error('Test object storage harus InMemoryObjectStorage');
    }
    storage = resolved;
  });

  beforeEach(async () => {
    await resetDatabase(prisma);
    storage.clear();
    app.get(RateLimitService).reset();
  });

  afterAll(async () => {
    await app.close();
  });

  async function seedDocument(documentNumber: string, status: 'PENDING' | 'FAILED' = 'PENDING') {
    const label = suffix().slice(-6);
    const org = await prisma.organization.create({
      data: { type: 'CONTRACTOR', name: 'PT Verifikasi' },
    });
    const project = await prisma.project.create({
      data: { contractorOrgId: org.id, code: `PRJ-V-${label}`, name: 'Proyek Verifikasi' },
    });
    const contract = await prisma.contract.create({
      data: {
        projectId: project.id,
        contractorOrgId: org.id,
        number: `KTR-V-${label}`,
        title: 'Kontrak Verifikasi',
        status: 'ACTIVE',
        baselineContractSum: 1_000_000_000n,
        startDate: new Date('2026-01-01T00:00:00.000Z'),
        plannedCompletionDate: new Date('2027-12-31T00:00:00.000Z'),
      },
    });
    const snapshot = {
      snapshotVersion: 1,
      documentType: 'PAYMENT_CERTIFICATE',
      documentNumber,
      revision: 1,
      contract: { id: contract.id, number: contract.number, title: contract.title },
      project: { code: project.code, name: 'Proyek Verifikasi', location: null },
      contractorOrg: { name: 'PT Verifikasi', address: null, taxId: null },
      ownerOrg: { name: 'PT Owner Verifikasi', address: null, taxId: null },
      certificate: {
        kind: 'PROGRESS',
        certificateNo: documentNumber,
        invoiceNo: `INV-${documentNumber}`,
        issueDate: '2026-12-31',
        dueDate: '2027-01-30',
        contractVersionNo: 0,
        applicationNumber: 'PA-V-1',
        applicationRevisionNo: 1,
      },
      lines: [
        {
          code: '1.1',
          description: 'Pekerjaan rahasia',
          unit: 'ls',
          measurementMode: 'QUANTITY',
          previousCertified: { qty: '0', bp: null, value: 0 },
          certified: { qty: '10', bp: null, value: 10_000_000 },
          currentValue: 10_000_000,
          note: null,
        },
      ],
      adjustments: [],
      summary: {
        currentWorkValue: 10_000_000,
        advanceRecovery: 2_000_000,
        retentionWithheld: 500_000,
        adjustmentsInDpp: 0,
        invoiceDpp: 7_500_000,
        ppnAmount: 825_000,
        ppnChargedToOwner: 825_000,
        pphDeducted: 198_750,
        adjustmentsPostTax: 0,
        netPayable: 8_126_250,
      },
      taxRuleSet: { code: 'ID_2026_V1', name: 'Indonesia 2026' },
      actors: { approvals: [], certifiedBy: { name: 'Internal User Name' }, issuedBy: null },
    };
    const verificationCode = generateVerificationCode();
    const document = await prisma.document.create({
      data: {
        organizationId: org.id,
        contractId: contract.id,
        documentType: 'PAYMENT_CERTIFICATE',
        documentNumber,
        revision: 1,
        entityType: 'PaymentCertificate',
        entityId: randomUUID(),
        snapshot,
        snapshotSha256: snapshotSha256(snapshot),
        status,
        errorMessage: status === 'FAILED' ? 'Render gagal' : null,
        verificationCode,
      },
    });
    if (status === 'PENDING') {
      await prisma.job.create({
        data: { type: 'DOCUMENT_RENDER', payload: { documentId: document.id } },
      });
    }
    return { document, verificationCode };
  }

  it('returns VALID metadata with matching hashes for READY documents only and hides amounts/items', async () => {
    const pending = await seedDocument('PC-V-1');
    const failed = await seedDocument('PC-V-2', 'FAILED');

    const pendingVerify = await request(app.getHttpServer()).get(
      `/api/v1/verify/${pending.verificationCode}`,
    );
    expect(pendingVerify.status).toBe(404);
    const failedVerify = await request(app.getHttpServer()).get(
      `/api/v1/verify/${failed.verificationCode}`,
    );
    expect(failedVerify.status).toBe(404);

    expect(await worker.runOnce()).toBe(1);
    const valid = await request(app.getHttpServer()).get(
      `/api/v1/verify/${pending.verificationCode}`,
    );
    expect(valid.status).toBe(200);
    expect(valid.body.status).toBe('VALID');
    expect(valid.body).toMatchObject({
      documentType: 'PAYMENT_CERTIFICATE',
      documentNumber: 'PC-V-1',
      revision: 1,
      projectName: 'Proyek Verifikasi',
      contractorOrgName: 'PT Verifikasi',
      ownerOrgName: 'PT Owner Verifikasi',
      issuedAt: '2026-12-31',
      snapshotSha256: pending.document.snapshotSha256,
    });
    const stored = await prisma.document.findUniqueOrThrow({ where: { id: pending.document.id } });
    const pdf = await storage.getObject(stored.storageKey ?? '');
    expect(valid.body.pdfSha256).toBe(sha256(pdf));
    expect(valid.body.pdfSha256).toBe(stored.pdfSha256);

    expect(Object.keys(valid.body).sort()).toEqual([
      'contractorOrgName',
      'documentNumber',
      'documentType',
      'issuedAt',
      'ownerOrgName',
      'pdfSha256',
      'projectName',
      'revision',
      'snapshotSha256',
      'status',
    ]);
    const serialized = JSON.stringify(valid.body);
    expect(serialized).not.toContain('netPayable');
    expect(serialized).not.toContain('lines');
    expect(serialized).not.toContain('8126250');
    expect(serialized).not.toContain('Pekerjaan rahasia');
    expect(serialized).not.toContain('Internal User Name');

    const lowercase = await request(app.getHttpServer()).get(
      `/api/v1/verify/${pending.verificationCode.toLowerCase()}`,
    );
    expect(lowercase.status).toBe(200);
    expect(lowercase.body.documentNumber).toBe('PC-V-1');
    const random = await request(app.getHttpServer()).get(
      `/api/v1/verify/${generateVerificationCode()}`,
    );
    expect(random.status).toBe(404);
    const tooShort = await request(app.getHttpServer()).get('/api/v1/verify/ABC');
    expect(tooShort.status).toBe(404);
  });

  it('rate limits verification attempts with 429 and Retry-After header', async () => {
    for (let attempt = 0; attempt < 30; attempt += 1) {
      const response = await request(app.getHttpServer()).get(
        `/api/v1/verify/${generateVerificationCode()}`,
      );
      expect(response.status).toBe(404);
    }
    const limited = await request(app.getHttpServer()).get(
      `/api/v1/verify/${generateVerificationCode()}`,
    );
    expect(limited.status).toBe(429);
    expect(limited.headers['retry-after']).toBe('60');
    expect(limited.body.error.code).toBe('RATE_LIMITED');
  });
});
