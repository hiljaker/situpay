import { createHash, randomUUID } from 'node:crypto';
import type { NestExpressApplication } from '@nestjs/platform-express';
import request from 'supertest';
import { snapshotSha256 } from '../../src/modules/documents/canonical-json';
import { generateVerificationCode } from '../../src/modules/documents/verification-code';
import { WorkerService } from '../../src/modules/jobs/worker.service';
import { RateLimitService } from '../../src/platform/http/rate-limit.service';
import { PrismaService } from '../../src/platform/prisma/prisma.service';
import { PasswordService } from '../../src/platform/security/password.service';
import { createTestApp, extractSessionCookie, resetDatabase, WEB_HEADERS } from '../test-app';

const suffix = () => `${Date.now()}-${Math.random().toString(36).slice(2)}`;
const dateOnly = (value: string) => new Date(`${value}T00:00:00.000Z`);

function sha256(buffer: Buffer): string {
  return createHash('sha256').update(buffer).digest('hex');
}

function snapshotFor(documentNumber: string) {
  return {
    snapshotVersion: 1,
    documentType: 'PAYMENT_CERTIFICATE',
    documentNumber,
    revision: 1,
    contract: { id: 'c', number: 'KTR-REV-1', title: 'Kontrak Revisi' },
    project: { code: 'PRJ-REV', name: 'Proyek Revisi', location: null },
    contractorOrg: { name: 'PT Revisi', address: null, taxId: null },
    ownerOrg: { name: 'PT Owner Revisi', address: null, taxId: null },
    certificate: {
      kind: 'PROGRESS',
      certificateNo: documentNumber,
      invoiceNo: `INV-${documentNumber}`,
      issueDate: '2026-12-31',
      dueDate: '2027-01-30',
      contractVersionNo: 0,
      applicationNumber: 'PA-REV-1',
      applicationRevisionNo: 1,
    },
    lines: [],
    adjustments: [],
    summary: {
      currentWorkValue: 0,
      advanceRecovery: 0,
      retentionWithheld: 0,
      adjustmentsInDpp: 0,
      invoiceDpp: 0,
      ppnAmount: 0,
      ppnChargedToOwner: 0,
      pphDeducted: 0,
      adjustmentsPostTax: 0,
      netPayable: 1_000_000,
    },
    taxRuleSet: { code: 'ID_2026_V1', name: 'Indonesia 2026' },
    actors: { approvals: [], certifiedBy: null, issuedBy: null },
  };
}

describe('Document reissue (revision) & authoritative hashes (e2e)', () => {
  let app: NestExpressApplication;
  let prisma: PrismaService;
  let worker: WorkerService;
  let passwords: PasswordService;

  beforeAll(async () => {
    const created = await createTestApp();
    app = created.app;
    prisma = created.prisma;
    worker = app.get(WorkerService);
    passwords = app.get(PasswordService);
  });

  beforeEach(async () => {
    await resetDatabase(prisma);
    app.get(RateLimitService).reset();
  });

  afterAll(async () => {
    await app.close();
  });

  async function registerAdmin(label: string) {
    const email = `admin-${label}-${suffix()}@situpay.test`.toLowerCase();
    const response = await request(app.getHttpServer())
      .post('/api/v1/auth/register-contractor')
      .set(WEB_HEADERS)
      .send({ orgName: `PT ${label}`, name: `Admin ${label}`, email, password: 'SitupayDemo123!' });
    expect(response.status).toBe(201);
    const cookie = extractSessionCookie(response.headers['set-cookie']);
    const me = await request(app.getHttpServer()).get('/api/v1/auth/me').set('Cookie', cookie);
    return {
      cookie,
      userId: me.body.user.id as string,
      orgId: me.body.activeOrganization.id as string,
    };
  }

  async function loginAs(orgId: string, roles: ('QS_ENGINEER' | 'PROJECT_MANAGER')[]) {
    const email = `${roles.join('-').toLowerCase()}-${suffix()}@situpay.test`;
    const user = await prisma.user.create({
      data: { email, name: roles.join('+'), passwordHash: await passwords.hash('MemberDemo123!') },
    });
    await prisma.membership.create({
      data: {
        userId: user.id,
        organizationId: orgId,
        roles: { create: roles.map((role) => ({ role })) },
      },
    });
    const login = await request(app.getHttpServer())
      .post('/api/v1/auth/login')
      .set(WEB_HEADERS)
      .send({ email, password: 'MemberDemo123!' });
    expect(login.status).toBe(200);
    return extractSessionCookie(login.headers['set-cookie']);
  }

  it('reissues READY documents as new revisions with new code/hash while keeping old revisions immutable and verifiable', async () => {
    const admin = await registerAdmin('Revisi');
    const qsCookie = await loginAs(admin.orgId, ['QS_ENGINEER']);
    const other = await registerAdmin('RevisiLain');
    const ownerOrg = await prisma.organization.create({
      data: { type: 'OWNER', name: 'PT Owner Revisi' },
    });
    const project = await prisma.project.create({
      data: {
        contractorOrgId: admin.orgId,
        ownerOrgId: ownerOrg.id,
        code: `PRJ-REV-${suffix().slice(-5)}`,
        name: 'Proyek Revisi',
      },
    });
    const contract = await prisma.contract.create({
      data: {
        projectId: project.id,
        contractorOrgId: admin.orgId,
        number: `KTR-REV-${suffix().slice(-5)}`,
        title: 'Kontrak Revisi',
        status: 'ACTIVE',
        baselineContractSum: 100_000_000n,
        startDate: dateOnly('2026-01-01'),
        plannedCompletionDate: dateOnly('2027-12-31'),
      },
    });
    const certificate = await prisma.paymentCertificate.create({
      data: {
        contractId: contract.id,
        kind: 'PROGRESS',
        certificateNo: 'PC-REV-1',
        invoiceNo: 'INV-REV-1',
        issueDate: dateOnly('2026-12-31'),
        dueDate: dateOnly('2027-01-30'),
        netPayable: 1_000_000n,
      },
    });
    const snapshot = snapshotFor('PC-REV-1');
    const source = await prisma.document.create({
      data: {
        organizationId: admin.orgId,
        contractId: contract.id,
        documentType: 'PAYMENT_CERTIFICATE',
        documentNumber: 'PC-REV-1',
        revision: 1,
        entityType: 'PaymentCertificate',
        entityId: certificate.id,
        snapshot,
        snapshotSha256: snapshotSha256(snapshot),
        status: 'PENDING',
        verificationCode: generateVerificationCode(),
      },
    });
    await prisma.job.create({
      data: { type: 'DOCUMENT_RENDER', payload: { documentId: source.id } },
    });
    expect(await worker.runOnce()).toBe(1);
    const readySource = await prisma.document.findUniqueOrThrow({ where: { id: source.id } });
    expect(readySource.status).toBe('READY');

    const pendingInvoice = await prisma.document.create({
      data: {
        organizationId: admin.orgId,
        contractId: contract.id,
        documentType: 'INVOICE',
        documentNumber: 'INV-REV-1',
        revision: 1,
        entityType: 'PaymentCertificate',
        entityId: certificate.id,
        snapshot: snapshotFor('INV-REV-1'),
        snapshotSha256: snapshotSha256(snapshotFor('INV-REV-1')),
        status: 'PENDING',
        verificationCode: generateVerificationCode(),
      },
    });

    const reissue = (
      cookie: string,
      documentId: string,
      body: Record<string, unknown>,
      key: string | null = `idem-docrev-${randomUUID()}`,
    ) => {
      const builder = request(app.getHttpServer())
        .post(`/api/v1/documents/${documentId}/revisions`)
        .set(WEB_HEADERS)
        .set('Cookie', cookie);
      if (key !== null) {
        builder.set('Idempotency-Key', key);
      }
      return builder.send(body);
    };

    const missingKey = await reissue(
      admin.cookie,
      source.id,
      { reason: 'Perbaikan format nomor dokumen' },
      null,
    );
    expect(missingKey.status).toBe(400);
    expect(missingKey.body.error.code).toBe('IDEMPOTENCY_KEY_REQUIRED');
    const forbidden = await reissue(qsCookie, source.id, {
      reason: 'Perbaikan format nomor dokumen',
    });
    expect(forbidden.status).toBe(403);
    const otherTenant = await reissue(other.cookie, source.id, {
      reason: 'Perbaikan format nomor dokumen',
    });
    expect(otherTenant.status).toBe(404);
    const missingReason = await reissue(admin.cookie, source.id, {});
    expect(missingReason.status).toBe(400);
    const shortReason = await reissue(admin.cookie, source.id, { reason: 'abc' });
    expect(shortReason.status).toBe(400);
    const notReady = await reissue(admin.cookie, pendingInvoice.id, {
      reason: 'Perbaikan format nomor dokumen',
    });
    expect(notReady.status).toBe(409);
    expect(notReady.body.error.code).toBe('DOCUMENT_NOT_READY');

    const reason = 'Perbaikan format nomor dokumen';
    const key = `idem-docrev-${randomUUID()}`;
    const created = await reissue(admin.cookie, source.id, { reason }, key);
    expect(created.status).toBe(201);
    expect(created.body).toMatchObject({
      contractId: contract.id,
      documentType: 'PAYMENT_CERTIFICATE',
      documentNumber: 'PC-REV-1',
      revision: 2,
      previousRevisionDocumentId: source.id,
      revisionReason: reason,
      reissuedByUserId: admin.userId,
      status: 'PENDING',
      pdfSha256: null,
      sizeBytes: null,
    });
    expect(created.body.verificationCode).not.toBe(readySource.verificationCode);
    expect(created.body.snapshotSha256).not.toBe(readySource.snapshotSha256);
    const newId = created.body.id as string;
    const newDoc = await prisma.document.findUniqueOrThrow({ where: { id: newId } });
    expect(newDoc.snapshotSha256).toBe(snapshotSha256(newDoc.snapshot));
    const newSnapshot = newDoc.snapshot as Record<string, unknown>;
    expect(newSnapshot).toMatchObject({
      revision: 2,
      previousRevision: 1,
      previousSnapshotSha256: readySource.snapshotSha256,
      reissue: {
        reason,
        reissuedBy: { name: 'Admin Revisi' },
      },
    });
    expect(typeof (newSnapshot.reissue as Record<string, unknown>).reissuedAt).toBe('string');

    const reissueAudit = await prisma.auditEvent.findFirstOrThrow({
      where: { entityType: 'Document', entityId: newId, action: 'document.reissued' },
    });
    expect(reissueAudit.organizationId).toBe(admin.orgId);
    expect(reissueAudit.actorUserId).toBe(admin.userId);
    expect(reissueAudit.metadata).toMatchObject({
      documentId: newId,
      previousDocumentId: source.id,
      documentNumber: 'PC-REV-1',
      previousRevision: 1,
      revision: 2,
      reason,
    });

    const replay = await reissue(admin.cookie, source.id, { reason }, key);
    expect(replay.status).toBe(201);
    expect(replay.body.id).toBe(newId);
    const duplicateRevision = await reissue(admin.cookie, source.id, { reason });
    expect(duplicateRevision.status).toBe(409);
    expect(duplicateRevision.body.error.code).toBe('DOCUMENT_REVISION_CONFLICT');
    expect(
      await prisma.document.count({
        where: {
          organizationId: admin.orgId,
          documentType: 'PAYMENT_CERTIFICATE',
          documentNumber: 'PC-REV-1',
        },
      }),
    ).toBe(2);

    const oldAfter = await prisma.document.findUniqueOrThrow({ where: { id: source.id } });
    expect(oldAfter).toMatchObject({
      status: 'READY',
      pdfSha256: readySource.pdfSha256,
      snapshotSha256: readySource.snapshotSha256,
      verificationCode: readySource.verificationCode,
      storageKey: readySource.storageKey,
    });
    expect(oldAfter.snapshot).toEqual(readySource.snapshot);
    await expect(
      prisma.document.update({
        where: { id: source.id },
        data: { errorMessage: 'ubah paksa' },
      }),
    ).rejects.toThrow(/immutable/);
    await expect(prisma.document.delete({ where: { id: source.id } })).rejects.toThrow(/immutable/);

    expect(await worker.runOnce()).toBe(1);
    const renderedNew = await prisma.document.findUniqueOrThrow({ where: { id: newId } });
    expect(renderedNew).toMatchObject({
      status: 'READY',
      documentNumber: 'PC-REV-1',
      revision: 2,
    });
    expect(renderedNew.pdfSha256).toMatch(/^[0-9a-f]{64}$/);
    expect(renderedNew.pdfSha256).not.toBe(readySource.pdfSha256);
    expect(renderedNew.storageKey).toContain('PC-REV-1-r2.pdf');
    const oldStill = await prisma.document.findUniqueOrThrow({ where: { id: source.id } });
    expect(oldStill.pdfSha256).toBe(readySource.pdfSha256);

    const verifyOld = await request(app.getHttpServer()).get(
      `/api/v1/verify/${readySource.verificationCode}`,
    );
    expect(verifyOld.status).toBe(200);
    expect(verifyOld.body).toMatchObject({
      revision: 1,
      snapshotSha256: readySource.snapshotSha256,
      pdfSha256: readySource.pdfSha256,
    });
    const verifyNew = await request(app.getHttpServer()).get(
      `/api/v1/verify/${renderedNew.verificationCode}`,
    );
    expect(verifyNew.status).toBe(200);
    expect(verifyNew.body).toMatchObject({
      revision: 2,
      snapshotSha256: renderedNew.snapshotSha256,
      pdfSha256: renderedNew.pdfSha256,
    });

    const list = await request(app.getHttpServer())
      .get(`/api/v1/documents?entityType=PaymentCertificate&entityId=${certificate.id}`)
      .set('Cookie', admin.cookie);
    expect(list.status).toBe(200);
    expect(list.body).toHaveLength(3);
    const progressDocs = (list.body as { documentType: string; revision: number; status: string }[])
      .filter((document) => document.documentType === 'PAYMENT_CERTIFICATE')
      .map((document) => [document.revision, document.status]);
    expect(progressDocs).toEqual([
      [1, 'READY'],
      [2, 'READY'],
    ]);
    expect(sha256(Buffer.from(readySource.snapshotSha256, 'hex'))).toMatch(/^[0-9a-f]{64}$/);

    // A later revision can be issued from the latest revision (revision 3).
    const third = await reissue(admin.cookie, newId, { reason: 'Perbaikan tata letak tabel' });
    expect(third.status).toBe(201);
    expect(third.body).toMatchObject({
      revision: 3,
      previousRevisionDocumentId: newId,
      revisionReason: 'Perbaikan tata letak tabel',
    });
  });
});
