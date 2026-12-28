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

function snapshotDocument(type: string, number: string) {
  return {
    snapshotVersion: 1,
    documentType: type,
    documentNumber: number,
    revision: 1,
    contract: { id: 'c', number: 'KTR-ACCESS', title: 'Kontrak Akses' },
    project: { code: 'PRJ-ACCESS', name: 'Proyek Akses', location: null },
    contractorOrg: { name: 'PT Akses', address: null, taxId: null },
    ownerOrg: { name: 'PT Owner Akses', address: null, taxId: null },
    certificate: {
      kind: 'PROGRESS',
      certificateNo: number,
      invoiceNo: `INV-${number}`,
      issueDate: '2026-12-31',
      dueDate: '2027-01-30',
      contractVersionNo: 0,
      applicationNumber: 'PA-ACCESS-1',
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

describe('Documents API: detail, secure download & owner visibility (e2e)', () => {
  let app: NestExpressApplication;
  let prisma: PrismaService;
  let rateLimit: RateLimitService;
  let passwords: PasswordService;
  let worker: WorkerService;

  beforeAll(async () => {
    const created = await createTestApp();
    app = created.app;
    prisma = created.prisma;
    rateLimit = app.get(RateLimitService);
    passwords = app.get(PasswordService);
    worker = app.get(WorkerService);
  });

  beforeEach(async () => {
    await resetDatabase(prisma);
    rateLimit.reset();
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

  async function createOwnerUser(
    ownerOrgId: string,
    role: 'OWNER_REVIEWER' | 'OWNER_VIEWER',
    projectId?: string,
  ) {
    const email = `${role.toLowerCase()}-${suffix()}@situpay.test`;
    const user = await prisma.user.create({
      data: { email, name: role, passwordHash: await passwords.hash('OwnerDemo123!') },
    });
    await prisma.membership.create({
      data: { userId: user.id, organizationId: ownerOrgId, roles: { create: [{ role }] } },
    });
    if (projectId) {
      await prisma.projectOwnerAccess.create({ data: { projectId, userId: user.id } });
    }
    const login = await request(app.getHttpServer())
      .post('/api/v1/auth/login')
      .set(WEB_HEADERS)
      .send({ email, password: 'OwnerDemo123!' });
    expect(login.status).toBe(200);
    return { cookie: extractSessionCookie(login.headers['set-cookie']), userId: user.id };
  }

  it('serves detail and signed-URL download only for READY documents, hides drafts from owner and rejects foreign tenants', async () => {
    const admin = await registerAdmin('Akses');
    const ownerOrg = await prisma.organization.create({
      data: { type: 'OWNER', name: `PT Owner Akses ${suffix().slice(-4)}` },
    });
    const project = await request(app.getHttpServer())
      .post('/api/v1/projects')
      .set(WEB_HEADERS)
      .set('Cookie', admin.cookie)
      .send({
        code: `PRJ-${suffix().slice(-6)}`,
        name: 'Proyek Akses',
        ownerOrgId: ownerOrg.id,
      });
    expect(project.status).toBe(201);
    const projectId = project.body.id as string;
    const ownerViewer = await createOwnerUser(ownerOrg.id, 'OWNER_VIEWER', projectId);
    const ownerNoAccess = await createOwnerUser(ownerOrg.id, 'OWNER_REVIEWER');
    const other = await registerAdmin('AksesLain');

    const contract = await prisma.contract.create({
      data: {
        projectId,
        contractorOrgId: admin.orgId,
        number: `KTR-ACCESS-${suffix().slice(-5)}`,
        title: 'Kontrak Akses',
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
        certificateNo: 'PC-ACCESS-1',
        invoiceNo: 'INV-ACCESS-1',
        issueDate: dateOnly('2026-12-31'),
        dueDate: dateOnly('2027-01-30'),
        netPayable: 1_000_000n,
      },
    });

    const makeDocument = async (input: {
      documentType: 'PAYMENT_CERTIFICATE' | 'INVOICE';
      documentNumber: string;
      entityType: string;
      entityId: string;
      status?: 'PENDING' | 'FAILED';
    }) => {
      const snapshot = snapshotDocument(input.documentType, input.documentNumber);
      const document = await prisma.document.create({
        data: {
          organizationId: admin.orgId,
          contractId: contract.id,
          documentType: input.documentType,
          documentNumber: input.documentNumber,
          revision: 1,
          entityType: input.entityType,
          entityId: input.entityId,
          snapshot,
          snapshotSha256: snapshotSha256(snapshot),
          status: input.status ?? 'PENDING',
          errorMessage: input.status === 'FAILED' ? 'Render gagal' : null,
          verificationCode: generateVerificationCode(),
        },
      });
      if ((input.status ?? 'PENDING') === 'PENDING') {
        await prisma.job.create({
          data: {
            type: 'DOCUMENT_RENDER',
            payload: { documentId: document.id },
            maxAttempts: 5,
          },
        });
      }
      return document;
    };

    const pendingDoc = await makeDocument({
      documentType: 'PAYMENT_CERTIFICATE',
      documentNumber: 'PC-ACCESS-1',
      entityType: 'PaymentCertificate',
      entityId: certificate.id,
    });
    const failedDoc = await makeDocument({
      documentType: 'INVOICE',
      documentNumber: 'INV-ACCESS-1',
      entityType: 'PaymentCertificate',
      entityId: certificate.id,
      status: 'FAILED',
    });

    const pendingDownload = await request(app.getHttpServer())
      .get(`/api/v1/documents/${pendingDoc.id}/download`)
      .set('Cookie', admin.cookie);
    expect(pendingDownload.status).toBe(409);
    expect(pendingDownload.body.error.code).toBe('DOCUMENT_NOT_READY');
    expect(pendingDownload.body.error.details).toEqual([
      expect.objectContaining({ field: 'status', reason: 'not_ready', status: 'PENDING' }),
    ]);
    const failedDownload = await request(app.getHttpServer())
      .get(`/api/v1/documents/${failedDoc.id}/download`)
      .set('Cookie', admin.cookie);
    expect(failedDownload.status).toBe(409);
    expect(failedDownload.body.error.details).toEqual([
      expect.objectContaining({ reason: 'not_ready', status: 'FAILED' }),
    ]);

    expect(await worker.runOnce()).toBe(1);

    const detail = await request(app.getHttpServer())
      .get(`/api/v1/documents/${pendingDoc.id}`)
      .set('Cookie', admin.cookie);
    expect(detail.status).toBe(200);
    expect(detail.body).toMatchObject({
      id: pendingDoc.id,
      documentType: 'PAYMENT_CERTIFICATE',
      documentNumber: 'PC-ACCESS-1',
      status: 'READY',
      pdfSha256: expect.stringMatching(/^[0-9a-f]{64}$/),
      sizeBytes: expect.any(Number),
      downloadUrl: `/api/v1/documents/${pendingDoc.id}/download`,
    });
    expect(detail.body.readyAt).not.toBeNull();

    const before = Math.floor(Date.now() / 1000);
    const download = await request(app.getHttpServer())
      .get(`/api/v1/documents/${pendingDoc.id}/download`)
      .set('Cookie', admin.cookie);
    expect(download.status).toBe(302);
    const location = String(download.headers.location);
    expect(location).toContain('expires=');
    const expires = Number(new URL(location).searchParams.get('expires'));
    expect(expires - before).toBeGreaterThanOrEqual(290);
    expect(expires - before).toBeLessThanOrEqual(305);

    const ownerDetail = await request(app.getHttpServer())
      .get(`/api/v1/documents/${pendingDoc.id}`)
      .set('Cookie', ownerViewer.cookie);
    expect(ownerDetail.status).toBe(200);
    const ownerDownload = await request(app.getHttpServer())
      .get(`/api/v1/documents/${pendingDoc.id}/download`)
      .set('Cookie', ownerViewer.cookie);
    expect(ownerDownload.status).toBe(302);

    for (const cookie of [ownerNoAccess.cookie, other.cookie]) {
      const hidden = await request(app.getHttpServer())
        .get(`/api/v1/documents/${pendingDoc.id}`)
        .set('Cookie', cookie);
      expect(hidden.status).toBe(404);
      const hiddenDownload = await request(app.getHttpServer())
        .get(`/api/v1/documents/${pendingDoc.id}/download`)
        .set('Cookie', cookie);
      expect(hiddenDownload.status).toBe(404);
    }
    const unauth = await request(app.getHttpServer()).get(
      `/api/v1/documents/${pendingDoc.id}/download`,
    );
    expect(unauth.status).toBe(401);
    const invalidId = await request(app.getHttpServer())
      .get('/api/v1/documents/not-a-uuid/download')
      .set('Cookie', admin.cookie);
    expect(invalidId.status).toBe(400);

    const certificateList = await request(app.getHttpServer())
      .get(`/api/v1/contracts/${contract.id}/certificates`)
      .set('Cookie', admin.cookie);
    expect(certificateList.status).toBe(200);
    expect(certificateList.body[0].documents).toEqual([
      expect.objectContaining({
        id: pendingDoc.id,
        documentType: 'PAYMENT_CERTIFICATE',
        status: 'READY',
      }),
      expect.objectContaining({
        id: failedDoc.id,
        documentType: 'INVOICE',
        status: 'FAILED',
      }),
    ]);

    // Draft payment application and draft change order documents are hidden from owner.
    const period = await prisma.billingPeriod.create({
      data: {
        contractId: contract.id,
        sequence: 1,
        label: 'Termin 1',
        startDate: dateOnly('2026-01-01'),
        endDate: dateOnly('2026-01-31'),
        cutoffDate: dateOnly('2026-01-31'),
      },
    });
    const draftApplication = await prisma.paymentApplication.create({
      data: {
        contractId: contract.id,
        periodId: period.id,
        number: 'PA-ACCESS-1',
        status: 'DRAFT',
      },
    });
    await makeDocument({
      documentType: 'PAYMENT_CERTIFICATE',
      documentNumber: 'PC-DRAFT-DOC',
      entityType: 'PaymentApplication',
      entityId: draftApplication.id,
    });
    const draftOrder = await prisma.changeOrder.create({
      data: {
        contractId: contract.id,
        number: 'CO-ACCESS-1',
        title: 'Draft addendum',
        reason: 'Alasan draft',
        status: 'DRAFT',
      },
    });
    await makeDocument({
      documentType: 'PAYMENT_CERTIFICATE',
      documentNumber: 'PC-DRAFT-CO',
      entityType: 'ChangeOrder',
      entityId: draftOrder.id,
    });
    const ownerDraftApp = await request(app.getHttpServer())
      .get(`/api/v1/documents?entityType=PaymentApplication&entityId=${draftApplication.id}`)
      .set('Cookie', ownerViewer.cookie);
    expect(ownerDraftApp.status).toBe(404);
    const contractorDraftApp = await request(app.getHttpServer())
      .get(`/api/v1/documents?entityType=PaymentApplication&entityId=${draftApplication.id}`)
      .set('Cookie', admin.cookie);
    expect(contractorDraftApp.status).toBe(200);
    expect(contractorDraftApp.body).toHaveLength(1);
    const ownerDraftOrder = await request(app.getHttpServer())
      .get(`/api/v1/documents?entityType=ChangeOrder&entityId=${draftOrder.id}`)
      .set('Cookie', ownerViewer.cookie);
    expect(ownerDraftOrder.status).toBe(404);
  });
});
