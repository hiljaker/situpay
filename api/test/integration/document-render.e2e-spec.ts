import { createHash, randomUUID } from 'node:crypto';
import type { NestExpressApplication } from '@nestjs/platform-express';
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

function sha256(buffer: Buffer): string {
  return createHash('sha256').update(buffer).digest('hex');
}

const suffix = () => `${Date.now()}-${Math.random().toString(36).slice(2)}`;

describe('DOCUMENT_RENDER worker, object storage & retry (e2e)', () => {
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

  function snapshotFor(documentNumber: string) {
    return {
      snapshotVersion: 1,
      documentType: 'PAYMENT_CERTIFICATE',
      documentNumber,
      revision: 1,
      contract: { id: 'contract', number: 'KTR-RENDER-1', title: 'Kontrak Render' },
      project: { code: 'PRJ-RENDER', name: 'Proyek Render', location: 'Bandung' },
      contractorOrg: { name: 'PT Render', address: null, taxId: null },
      ownerOrg: { name: 'PT Owner Render', address: null, taxId: null },
      certificate: {
        kind: 'PROGRESS',
        certificateNo: documentNumber,
        invoiceNo: `INV-${documentNumber}`,
        issueDate: '2026-12-31',
        dueDate: '2027-01-30',
        contractVersionNo: 0,
        applicationNumber: 'PA-RENDER-1',
        applicationRevisionNo: 1,
      },
      lines: [
        {
          code: '1.1',
          description: 'Pekerjaan render',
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
      actors: { approvals: [], certifiedBy: { name: 'Owner' }, certifiedAt: null, issuedBy: null },
    };
  }

  async function seedDocument(options: { label: string; maxAttempts?: number }) {
    const label = `${options.label}-${suffix().slice(-5)}`;
    const org = await prisma.organization.create({
      data: { type: 'CONTRACTOR', name: `PT ${label}` },
    });
    const project = await prisma.project.create({
      data: {
        contractorOrgId: org.id,
        code: `PRJ-${label}`,
        name: `Proyek ${label}`,
      },
    });
    const contract = await prisma.contract.create({
      data: {
        projectId: project.id,
        contractorOrgId: org.id,
        number: `KTR-${label}`,
        title: `Kontrak ${label}`,
        status: 'ACTIVE',
        baselineContractSum: 1_000_000_000n,
        startDate: new Date('2026-01-01T00:00:00.000Z'),
        plannedCompletionDate: new Date('2027-12-31T00:00:00.000Z'),
      },
    });
    const documentNumber = `PC-${label}-1`;
    const snapshot = snapshotFor(documentNumber);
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
        status: 'PENDING',
        verificationCode: generateVerificationCode(),
      },
    });
    const job = await prisma.job.create({
      data: {
        type: 'DOCUMENT_RENDER',
        payload: { documentId: document.id, organizationId: org.id, contractId: contract.id },
        maxAttempts: options.maxAttempts ?? 5,
      },
    });
    return {
      documentId: document.id,
      jobId: job.id,
      orgId: org.id,
      contractId: contract.id,
      documentNumber,
    };
  }

  it('renders PDF, uploads to object storage, marks READY and stays idempotent on duplicate jobs', async () => {
    const seeded = await seedDocument({ label: 'Render' });
    expect(await worker.runOnce()).toBe(1);
    expect(await worker.runOnce()).toBe(0);

    const job = await prisma.job.findUniqueOrThrow({ where: { id: seeded.jobId } });
    expect(job.status).toBe('SUCCEEDED');
    expect(job.attempts).toBe(1);
    const document = await prisma.document.findUniqueOrThrow({
      where: { id: seeded.documentId },
    });
    expect(document.status).toBe('READY');
    expect(document.errorMessage).toBeNull();
    expect(document.readyAt).not.toBeNull();
    expect(document.storageKey).toBe(
      `${seeded.orgId}/${seeded.contractId}/PAYMENT_CERTIFICATE/${seeded.documentNumber}-r1.pdf`,
    );
    expect(document.pdfSha256).toMatch(/^[0-9a-f]{64}$/);
    const stored = await storage.getObject(document.storageKey ?? '');
    expect(stored.subarray(0, 5).toString()).toBe('%PDF-');
    expect(document.pdfSha256).toBe(sha256(stored));
    expect(document.sizeBytes).toBe(stored.length);
    const readyAt = document.readyAt;

    const duplicateJob = await prisma.job.create({
      data: {
        type: 'DOCUMENT_RENDER',
        payload: { documentId: seeded.documentId },
      },
    });
    expect(await worker.runOnce()).toBe(1);
    const duplicate = await prisma.job.findUniqueOrThrow({ where: { id: duplicateJob.id } });
    expect(duplicate.status).toBe('SUCCEEDED');
    const unchanged = await prisma.document.findUniqueOrThrow({
      where: { id: seeded.documentId },
    });
    expect(unchanged.readyAt?.getTime()).toBe(readyAt?.getTime());
    expect(unchanged.pdfSha256).toBe(document.pdfSha256);
    expect(unchanged.sizeBytes).toBe(document.sizeBytes);
    const signedUrl = await storage.getSignedUrl(document.storageKey ?? '', 300);
    expect(signedUrl).toContain('expires=');
  });

  it('claims parallel worker runs safely for distinct documents (I-11)', async () => {
    const first = await seedDocument({ label: 'ParalelA' });
    const second = await seedDocument({ label: 'ParalelB' });
    const processed = await Promise.all([worker.runOnce(), worker.runOnce()]);
    expect(processed.reduce((sum, value) => sum + value, 0)).toBe(2);
    const documents = await prisma.document.findMany({
      where: { id: { in: [first.documentId, second.documentId] } },
    });
    expect(documents).toHaveLength(2);
    expect(documents.every((document) => document.status === 'READY')).toBe(true);
    const jobs = await prisma.job.findMany({
      where: { id: { in: [first.jobId, second.jobId] } },
    });
    expect(jobs.every((job) => job.status === 'SUCCEEDED' && job.attempts === 1)).toBe(true);
  });

  it('retries storage failures with backoff, then reaches READY; permanent failures stay FAILED with message', async () => {
    const retryDoc = await seedDocument({ label: 'Retry', maxAttempts: 2 });
    storage.failPutsRemaining = 1;
    expect(await worker.runOnce()).toBe(1);
    const jobAfterFailure = await prisma.job.findUniqueOrThrow({
      where: { id: retryDoc.jobId },
    });
    expect(jobAfterFailure.status).toBe('PENDING');
    expect(jobAfterFailure.attempts).toBe(1);
    expect(jobAfterFailure.lastError).toContain('Storage put failed');
    expect(jobAfterFailure.runAt.getTime()).toBeGreaterThan(Date.now());
    const docAfterFailure = await prisma.document.findUniqueOrThrow({
      where: { id: retryDoc.documentId },
    });
    expect(docAfterFailure.status).toBe('FAILED');
    expect(docAfterFailure.errorMessage).toContain('Storage put failed');
    expect(docAfterFailure.storageKey).toBeNull();
    expect(docAfterFailure.pdfSha256).toBeNull();
    expect(
      storage.hasObject(
        `${retryDoc.orgId}/${retryDoc.contractId}/PAYMENT_CERTIFICATE/${retryDoc.documentNumber}-r1.pdf`,
      ),
    ).toBe(false);

    await prisma.job.update({
      where: { id: retryDoc.jobId },
      data: { runAt: new Date(Date.now() - 1_000) },
    });
    expect(await worker.runOnce()).toBe(1);
    const jobAfterRetry = await prisma.job.findUniqueOrThrow({ where: { id: retryDoc.jobId } });
    expect(jobAfterRetry.status).toBe('SUCCEEDED');
    expect(jobAfterRetry.attempts).toBe(2);
    expect(jobAfterRetry.lastError).toBeNull();
    const docAfterRetry = await prisma.document.findUniqueOrThrow({
      where: { id: retryDoc.documentId },
    });
    expect(docAfterRetry.status).toBe('READY');
    expect(docAfterRetry.errorMessage).toBeNull();
    expect(docAfterRetry.pdfSha256).toMatch(/^[0-9a-f]{64}$/);

    const permanent = await seedDocument({ label: 'Permanent', maxAttempts: 1 });
    storage.failPutsRemaining = 1;
    expect(await worker.runOnce()).toBe(1);
    const failedJob = await prisma.job.findUniqueOrThrow({ where: { id: permanent.jobId } });
    expect(failedJob.status).toBe('FAILED');
    expect(failedJob.attempts).toBe(1);
    expect(failedJob.finishedAt).not.toBeNull();
    const failedDoc = await prisma.document.findUniqueOrThrow({
      where: { id: permanent.documentId },
    });
    expect(failedDoc.status).toBe('FAILED');
    expect(failedDoc.errorMessage).toContain('Storage put failed');
    expect(failedDoc.storageKey).toBeNull();
  });
});
