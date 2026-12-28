import { randomUUID } from 'node:crypto';
import type { NestExpressApplication } from '@nestjs/platform-express';
import request from 'supertest';
import { RateLimitService } from '../../src/platform/http/rate-limit.service';
import { PrismaService } from '../../src/platform/prisma/prisma.service';
import { PasswordService } from '../../src/platform/security/password.service';
import { createTestApp, extractSessionCookie, resetDatabase, WEB_HEADERS } from '../test-app';

type MemberRole = 'QS_ENGINEER' | 'PROJECT_MANAGER' | 'FINANCE_AR';

describe('Payment application approval integration (e2e)', () => {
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

  async function registerAdmin(label: string) {
    const email = `admin-${label}-${suffix()}@situpay.test`.toLowerCase();
    const response = await request(app.getHttpServer())
      .post('/api/v1/auth/register-contractor')
      .set(WEB_HEADERS)
      .send({ orgName: `PT ${label}`, name: `Admin ${label}`, email, password: 'SitupayDemo123!' });
    expect(response.status).toBe(201);
    const cookie = extractSessionCookie(response.headers['set-cookie']);
    const me = await request(app.getHttpServer()).get('/api/v1/auth/me').set('Cookie', cookie);
    return { cookie, orgId: me.body.activeOrganization.id as string };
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

  async function setup() {
    const admin = await registerAdmin('PAAppr');
    const qs = await loginAs(admin.orgId, ['QS_ENGINEER']);
    const pm = await loginAs(admin.orgId, ['PROJECT_MANAGER']);
    const fin = await loginAs(admin.orgId, ['FINANCE_AR']);
    const ownerOrg = await prisma.organization.create({
      data: { type: 'OWNER', name: `PT Owner ${suffix().slice(-4)}` },
    });
    const project = await request(app.getHttpServer())
      .post('/api/v1/projects')
      .set(WEB_HEADERS)
      .set('Cookie', admin.cookie)
      .send({
        code: `PRJ-${suffix().slice(-6)}`,
        name: 'Proyek PA Approval',
        ownerOrgId: ownerOrg.id,
      });
    expect(project.status).toBe(201);
    const contractNumber = `KTR-PAA-${suffix().slice(-6)}`;
    const contract = await request(app.getHttpServer())
      .post(`/api/v1/projects/${project.body.id as string}/contracts`)
      .set(WEB_HEADERS)
      .set('Cookie', admin.cookie)
      .send({
        number: contractNumber,
        title: 'Kontrak PA Approval',
        startDate: '2026-01-01',
        plannedCompletionDate: '2027-12-31',
        baselineContractSum: 900_000_000,
        policy: { advance: { percentBp: 2000, recoveryMethod: 'PROPORTIONAL' } },
      });
    expect(contract.status).toBe(201);
    const contractId = contract.body.id as string;
    const quantityItem = await request(app.getHttpServer())
      .post(`/api/v1/contracts/${contractId}/draft/sov-items`)
      .set(WEB_HEADERS)
      .set('Cookie', admin.cookie)
      .send({
        code: '1.1',
        description: 'Galian tanah',
        measurementMode: 'QUANTITY',
        unit: 'm3',
        quantity: '100',
        unitRate: '10000000',
        sortOrder: 0,
      });
    expect(quantityItem.status).toBe(201);
    const weightItem = await request(app.getHttpServer())
      .post(`/api/v1/contracts/${contractId}/draft/sov-items`)
      .set(WEB_HEADERS)
      .set('Cookie', admin.cookie)
      .send({
        code: '2.1',
        description: 'Pengurangan lingkup',
        measurementMode: 'WEIGHT',
        unit: 'ls',
        amount: -100_000_000,
        sortOrder: 1,
      });
    expect(weightItem.status).toBe(201);
    const activate = await request(app.getHttpServer())
      .post(`/api/v1/contracts/${contractId}/activate`)
      .set(WEB_HEADERS)
      .set('Cookie', admin.cookie)
      .set('Idempotency-Key', `idem-act-${randomUUID()}`)
      .send({ expectedContractSum: 900_000_000 });
    expect(activate.status).toBe(201);
    const period = await request(app.getHttpServer())
      .post(`/api/v1/contracts/${contractId}/periods`)
      .set(WEB_HEADERS)
      .set('Cookie', fin.cookie)
      .send({ label: 'Termin 1 — Januari 2026', startDate: '2026-01-01', endDate: '2026-01-31' });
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
      .send({
        lines: [
          { sovItemId: quantityItem.body.id as string, cumQty: '60' },
          { sovItemId: weightItem.body.id as string, cumPercentBp: 3000 },
        ],
      });
    expect(saved.status).toBe(200);
    const confirmed = await request(app.getHttpServer())
      .post(`/api/v1/measurements/${measurement.body.id as string}/confirm`)
      .set(WEB_HEADERS)
      .set('Cookie', pm.cookie)
      .set('Idempotency-Key', `idem-conf-${randomUUID()}`)
      .send({});
    expect(confirmed.status).toBe(200);
    return { admin, qs, pm, fin, contractId, contractNumber, periodId };
  }

  async function createAndSubmit(cookie: string, periodId: string) {
    const created = await request(app.getHttpServer())
      .post(`/api/v1/periods/${periodId}/payment-applications`)
      .set(WEB_HEADERS)
      .set('Cookie', cookie)
      .send({});
    expect(created.status).toBe(201);
    const applicationId = created.body.id as string;
    const submitted = await request(app.getHttpServer())
      .post(`/api/v1/payment-applications/${applicationId}/submit`)
      .set(WEB_HEADERS)
      .set('Cookie', cookie)
      .set('Idempotency-Key', `idem-sub-${randomUUID()}`)
      .send({});
    expect(submitted.status).toBe(201);
    return {
      applicationId,
      number: created.body.number as string,
      approvalRequest: submitted.body,
    };
  }

  function decide(
    cookie: string,
    requestId: string,
    stepNo: number,
    body: Record<string, unknown>,
    key = `idem-dec-${randomUUID()}`,
  ) {
    return request(app.getHttpServer())
      .post(`/api/v1/approvals/${requestId}/steps/${stepNo}/decision`)
      .set(WEB_HEADERS)
      .set('Cookie', cookie)
      .set('Idempotency-Key', key)
      .send(body);
  }

  it('submits -> PM approve -> Finance approve -> OWNER_REVIEW with queue enrichment', async () => {
    const ctx = await setup();
    const { applicationId, number, approvalRequest } = await createAndSubmit(
      ctx.qs.cookie,
      ctx.periodId,
    );
    expect(approvalRequest).toMatchObject({
      entityType: 'PAYMENT_APPLICATION',
      entityId: applicationId,
      status: 'IN_PROGRESS',
      entity: {
        label: `Pengajuan ${number}`,
        title: 'Termin 1 — Januari 2026 · revisi 1',
        contractId: ctx.contractId,
        contractNumber: ctx.contractNumber,
        amount: 570_000_000,
      },
    });
    const requestId = approvalRequest.id as string;

    const pmQueue = await request(app.getHttpServer())
      .get('/api/v1/approvals?status=pending')
      .set('Cookie', ctx.pm.cookie);
    expect(pmQueue.body).toHaveLength(1);
    expect(pmQueue.body[0]).toMatchObject({
      id: requestId,
      entity: { label: `Pengajuan ${number}`, amount: 570_000_000 },
    });
    const finQueueBefore = await request(app.getHttpServer())
      .get('/api/v1/approvals?status=pending')
      .set('Cookie', ctx.fin.cookie);
    expect(finQueueBefore.body).toHaveLength(0);

    const step1 = await decide(ctx.pm.cookie, requestId, 1, { decision: 'APPROVE' });
    expect(step1.status).toBe(200);
    expect(step1.body.currentStepNo).toBe(2);
    const finQueue = await request(app.getHttpServer())
      .get('/api/v1/approvals?status=pending')
      .set('Cookie', ctx.fin.cookie);
    expect(finQueue.body).toHaveLength(1);
    expect(finQueue.body[0].id).toBe(requestId);

    const step2 = await decide(ctx.fin.cookie, requestId, 2, {
      decision: 'APPROVE',
      comment: 'Sesuai kontrak',
    });
    expect(step2.status).toBe(200);
    expect(step2.body.status).toBe('APPROVED');

    const application = await request(app.getHttpServer())
      .get(`/api/v1/payment-applications/${applicationId}`)
      .set('Cookie', ctx.qs.cookie);
    expect(application.status).toBe(200);
    expect(application.body.status).toBe('OWNER_REVIEW');

    const approvedAudit = await prisma.auditEvent.findFirstOrThrow({
      where: {
        entityType: 'PaymentApplication',
        entityId: applicationId,
        action: 'payment_application.internal_approved',
      },
    });
    expect(approvedAudit.metadata).toMatchObject({
      contractId: ctx.contractId,
      periodId: ctx.periodId,
      revisionNo: 1,
      approvalRequestId: requestId,
    });

    const queuesAfter = await Promise.all([
      request(app.getHttpServer())
        .get('/api/v1/approvals?status=pending')
        .set('Cookie', ctx.pm.cookie),
      request(app.getHttpServer())
        .get('/api/v1/approvals?status=pending')
        .set('Cookie', ctx.fin.cookie),
    ]);
    expect(queuesAfter[0].body).toHaveLength(0);
    expect(queuesAfter[1].body).toHaveLength(0);

    const submitAgain = await request(app.getHttpServer())
      .post(`/api/v1/payment-applications/${applicationId}/submit`)
      .set(WEB_HEADERS)
      .set('Cookie', ctx.qs.cookie)
      .set('Idempotency-Key', `idem-sub-${randomUUID()}`)
      .send({});
    expect(submitAgain.status).toBe(409);
    expect(submitAgain.body.error.code).toBe('APPLICATION_STATE_CONFLICT');
  });

  it('handles internal REQUEST_CHANGES -> new revision -> approval -> REJECT', async () => {
    const ctx = await setup();
    const first = await createAndSubmit(ctx.qs.cookie, ctx.periodId);
    const requestId = first.approvalRequest.id as string;

    const missingComment = await decide(ctx.pm.cookie, requestId, 1, {
      decision: 'REQUEST_CHANGES',
    });
    expect(missingComment.status).toBe(400);

    const changes = await decide(ctx.pm.cookie, requestId, 1, {
      decision: 'REQUEST_CHANGES',
      comment: 'Lengkapi dokumen pendukung',
    });
    expect(changes.status).toBe(200);
    expect(changes.body.status).toBe('CHANGES_REQUESTED');

    const afterChanges = await request(app.getHttpServer())
      .get(`/api/v1/payment-applications/${first.applicationId}`)
      .set('Cookie', ctx.qs.cookie);
    expect(afterChanges.body.status).toBe('CHANGES_REQUESTED');
    const changesAudit = await prisma.auditEvent.findFirstOrThrow({
      where: {
        entityType: 'PaymentApplication',
        entityId: first.applicationId,
        action: 'payment_application.changes_requested',
      },
    });
    expect(changesAudit.metadata).toMatchObject({
      stepNo: 1,
      comment: 'Lengkapi dokumen pendukung',
    });

    const revised = await request(app.getHttpServer())
      .post(`/api/v1/payment-applications/${first.applicationId}/revisions`)
      .set(WEB_HEADERS)
      .set('Cookie', ctx.qs.cookie)
      .set('Idempotency-Key', `idem-rev-${randomUUID()}`)
      .send({ reason: 'Melengkapi dokumen pendukung' });
    expect(revised.status).toBe(201);
    expect(revised.body).toMatchObject({ status: 'DRAFT', currentRevisionNo: 2 });

    const resubmit = await request(app.getHttpServer())
      .post(`/api/v1/payment-applications/${first.applicationId}/submit`)
      .set(WEB_HEADERS)
      .set('Cookie', ctx.qs.cookie)
      .set('Idempotency-Key', `idem-sub-${randomUUID()}`)
      .send({});
    expect(resubmit.status).toBe(201);
    expect(resubmit.body.revisionNo).toBe(2);
    const request2 = resubmit.body.id as string;

    const approveStep1 = await decide(ctx.pm.cookie, request2, 1, { decision: 'APPROVE' });
    expect(approveStep1.status).toBe(200);
    const rejectMissingComment = await decide(ctx.fin.cookie, request2, 2, {
      decision: 'REJECT',
    });
    expect(rejectMissingComment.status).toBe(400);
    const rejected = await decide(ctx.fin.cookie, request2, 2, {
      decision: 'REJECT',
      comment: 'Tidak sesuai lingkup kontrak',
    });
    expect(rejected.status).toBe(200);
    expect(rejected.body.status).toBe('REJECTED');

    const afterReject = await request(app.getHttpServer())
      .get(`/api/v1/payment-applications/${first.applicationId}`)
      .set('Cookie', ctx.qs.cookie);
    expect(afterReject.body.status).toBe('REJECTED');
    const rejectAudit = await prisma.auditEvent.findFirstOrThrow({
      where: {
        entityType: 'PaymentApplication',
        entityId: first.applicationId,
        action: 'payment_application.rejected',
      },
    });
    expect(rejectAudit.metadata).toMatchObject({
      stepNo: 2,
      comment: 'Tidak sesuai lingkup kontrak',
      revisionNo: 2,
    });

    const replacement = await request(app.getHttpServer())
      .post(`/api/v1/periods/${ctx.periodId}/payment-applications`)
      .set(WEB_HEADERS)
      .set('Cookie', ctx.qs.cookie)
      .send({});
    expect(replacement.status).toBe(201);
    expect(replacement.body.number).toBe(`PA-${ctx.contractNumber}-2`);
  });

  it('enforces four-eyes with a dual-role user and filters queues by active org role', async () => {
    const ctx = await setup();
    const dual = await loginAs(ctx.admin.orgId, ['PROJECT_MANAGER', 'FINANCE_AR']);
    const { applicationId, approvalRequest } = await createAndSubmit(ctx.qs.cookie, ctx.periodId);
    const requestId = approvalRequest.id as string;

    const dualQueueBefore = await request(app.getHttpServer())
      .get('/api/v1/approvals?status=pending')
      .set('Cookie', dual.cookie);
    expect(dualQueueBefore.body).toHaveLength(1);

    const otherOrg = await registerAdmin('PAOther');
    const otherPm = await loginAs(otherOrg.orgId, ['PROJECT_MANAGER']);
    const otherQueue = await request(app.getHttpServer())
      .get('/api/v1/approvals?status=pending')
      .set('Cookie', otherPm.cookie);
    expect(otherQueue.body).toHaveLength(0);

    const step1 = await decide(dual.cookie, requestId, 1, { decision: 'APPROVE' });
    expect(step1.status).toBe(200);

    const dualQueueAfter = await request(app.getHttpServer())
      .get('/api/v1/approvals?status=pending')
      .set('Cookie', dual.cookie);
    expect(dualQueueAfter.body).toHaveLength(0);
    const finQueue = await request(app.getHttpServer())
      .get('/api/v1/approvals?status=pending')
      .set('Cookie', ctx.fin.cookie);
    expect(finQueue.body).toHaveLength(1);

    const violation = await decide(dual.cookie, requestId, 2, { decision: 'APPROVE' });
    expect(violation.status).toBe(409);
    expect(violation.body.error.code).toBe('FOUR_EYES_VIOLATION');

    const stillInReview = await request(app.getHttpServer())
      .get(`/api/v1/payment-applications/${applicationId}`)
      .set('Cookie', ctx.qs.cookie);
    expect(stillInReview.body.status).toBe('INTERNAL_REVIEW');

    const approved = await decide(ctx.fin.cookie, requestId, 2, { decision: 'APPROVE' });
    expect(approved.status).toBe(200);
    const ownerReview = await request(app.getHttpServer())
      .get(`/api/v1/payment-applications/${applicationId}`)
      .set('Cookie', ctx.qs.cookie);
    expect(ownerReview.body.status).toBe('OWNER_REVIEW');
    expect(
      await prisma.auditEvent.count({
        where: {
          entityType: 'PaymentApplication',
          entityId: applicationId,
          action: 'payment_application.internal_approved',
        },
      }),
    ).toBe(1);
  });
});
