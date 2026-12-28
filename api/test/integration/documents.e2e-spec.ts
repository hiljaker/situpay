import { randomUUID } from 'node:crypto';
import type { NestExpressApplication } from '@nestjs/platform-express';
import request from 'supertest';
import { snapshotSha256 } from '../../src/modules/documents/canonical-json';
import { RateLimitService } from '../../src/platform/http/rate-limit.service';
import { PrismaService } from '../../src/platform/prisma/prisma.service';
import { PasswordService } from '../../src/platform/security/password.service';
import { createTestApp, extractSessionCookie, resetDatabase, WEB_HEADERS } from '../test-app';

type MemberRole = 'QS_ENGINEER' | 'PROJECT_MANAGER' | 'FINANCE_AR';

describe('Documents: snapshots, numbering, jobs & entity list API (e2e)', () => {
  let app: NestExpressApplication;
  let prisma: PrismaService;
  let rateLimit: RateLimitService;
  let passwords: PasswordService;

  beforeAll(async () => {
    const created = await createTestApp();
    app = created.app;
    prisma = created.prisma;
    rateLimit = app.get(RateLimitService);
    passwords = app.get(PasswordService);
  });

  beforeEach(async () => {
    await resetDatabase(prisma);
    rateLimit.reset();
  });

  afterAll(async () => {
    await app.close();
  });

  const suffix = () => `${Date.now()}-${Math.random().toString(36).slice(2)}`;
  const asRecord = (value: unknown): Record<string, unknown> =>
    value !== null && typeof value === 'object' && !Array.isArray(value)
      ? (value as Record<string, unknown>)
      : {};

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

  async function loginAs(orgId: string, roles: MemberRole[]) {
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
    return { cookie: extractSessionCookie(login.headers['set-cookie']), userId: user.id };
  }

  async function createOwnerUser(
    ownerOrgId: string,
    role: 'OWNER_REVIEWER' | 'OWNER_VIEWER',
    projectId?: string,
  ) {
    const email = `${role.toLowerCase()}-${suffix()}@situpay.test`;
    const user = await prisma.user.create({
      data: {
        email,
        name: `${role} ${labelSuffix()}`,
        passwordHash: await passwords.hash('OwnerDemo123!'),
      },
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

  const labelSuffix = () => Math.random().toString(36).slice(2, 6).toUpperCase();

  async function setup() {
    const admin = await registerAdmin('Dokumen');
    const qs = await loginAs(admin.orgId, ['QS_ENGINEER']);
    const pm = await loginAs(admin.orgId, ['PROJECT_MANAGER']);
    const fin = await loginAs(admin.orgId, ['FINANCE_AR']);
    const ownerOrg = await prisma.organization.create({
      data: {
        type: 'OWNER',
        name: `PT Owner Dok ${suffix().slice(-4)}`,
        address: 'Jl. Owner No. 1',
        taxId: '01.234.567.8-901.000',
      },
    });
    const project = await request(app.getHttpServer())
      .post('/api/v1/projects')
      .set(WEB_HEADERS)
      .set('Cookie', admin.cookie)
      .send({
        code: `PRJ-${suffix().slice(-6)}`,
        name: 'Proyek Dokumen',
        location: 'Bandung',
        ownerOrgId: ownerOrg.id,
      });
    expect(project.status).toBe(201);
    const projectId = project.body.id as string;
    const ownerReviewer = await createOwnerUser(ownerOrg.id, 'OWNER_REVIEWER', projectId);
    const ownerViewer = await createOwnerUser(ownerOrg.id, 'OWNER_VIEWER', projectId);
    const ownerNoAccess = await createOwnerUser(ownerOrg.id, 'OWNER_REVIEWER');
    const contractNumber = `KTR-DOC-${suffix().slice(-6)}`;
    const contract = await request(app.getHttpServer())
      .post(`/api/v1/projects/${projectId}/contracts`)
      .set(WEB_HEADERS)
      .set('Cookie', admin.cookie)
      .send({
        number: contractNumber,
        title: 'Kontrak Dokumen',
        startDate: '2026-01-01',
        plannedCompletionDate: '2027-12-31',
        baselineContractSum: 100_000_000,
        policy: { advance: { percentBp: 2000, recoveryMethod: 'PROPORTIONAL' } },
      });
    expect(contract.status).toBe(201);
    const contractId = contract.body.id as string;
    const item = await request(app.getHttpServer())
      .post(`/api/v1/contracts/${contractId}/draft/sov-items`)
      .set(WEB_HEADERS)
      .set('Cookie', admin.cookie)
      .send({
        code: '1.1',
        description: 'Pekerjaan',
        measurementMode: 'QUANTITY',
        unit: 'ls',
        quantity: '100',
        unitRate: '1000000',
        sortOrder: 0,
      });
    expect(item.status).toBe(201);
    const activate = await request(app.getHttpServer())
      .post(`/api/v1/contracts/${contractId}/activate`)
      .set(WEB_HEADERS)
      .set('Cookie', admin.cookie)
      .set('Idempotency-Key', `idem-act-${randomUUID()}`)
      .send({ expectedContractSum: 100_000_000 });
    expect(activate.status).toBe(201);
    const period = await request(app.getHttpServer())
      .post(`/api/v1/contracts/${contractId}/periods`)
      .set(WEB_HEADERS)
      .set('Cookie', fin.cookie)
      .send({ label: 'Termin 1', startDate: '2026-01-01', endDate: '2026-01-31' });
    expect(period.status).toBe(201);
    const periodId = period.body.id as string;
    const measurement = await request(app.getHttpServer())
      .post(`/api/v1/periods/${periodId}/measurements`)
      .set(WEB_HEADERS)
      .set('Cookie', qs.cookie)
      .send({});
    expect(measurement.status).toBe(201);
    const saved = await request(app.getHttpServer())
      .put(`/api/v1/measurements/${measurement.body.id as string}/lines`)
      .set(WEB_HEADERS)
      .set('Cookie', qs.cookie)
      .send({ lines: [{ sovItemId: item.body.id as string, cumQty: '60' }] });
    expect(saved.status).toBe(200);
    const confirmed = await request(app.getHttpServer())
      .post(`/api/v1/measurements/${measurement.body.id as string}/confirm`)
      .set(WEB_HEADERS)
      .set('Cookie', pm.cookie)
      .set('Idempotency-Key', `idem-conf-${randomUUID()}`)
      .send({});
    expect(confirmed.status).toBe(200);
    const draft = await request(app.getHttpServer())
      .post(`/api/v1/periods/${periodId}/payment-applications`)
      .set(WEB_HEADERS)
      .set('Cookie', qs.cookie)
      .send({});
    expect(draft.status).toBe(201);
    return {
      admin,
      qs,
      pm,
      fin,
      ownerReviewer,
      ownerViewer,
      ownerNoAccess,
      projectId,
      contractId,
      contractNumber,
      periodId,
      itemId: item.body.id as string,
      applicationId: draft.body.id as string,
      applicationNumber: draft.body.number as string,
    };
  }

  it('builds immutable snapshots for all six document types, enqueues render jobs and enforces access', async () => {
    const ctx = await setup();
    const submitAndApprove = async () => {
      const submitted = await request(app.getHttpServer())
        .post(`/api/v1/payment-applications/${ctx.applicationId}/submit`)
        .set(WEB_HEADERS)
        .set('Cookie', ctx.qs.cookie)
        .set('Idempotency-Key', `idem-sub-${randomUUID()}`)
        .send({});
      expect(submitted.status).toBe(201);
      const step1 = await request(app.getHttpServer())
        .post(`/api/v1/approvals/${submitted.body.id as string}/steps/1/decision`)
        .set(WEB_HEADERS)
        .set('Cookie', ctx.pm.cookie)
        .set('Idempotency-Key', `idem-step1-${randomUUID()}`)
        .send({ decision: 'APPROVE' });
      expect(step1.status).toBe(200);
      const step2 = await request(app.getHttpServer())
        .post(`/api/v1/approvals/${submitted.body.id as string}/steps/2/decision`)
        .set(WEB_HEADERS)
        .set('Cookie', ctx.fin.cookie)
        .set('Idempotency-Key', `idem-step2-${randomUUID()}`)
        .send({ decision: 'APPROVE' });
      expect(step2.status).toBe(200);
    };
    await submitAndApprove();

    const listDocs = (cookie: string, entityType: string, entityId: string) =>
      request(app.getHttpServer())
        .get(`/api/v1/documents?entityType=${entityType}&entityId=${entityId}`)
        .set('Cookie', cookie);

    const rev1Docs = await listDocs(ctx.qs.cookie, 'PaymentApplication', ctx.applicationId);
    expect(rev1Docs.status).toBe(200);
    expect(rev1Docs.body).toHaveLength(1);
    expect(rev1Docs.body[0]).toMatchObject({
      contractId: ctx.contractId,
      documentType: 'PAYMENT_APPLICATION',
      documentNumber: ctx.applicationNumber,
      revision: 1,
      entityType: 'PaymentApplication',
      entityId: ctx.applicationId,
      status: 'PENDING',
      pdfSha256: null,
      sizeBytes: null,
      revisionReason: null,
    });
    expect(rev1Docs.body[0].verificationCode).toMatch(/^[0-9A-HJKMNP-TV-Z]{16}$/);
    expect(rev1Docs.body[0].verifyUrl).toContain(`/verify/${rev1Docs.body[0].verificationCode}`);
    const rev1Id = rev1Docs.body[0].id as string;
    const rev1Document = await prisma.document.findUniqueOrThrow({ where: { id: rev1Id } });
    expect(rev1Document.snapshotSha256).toBe(snapshotSha256(rev1Document.snapshot));
    expect(rev1Document.snapshotSha256).toMatch(/^[0-9a-f]{64}$/);
    const rev1Snapshot = asRecord(rev1Document.snapshot);
    expect(rev1Snapshot).toMatchObject({
      snapshotVersion: 1,
      documentType: 'PAYMENT_APPLICATION',
      documentNumber: ctx.applicationNumber,
      revision: 1,
      contract: { id: ctx.contractId, number: ctx.contractNumber, title: 'Kontrak Dokumen' },
      project: { name: 'Proyek Dokumen', location: 'Bandung' },
      ownerOrg: { name: expect.stringContaining('PT Owner Dok') },
      period: { label: 'Termin 1' },
      application: { status: 'OWNER_REVIEW' },
      totals: {
        claimedCumValue: 60_000_000,
        prevCertifiedCumValue: 0,
        claimedCurrentValue: 60_000_000,
      },
    });
    const rev1Lines = rev1Snapshot.lines as Record<string, unknown>[];
    expect(rev1Lines).toHaveLength(1);
    expect(rev1Lines[0]).toMatchObject({
      code: '1.1',
      measurementMode: 'QUANTITY',
      claimed: { qty: '60', value: 60_000_000 },
      previousCertified: { qty: '0', value: 0 },
      currentClaimValue: 60_000_000,
    });
    expect(rev1Snapshot.approvals).toEqual([
      expect.objectContaining({ stepNo: 1, role: 'PROJECT_MANAGER', status: 'APPROVED' }),
      expect.objectContaining({ stepNo: 2, role: 'FINANCE_AR', status: 'APPROVED' }),
    ]);
    expect(rev1Snapshot.application).toMatchObject({
      submittedBy: { name: 'QS_ENGINEER' },
    });

    const ownerDocs = await listDocs(
      ctx.ownerViewer.cookie,
      'PaymentApplication',
      ctx.applicationId,
    );
    expect(ownerDocs.status).toBe(200);
    expect(ownerDocs.body).toHaveLength(1);
    const noAccessDocs = await listDocs(
      ctx.ownerNoAccess.cookie,
      'PaymentApplication',
      ctx.applicationId,
    );
    expect(noAccessDocs.status).toBe(404);
    const other = await registerAdmin('DokumenLain');
    const crossTenant = await listDocs(other.cookie, 'PaymentApplication', ctx.applicationId);
    expect(crossTenant.status).toBe(404);
    const invalidQuery = await request(app.getHttpServer())
      .get(`/api/v1/documents?entityType=Unknown&entityId=${ctx.applicationId}`)
      .set('Cookie', ctx.qs.cookie);
    expect(invalidQuery.status).toBe(400);

    const jobsAfterRev1 = await prisma.job.findMany({
      where: { type: 'DOCUMENT_RENDER', status: 'PENDING' },
    });
    expect(jobsAfterRev1).toHaveLength(1);
    expect(jobsAfterRev1[0]?.payload).toMatchObject({ documentId: rev1Id });

    // Snapshot remains immutable when source data changes afterwards (owner requests changes).
    const requested = await request(app.getHttpServer())
      .post(`/api/v1/payment-applications/${ctx.applicationId}/owner-decision`)
      .set(WEB_HEADERS)
      .set('Cookie', ctx.ownerReviewer.cookie)
      .set('Idempotency-Key', `idem-owner-${randomUUID()}`)
      .send({ decision: 'REQUEST_CHANGES', comment: 'Perbaiki justifikasi' });
    expect(requested.status).toBe(200);
    const applicationAfter = await prisma.paymentApplication.findUniqueOrThrow({
      where: { id: ctx.applicationId },
    });
    expect(applicationAfter.status).toBe('CHANGES_REQUESTED');
    const rev1After = await prisma.document.findUniqueOrThrow({ where: { id: rev1Id } });
    expect(rev1After.snapshot).toEqual(rev1Document.snapshot);
    expect(rev1After.snapshotSha256).toBe(rev1Document.snapshotSha256);
    expect(asRecord(rev1After.snapshot).application).toMatchObject({ status: 'OWNER_REVIEW' });

    // Revision 2 creates a new document with the same number and revision 2; revision 1 stays.
    const revised = await request(app.getHttpServer())
      .post(`/api/v1/payment-applications/${ctx.applicationId}/revisions`)
      .set(WEB_HEADERS)
      .set('Cookie', ctx.qs.cookie)
      .set('Idempotency-Key', `idem-rev-${randomUUID()}`)
      .send({ reason: 'Perbaiki justifikasi' });
    expect(revised.status).toBe(201);
    await submitAndApprove();
    const revDocs = await listDocs(ctx.qs.cookie, 'PaymentApplication', ctx.applicationId);
    expect(revDocs.body).toHaveLength(2);
    expect(revDocs.body.map((doc: { revision: number }) => doc.revision)).toEqual([1, 2]);
    expect(revDocs.body[1].documentNumber).toBe(ctx.applicationNumber);
    const rev2Snapshot = asRecord(
      (await prisma.document.findUniqueOrThrow({ where: { id: revDocs.body[1].id as string } }))
        .snapshot,
    );
    expect(rev2Snapshot).toMatchObject({
      revision: 2,
      application: { status: 'OWNER_REVIEW' },
    });
    expect(rev2Snapshot.application).toMatchObject({ changeReason: 'Perbaiki justifikasi' });

    // Certify -> PAYMENT_CERTIFICATE + INVOICE documents.
    const certified = await request(app.getHttpServer())
      .post(`/api/v1/payment-applications/${ctx.applicationId}/owner-decision`)
      .set(WEB_HEADERS)
      .set('Cookie', ctx.ownerReviewer.cookie)
      .set('Idempotency-Key', `idem-cert-${randomUUID()}`)
      .send({
        decision: 'CERTIFY',
        certifiedLines: [{ sovItemId: ctx.itemId, certifiedCumQty: '60' }],
      });
    expect(certified.status).toBe(200);
    const certificateId = certified.body.certificate.id as string;
    expect(certified.body.certificate.netPayable).toBe(48_757_500);
    const certificateDocs = await listDocs(ctx.qs.cookie, 'PaymentCertificate', certificateId);
    expect(certificateDocs.status).toBe(200);
    expect(certificateDocs.body).toHaveLength(2);
    expect(
      certificateDocs.body.map((doc: { documentType: string }) => doc.documentType).sort(),
    ).toEqual(['INVOICE', 'PAYMENT_CERTIFICATE']);
    const certificateDoc = await prisma.document.findFirstOrThrow({
      where: {
        entityType: 'PaymentCertificate',
        entityId: certificateId,
        documentType: 'PAYMENT_CERTIFICATE',
      },
    });
    expect(certificateDoc.documentNumber).toBe(certified.body.certificate.certificateNo);
    expect(certificateDoc.snapshotSha256).toBe(snapshotSha256(certificateDoc.snapshot));
    const certificateSnapshot = asRecord(certificateDoc.snapshot);
    expect(certificateSnapshot).toMatchObject({
      documentType: 'PAYMENT_CERTIFICATE',
      certificate: {
        kind: 'PROGRESS',
        certificateNo: certified.body.certificate.certificateNo,
        invoiceNo: certified.body.certificate.invoiceNo,
        applicationNumber: ctx.applicationNumber,
      },
      summary: {
        currentWorkValue: 60_000_000,
        advanceRecovery: 12_000_000,
        retentionWithheld: 3_000_000,
        invoiceDpp: 45_000_000,
        ppnAmount: 4_950_000,
        pphAmount: 1_192_500,
        netPayable: 48_757_500,
      },
      taxRuleSet: { code: 'ID_2026_V1' },
      actors: {
        certifiedBy: { name: expect.stringContaining('OWNER_REVIEWER') },
        approvals: [
          expect.objectContaining({ stepNo: 1, role: 'PROJECT_MANAGER' }),
          expect.objectContaining({ stepNo: 2, role: 'FINANCE_AR' }),
        ],
      },
    });
    expect(certificateSnapshot.lines).toEqual([
      expect.objectContaining({
        code: '1.1',
        certified: { qty: '60', bp: null, value: 60_000_000 },
        currentValue: 60_000_000,
      }),
    ]);
    const invoiceDoc = await prisma.document.findFirstOrThrow({
      where: {
        entityType: 'PaymentCertificate',
        entityId: certificateId,
        documentType: 'INVOICE',
      },
    });
    expect(invoiceDoc.documentNumber).toBe(certified.body.certificate.invoiceNo);
    const ownerCertificateDocs = await listDocs(
      ctx.ownerViewer.cookie,
      'PaymentCertificate',
      certificateId,
    );
    expect(ownerCertificateDocs.status).toBe(200);
    expect(ownerCertificateDocs.body).toHaveLength(2);

    // Handover PHO/FHO + retention release -> RETENTION_RELEASE_CERTIFICATE + INVOICE.
    const createEvent = async (kind: 'PHO' | 'FHO', eventDate: string) => {
      const event = await request(app.getHttpServer())
        .post(`/api/v1/contracts/${ctx.contractId}/handover-events`)
        .set(WEB_HEADERS)
        .set('Cookie', ctx.pm.cookie)
        .set('Idempotency-Key', `idem-ho-${randomUUID()}`)
        .send({ kind, eventDate });
      expect(event.status).toBe(201);
      const confirmedEvent = await request(app.getHttpServer())
        .post(`/api/v1/handover-events/${event.body.id as string}/owner-decision`)
        .set(WEB_HEADERS)
        .set('Cookie', ctx.ownerReviewer.cookie)
        .set('Idempotency-Key', `idem-hod-${randomUUID()}`)
        .send({ decision: 'APPROVE' });
      expect(confirmedEvent.status).toBe(200);
    };
    await createEvent('PHO', '2026-12-01');
    const release = await request(app.getHttpServer())
      .post(`/api/v1/contracts/${ctx.contractId}/retention-releases`)
      .set(WEB_HEADERS)
      .set('Cookie', ctx.fin.cookie)
      .set('Idempotency-Key', `idem-rel-${randomUUID()}`)
      .send({ milestone: 'PHO' });
    expect(release.status).toBe(201);
    const releaseId = release.body.id as string;
    const releaseDocs = await listDocs(ctx.qs.cookie, 'PaymentCertificate', releaseId);
    expect(releaseDocs.status).toBe(200);
    expect(
      releaseDocs.body.map((doc: { documentType: string }) => doc.documentType).sort(),
    ).toEqual(['RETENTION_RELEASE_CERTIFICATE', 'RETENTION_RELEASE_INVOICE']);
    const releaseDoc = await prisma.document.findFirstOrThrow({
      where: {
        entityType: 'PaymentCertificate',
        entityId: releaseId,
        documentType: 'RETENTION_RELEASE_CERTIFICATE',
      },
    });
    const releaseSnapshot = asRecord(releaseDoc.snapshot);
    expect(releaseSnapshot).toMatchObject({
      documentType: 'RETENTION_RELEASE_CERTIFICATE',
      certificate: { kind: 'RETENTION_RELEASE', releaseMilestone: 'PHO' },
      retention: {
        withheldTotal: 3_000_000,
        releasedBefore: 0,
        heldBalanceBefore: 3_000_000,
        releaseAmount: 1_500_000,
        heldBalanceAfter: 1_500_000,
      },
      summary: { invoiceDpp: 1_500_000, netPayable: 1_625_250 },
      event: { eventDate: '2026-12-01' },
    });

    // Change order approval -> CHANGE_ORDER document.
    await createEvent('FHO', '2026-12-10');
    const order = await request(app.getHttpServer())
      .post(`/api/v1/contracts/${ctx.contractId}/change-orders`)
      .set(WEB_HEADERS)
      .set('Cookie', ctx.qs.cookie)
      .send({
        title: 'Tambah pekerjaan',
        reason: 'Kebutuhan lapangan',
        lines: [
          {
            sovCode: '1.2',
            description: 'Pekerjaan tambahan',
            measurementMode: 'QUANTITY',
            unit: 'ls',
            quantity: '10',
            unitRate: '100000',
            amount: 1_000_000,
          },
        ],
      });
    expect(order.status).toBe(201);
    const orderSubmitted = await request(app.getHttpServer())
      .post(`/api/v1/change-orders/${order.body.id as string}/submit`)
      .set(WEB_HEADERS)
      .set('Cookie', ctx.qs.cookie)
      .set('Idempotency-Key', `idem-sub-co-${randomUUID()}`)
      .send({});
    expect(orderSubmitted.status).toBe(201);
    expect(
      (
        await request(app.getHttpServer())
          .post(`/api/v1/approvals/${orderSubmitted.body.id as string}/steps/1/decision`)
          .set(WEB_HEADERS)
          .set('Cookie', ctx.pm.cookie)
          .set('Idempotency-Key', `idem-co-step1-${randomUUID()}`)
          .send({ decision: 'APPROVE' })
      ).status,
    ).toBe(200);
    expect(
      (
        await request(app.getHttpServer())
          .post(`/api/v1/approvals/${orderSubmitted.body.id as string}/steps/2/decision`)
          .set(WEB_HEADERS)
          .set('Cookie', ctx.fin.cookie)
          .set('Idempotency-Key', `idem-co-step2-${randomUUID()}`)
          .send({ decision: 'APPROVE' })
      ).status,
    ).toBe(200);
    const orderApproved = await request(app.getHttpServer())
      .post(`/api/v1/change-orders/${order.body.id as string}/owner-decision`)
      .set(WEB_HEADERS)
      .set('Cookie', ctx.ownerReviewer.cookie)
      .set('Idempotency-Key', `idem-co-owner-${randomUUID()}`)
      .send({ decision: 'APPROVE', comment: 'Disetujui' });
    expect(orderApproved.status).toBe(200);
    const orderDocs = await listDocs(ctx.qs.cookie, 'ChangeOrder', order.body.id as string);
    expect(orderDocs.status).toBe(200);
    expect(orderDocs.body).toHaveLength(1);
    expect(orderDocs.body[0]).toMatchObject({
      documentType: 'CHANGE_ORDER',
      documentNumber: orderApproved.body.number,
      revision: 1,
      status: 'PENDING',
    });
    const orderDoc = await prisma.document.findUniqueOrThrow({
      where: { id: orderDocs.body[0].id as string },
    });
    expect(orderDoc.snapshotSha256).toBe(snapshotSha256(orderDoc.snapshot));
    const orderSnapshot = asRecord(orderDoc.snapshot);
    expect(orderSnapshot).toMatchObject({
      changeOrder: {
        number: orderApproved.body.number,
        title: 'Tambah pekerjaan',
        reason: 'Kebutuhan lapangan',
        ownerDecisionComment: 'Disetujui',
      },
      contractVersion: {
        previousVersionNo: 0,
        previousContractSum: 100_000_000,
        newVersionNo: 1,
        newContractSum: 101_000_000,
      },
      actors: {
        ownerDecidedBy: { name: expect.stringContaining('OWNER_REVIEWER') },
      },
    });
    expect(orderSnapshot.lines).toEqual([
      expect.objectContaining({
        code: '1.2',
        measurementMode: 'QUANTITY',
        quantity: '10',
        unitRate: '100000',
        amount: 1_000_000,
      }),
    ]);
    const ownerOrderDocs = await listDocs(
      ctx.ownerViewer.cookie,
      'ChangeOrder',
      order.body.id as string,
    );
    expect(ownerOrderDocs.status).toBe(200);
    expect(ownerOrderDocs.body).toHaveLength(1);

    const allDocuments = await prisma.document.findMany();
    expect(allDocuments).toHaveLength(7);
    expect(new Set(allDocuments.map((document) => document.verificationCode)).size).toBe(7);
    const pendingRenderJobs = await prisma.job.findMany({
      where: { type: 'DOCUMENT_RENDER', status: 'PENDING' },
    });
    expect(pendingRenderJobs).toHaveLength(7);
    for (const document of allDocuments) {
      expect(
        pendingRenderJobs.some((job) => asRecord(job.payload).documentId === document.id),
      ).toBe(true);
    }

    await expect(
      prisma.document.create({
        data: {
          organizationId: ctx.admin.orgId,
          contractId: ctx.contractId,
          documentType: 'PAYMENT_CERTIFICATE',
          documentNumber: certified.body.certificate.certificateNo,
          revision: 1,
          entityType: 'PaymentCertificate',
          entityId: certificateId,
          snapshot: {},
          snapshotSha256: '0'.repeat(64),
          verificationCode: 'DUPLICATE0000001',
        },
      }),
    ).rejects.toMatchObject({ code: 'P2002' });
  });
});
