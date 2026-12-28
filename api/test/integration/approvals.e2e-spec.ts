import { randomUUID } from 'node:crypto';
import type { NestExpressApplication } from '@nestjs/platform-express';
import request from 'supertest';
import { RateLimitService } from '../../src/platform/http/rate-limit.service';
import { PrismaService } from '../../src/platform/prisma/prisma.service';
import { PasswordService } from '../../src/platform/security/password.service';
import { createTestApp, extractSessionCookie, resetDatabase, WEB_HEADERS } from '../test-app';

type MemberRole = 'QS_ENGINEER' | 'PROJECT_MANAGER' | 'FINANCE_AR' | 'CONTRACTOR_ADMIN';

describe('Approval engine core (e2e)', () => {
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
    return {
      email,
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

  async function setupAddendumFlow() {
    const admin = await registerAdmin('Approval');
    const qs = await loginAs(admin.orgId, ['QS_ENGINEER']);
    const pm1 = await loginAs(admin.orgId, ['PROJECT_MANAGER']);
    const pm2 = await loginAs(admin.orgId, ['PROJECT_MANAGER']);
    const fin1 = await loginAs(admin.orgId, ['FINANCE_AR']);
    const fin2 = await loginAs(admin.orgId, ['FINANCE_AR']);
    const owner = await prisma.organization.create({
      data: { type: 'OWNER', name: `PT Owner ${suffix().slice(-4)}` },
    });
    const project = await request(app.getHttpServer())
      .post('/api/v1/projects')
      .set(WEB_HEADERS)
      .set('Cookie', admin.cookie)
      .send({ code: `PRJ-${suffix().slice(-6)}`, name: 'Proyek Approval', ownerOrgId: owner.id });
    expect(project.status).toBe(201);
    const contractNumber = `KTR-APR-${suffix().slice(-6)}`;
    const contract = await request(app.getHttpServer())
      .post(`/api/v1/projects/${project.body.id as string}/contracts`)
      .set(WEB_HEADERS)
      .set('Cookie', admin.cookie)
      .send({
        number: contractNumber,
        title: 'Kontrak Approval',
        startDate: '2026-01-01',
        plannedCompletionDate: '2026-12-31',
        baselineContractSum: 1_000_000_000,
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
        description: 'Pekerjaan dasar',
        measurementMode: 'QUANTITY',
        unit: 'ls',
        quantity: '100',
        unitRate: '10000000',
      });
    expect(item.status).toBe(201);
    const activate = await request(app.getHttpServer())
      .post(`/api/v1/contracts/${contractId}/activate`)
      .set(WEB_HEADERS)
      .set('Cookie', admin.cookie)
      .set('Idempotency-Key', `idem-act-${randomUUID()}`)
      .send({ expectedContractSum: 1_000_000_000 });
    expect(activate.status).toBe(201);
    return { admin, qs, pm1, pm2, fin1, fin2, contractId, contractNumber, orgId: admin.orgId };
  }

  async function createAddendum(cookie: string, contractId: string, withLine = true) {
    const response = await request(app.getHttpServer())
      .post(`/api/v1/contracts/${contractId}/change-orders`)
      .set(WEB_HEADERS)
      .set('Cookie', cookie)
      .send({
        title: 'Addendum pekerjaan tambahan',
        reason: 'Instruksi owner menambah lingkup',
        effectiveDate: '2026-07-01',
        ...(withLine
          ? {
              lines: [
                {
                  sovCode: `2.${Math.floor(Math.random() * 1000)}`,
                  description: 'Tambahan pekerjaan',
                  measurementMode: 'WEIGHT',
                  unit: 'ls',
                  amount: 10_000_000,
                },
              ],
            }
          : {}),
      });
    expect(response.status).toBe(201);
    return response.body as { id: string; number: string };
  }

  function submitAddendum(
    cookie: string,
    changeOrderId: string,
    key = `idem-submit-${randomUUID()}`,
  ) {
    return request(app.getHttpServer())
      .post(`/api/v1/change-orders/${changeOrderId}/submit`)
      .set(WEB_HEADERS)
      .set('Cookie', cookie)
      .set('Idempotency-Key', key);
  }

  function decide(
    cookie: string,
    requestId: string,
    stepNo: number,
    body: Record<string, unknown>,
    key = `idem-decide-${randomUUID()}`,
  ) {
    return request(app.getHttpServer())
      .post(`/api/v1/approvals/${requestId}/steps/${stepNo}/decision`)
      .set(WEB_HEADERS)
      .set('Cookie', cookie)
      .set('Idempotency-Key', key)
      .send(body);
  }

  it('runs PM -> Finance approval, updates domain status, and honours idempotency', async () => {
    const { admin, qs, pm1, fin1, contractId, contractNumber } = await setupAddendumFlow();
    const addendum = await createAddendum(qs.cookie, contractId);
    const submitKey = `idem-submit-${randomUUID()}`;

    const submitted = await submitAddendum(qs.cookie, addendum.id, submitKey);
    expect(submitted.status).toBe(201);
    expect(submitted.body).toMatchObject({
      entityType: 'CHANGE_ORDER',
      entityId: addendum.id,
      status: 'IN_PROGRESS',
      currentStepNo: 1,
      revisionNo: 1,
      entity: {
        label: `Addendum ${addendum.number}`,
        contractId,
        contractNumber,
        amount: 10_000_000,
      },
    });
    expect(submitted.body.steps).toEqual([
      expect.objectContaining({ stepNo: 1, requiredRole: 'PROJECT_MANAGER', status: 'PENDING' }),
      expect.objectContaining({ stepNo: 2, requiredRole: 'FINANCE_AR', status: 'PENDING' }),
    ]);
    const requestId = submitted.body.id as string;

    const replaySubmit = await submitAddendum(qs.cookie, addendum.id, submitKey);
    expect(replaySubmit.status).toBe(201);
    expect(replaySubmit.body.id).toBe(requestId);
    expect(await prisma.approvalRequest.count()).toBe(1);

    const resubmit = await submitAddendum(qs.cookie, addendum.id);
    expect(resubmit.status).toBe(409);
    expect(resubmit.body.error.code).toBe('CHANGE_ORDER_NOT_SUBMITTABLE');

    const order = await request(app.getHttpServer())
      .get(`/api/v1/change-orders/${addendum.id}`)
      .set('Cookie', qs.cookie);
    expect(order.status).toBe(200);
    expect(order.body.status).toBe('INTERNAL_REVIEW');
    expect(order.body.submittedAt).not.toBeNull();

    const pmQueue = await request(app.getHttpServer())
      .get('/api/v1/approvals?status=pending')
      .set('Cookie', pm1.cookie);
    expect(pmQueue.status).toBe(200);
    expect(pmQueue.body).toHaveLength(1);
    expect(pmQueue.body[0].id).toBe(requestId);

    const finQueueBefore = await request(app.getHttpServer())
      .get('/api/v1/approvals?status=pending')
      .set('Cookie', fin1.cookie);
    expect(finQueueBefore.status).toBe(200);
    expect(finQueueBefore.body).toHaveLength(0);

    const caNotAllowed = await request(app.getHttpServer())
      .get('/api/v1/approvals?status=pending')
      .set('Cookie', admin.cookie);
    expect(caNotAllowed.status).toBe(403);

    const detailAsAdmin = await request(app.getHttpServer())
      .get(`/api/v1/approvals/${requestId}`)
      .set('Cookie', admin.cookie);
    expect(detailAsAdmin.status).toBe(200);
    expect(detailAsAdmin.body.steps).toHaveLength(2);

    const step1Key = `idem-step1-${randomUUID()}`;
    const step1 = await decide(pm1.cookie, requestId, 1, { decision: 'APPROVE' }, step1Key);
    expect(step1.status).toBe(200);
    expect(step1.body).toMatchObject({
      status: 'IN_PROGRESS',
      currentStepNo: 2,
      steps: [
        expect.objectContaining({
          stepNo: 1,
          status: 'APPROVED',
          decidedByUserId: pm1.userId,
          comment: null,
        }),
        expect.objectContaining({ stepNo: 2, status: 'PENDING', decidedByUserId: null }),
      ],
    });
    expect(step1.body.steps[0].decidedAt).not.toBeNull();

    const replayStep1 = await decide(pm1.cookie, requestId, 1, { decision: 'APPROVE' }, step1Key);
    expect(replayStep1.status).toBe(200);
    expect(replayStep1.body.currentStepNo).toBe(2);
    const duplicateStep1 = await decide(pm1.cookie, requestId, 1, { decision: 'APPROVE' });
    expect(duplicateStep1.status).toBe(409);
    expect(duplicateStep1.body.error.code).toBe('APPROVAL_STALE');

    const orderAfterStep1 = await request(app.getHttpServer())
      .get(`/api/v1/change-orders/${addendum.id}`)
      .set('Cookie', qs.cookie);
    expect(orderAfterStep1.body.status).toBe('INTERNAL_REVIEW');

    const pmQueueAfter = await request(app.getHttpServer())
      .get('/api/v1/approvals?status=pending')
      .set('Cookie', pm1.cookie);
    expect(pmQueueAfter.body).toHaveLength(0);
    const finQueueAfter = await request(app.getHttpServer())
      .get('/api/v1/approvals?status=pending')
      .set('Cookie', fin1.cookie);
    expect(finQueueAfter.body).toHaveLength(1);

    const wrongRole = await decide(pm1.cookie, requestId, 2, { decision: 'APPROVE' });
    expect(wrongRole.status).toBe(403);
    expect(wrongRole.body.error.code).toBe('FORBIDDEN_ROLE');

    const step2 = await decide(fin1.cookie, requestId, 2, {
      decision: 'APPROVE',
      comment: 'Sesuai anggaran',
    });
    expect(step2.status).toBe(200);
    expect(step2.body).toMatchObject({
      status: 'APPROVED',
      currentStepNo: 2,
      steps: [
        expect.objectContaining({ stepNo: 1, status: 'APPROVED' }),
        expect.objectContaining({
          stepNo: 2,
          status: 'APPROVED',
          decidedByUserId: fin1.userId,
          comment: 'Sesuai anggaran',
        }),
      ],
    });
    expect(step2.body.closedAt).not.toBeNull();

    const orderAfter = await request(app.getHttpServer())
      .get(`/api/v1/change-orders/${addendum.id}`)
      .set('Cookie', qs.cookie);
    expect(orderAfter.body.status).toBe('OWNER_REVIEW');

    const lateDecision = await decide(fin1.cookie, requestId, 2, { decision: 'APPROVE' });
    expect(lateDecision.status).toBe(409);
    expect(lateDecision.body.error.code).toBe('APPROVAL_STALE');

    const decisionAudits = await prisma.auditEvent.findMany({
      where: {
        entityType: 'ApprovalRequest',
        entityId: requestId,
        action: 'approval.step_decided',
      },
      orderBy: { occurredAt: 'asc' },
    });
    expect(decisionAudits).toHaveLength(2);
    expect(decisionAudits.map((event) => event.actorUserId)).toEqual([pm1.userId, fin1.userId]);
    expect(decisionAudits[0]?.metadata).toMatchObject({
      stepNo: 1,
      requiredRole: 'PROJECT_MANAGER',
      decision: 'APPROVE',
      requestStatus: 'IN_PROGRESS',
    });
    expect(decisionAudits[1]?.metadata).toMatchObject({
      stepNo: 2,
      requiredRole: 'FINANCE_AR',
      decision: 'APPROVE',
      requestStatus: 'APPROVED',
    });
    expect(
      await prisma.auditEvent.count({
        where: {
          entityType: 'ChangeOrder',
          entityId: addendum.id,
          action: 'change_order.internal_approved',
        },
      }),
    ).toBe(1);
    expect(
      await prisma.auditEvent.count({
        where: {
          entityType: 'ChangeOrder',
          entityId: addendum.id,
          action: 'change_order.submitted',
        },
      }),
    ).toBe(1);
  });

  it('enforces four-eyes when one user holds both PM and Finance roles', async () => {
    const { admin, qs, fin1, contractId } = await setupAddendumFlow();
    const dual = await loginAs(admin.orgId, ['PROJECT_MANAGER', 'FINANCE_AR']);
    const addendum = await createAddendum(qs.cookie, contractId);
    const submitted = await submitAddendum(qs.cookie, addendum.id);
    expect(submitted.status).toBe(201);
    const requestId = submitted.body.id as string;

    const dualQueueBefore = await request(app.getHttpServer())
      .get('/api/v1/approvals?status=pending')
      .set('Cookie', dual.cookie);
    expect(dualQueueBefore.body).toHaveLength(1);

    const step1 = await decide(dual.cookie, requestId, 1, { decision: 'APPROVE' });
    expect(step1.status).toBe(200);
    expect(step1.body.currentStepNo).toBe(2);

    const dualQueueAfter = await request(app.getHttpServer())
      .get('/api/v1/approvals?status=pending')
      .set('Cookie', dual.cookie);
    expect(dualQueueAfter.body).toHaveLength(0);

    const violation = await decide(dual.cookie, requestId, 2, { decision: 'APPROVE' });
    expect(violation.status).toBe(409);
    expect(violation.body.error.code).toBe('FOUR_EYES_VIOLATION');
    expect(violation.body.error.details).toEqual([
      expect.objectContaining({ reason: 'four_eyes_violation', previousStepNo: 1 }),
    ]);

    const stillPending = await request(app.getHttpServer())
      .get(`/api/v1/approvals/${requestId}`)
      .set('Cookie', fin1.cookie);
    expect(stillPending.body.status).toBe('IN_PROGRESS');
    expect(stillPending.body.currentStepNo).toBe(2);
    expect(stillPending.body.steps[1].status).toBe('PENDING');
    expect(
      await prisma.auditEvent.count({
        where: {
          entityType: 'ApprovalRequest',
          entityId: requestId,
          action: 'approval.step_decided',
        },
      }),
    ).toBe(1);

    const approved = await decide(fin1.cookie, requestId, 2, { decision: 'APPROVE' });
    expect(approved.status).toBe(200);
    expect(approved.body.status).toBe('APPROVED');
  });

  it('handles REQUEST_CHANGES, new revision resubmission, and REJECT transitions', async () => {
    const { qs, pm1, fin1, contractId } = await setupAddendumFlow();
    const addendum = await createAddendum(qs.cookie, contractId);
    const first = await submitAddendum(qs.cookie, addendum.id);
    expect(first.status).toBe(201);
    expect(first.body.revisionNo).toBe(1);
    const request1 = first.body.id as string;

    const missingComment = await decide(pm1.cookie, request1, 1, { decision: 'REQUEST_CHANGES' });
    expect(missingComment.status).toBe(400);
    expect(missingComment.body.error.code).toBe('VALIDATION_ERROR');

    const changes = await decide(pm1.cookie, request1, 1, {
      decision: 'REQUEST_CHANGES',
      comment: 'Lengkapi justifikasi teknis',
    });
    expect(changes.status).toBe(200);
    expect(changes.body).toMatchObject({
      status: 'CHANGES_REQUESTED',
      steps: [
        expect.objectContaining({
          stepNo: 1,
          status: 'CHANGES_REQUESTED',
          comment: 'Lengkapi justifikasi teknis',
        }),
        expect.objectContaining({ stepNo: 2, status: 'SKIPPED' }),
      ],
    });
    expect(changes.body.closedAt).not.toBeNull();

    const orderChanges = await request(app.getHttpServer())
      .get(`/api/v1/change-orders/${addendum.id}`)
      .set('Cookie', qs.cookie);
    expect(orderChanges.body.status).toBe('CHANGES_REQUESTED');
    expect(
      await prisma.auditEvent.count({
        where: {
          entityType: 'ChangeOrder',
          entityId: addendum.id,
          action: 'change_order.changes_requested',
        },
      }),
    ).toBe(1);

    const stale = await decide(fin1.cookie, request1, 2, { decision: 'APPROVE' });
    expect(stale.status).toBe(409);
    expect(stale.body.error.code).toBe('APPROVAL_STALE');

    const patched = await request(app.getHttpServer())
      .patch(`/api/v1/change-orders/${addendum.id}`)
      .set(WEB_HEADERS)
      .set('Cookie', qs.cookie)
      .send({ reason: 'Justifikasi teknis dilengkapi' });
    expect(patched.status).toBe(200);
    expect(patched.body.status).toBe('DRAFT');

    const second = await submitAddendum(qs.cookie, addendum.id);
    expect(second.status).toBe(201);
    expect(second.body.id).not.toBe(request1);
    expect(second.body.revisionNo).toBe(2);
    expect(second.body.status).toBe('IN_PROGRESS');
    expect(second.body.currentStepNo).toBe(1);
    expect(second.body.steps.map((step: { status: string }) => step.status)).toEqual([
      'PENDING',
      'PENDING',
    ]);
    expect(await prisma.approvalRequest.count({ where: { entityId: addendum.id } })).toBe(2);
    const request2 = second.body.id as string;

    const approveStep1 = await decide(pm1.cookie, request2, 1, { decision: 'APPROVE' });
    expect(approveStep1.status).toBe(200);

    const rejectMissingComment = await decide(fin1.cookie, request2, 2, { decision: 'REJECT' });
    expect(rejectMissingComment.status).toBe(400);

    const rejected = await decide(fin1.cookie, request2, 2, {
      decision: 'REJECT',
      comment: 'Tidak sesuai lingkup kontrak',
    });
    expect(rejected.status).toBe(200);
    expect(rejected.body).toMatchObject({
      status: 'REJECTED',
      steps: [
        expect.objectContaining({ stepNo: 1, status: 'APPROVED' }),
        expect.objectContaining({
          stepNo: 2,
          status: 'REJECTED',
          comment: 'Tidak sesuai lingkup kontrak',
        }),
      ],
    });

    const orderRejected = await request(app.getHttpServer())
      .get(`/api/v1/change-orders/${addendum.id}`)
      .set('Cookie', qs.cookie);
    expect(orderRejected.body.status).toBe('REJECTED');
    expect(orderRejected.body.rejectedAt).not.toBeNull();
    expect(
      await prisma.auditEvent.count({
        where: {
          entityType: 'ChangeOrder',
          entityId: addendum.id,
          action: 'change_order.rejected',
        },
      }),
    ).toBe(1);

    const submitRejected = await submitAddendum(qs.cookie, addendum.id);
    expect(submitRejected.status).toBe(409);
    expect(submitRejected.body.error.code).toBe('CHANGE_ORDER_NOT_SUBMITTABLE');
  });

  it('lets only one of two concurrent actors decide the same step (I-04)', async () => {
    const { qs, pm1, fin1, fin2, contractId } = await setupAddendumFlow();
    const addendum = await createAddendum(qs.cookie, contractId);
    const submitted = await submitAddendum(qs.cookie, addendum.id);
    expect(submitted.status).toBe(201);
    const requestId = submitted.body.id as string;

    const step1 = await decide(pm1.cookie, requestId, 1, { decision: 'APPROVE' });
    expect(step1.status).toBe(200);

    const [first, second] = await Promise.all([
      decide(fin1.cookie, requestId, 2, { decision: 'APPROVE', comment: 'Dari Finance 1' }),
      decide(fin2.cookie, requestId, 2, { decision: 'APPROVE', comment: 'Dari Finance 2' }),
    ]);
    const statuses = [first.status, second.status].sort((a, b) => a - b);
    expect(statuses).toEqual([200, 409]);
    const conflict = first.status === 409 ? first : second;
    expect(conflict.body.error.code).toBe('APPROVAL_STALE');

    const finalRequest = await request(app.getHttpServer())
      .get(`/api/v1/approvals/${requestId}`)
      .set('Cookie', fin1.cookie);
    expect(finalRequest.status).toBe(200);
    expect(finalRequest.body.status).toBe('APPROVED');
    expect(finalRequest.body.steps[1].status).toBe('APPROVED');
    expect(
      await prisma.auditEvent.count({
        where: {
          entityType: 'ApprovalRequest',
          entityId: requestId,
          action: 'approval.step_decided',
        },
      }),
    ).toBe(2);

    const order = await request(app.getHttpServer())
      .get(`/api/v1/change-orders/${addendum.id}`)
      .set('Cookie', qs.cookie);
    expect(order.body.status).toBe('OWNER_REVIEW');
  });

  it('validates decisions, tenant scope, empty addendum submit, and cancels open approvals', async () => {
    const { admin, qs, pm1, fin1, contractId } = await setupAddendumFlow();
    const addendum = await createAddendum(qs.cookie, contractId);
    const emptyAddendum = await createAddendum(qs.cookie, contractId, false);

    const emptySubmit = await submitAddendum(qs.cookie, emptyAddendum.id);
    expect(emptySubmit.status).toBe(409);
    expect(emptySubmit.body.error.code).toBe('EMPTY_ADDENDUM');

    const submitted = await submitAddendum(qs.cookie, addendum.id);
    expect(submitted.status).toBe(201);
    const requestId = submitted.body.id as string;

    const unauth = await request(app.getHttpServer()).get('/api/v1/approvals');
    expect(unauth.status).toBe(401);

    const invalidDecision = await decide(pm1.cookie, requestId, 1, { decision: 'MAYBE' });
    expect(invalidDecision.status).toBe(400);

    const tooLongComment = await decide(fin1.cookie, requestId, 2, {
      decision: 'APPROVE',
      comment: 'x'.repeat(2001),
    });
    expect(tooLongComment.status).toBe(400);

    const wrongStep = await decide(fin1.cookie, requestId, 2, { decision: 'APPROVE' });
    expect(wrongStep.status).toBe(409);
    expect(wrongStep.body.error.code).toBe('APPROVAL_STALE');

    const missingStep = await decide(fin1.cookie, requestId, 9, { decision: 'APPROVE' });
    expect(missingStep.status).toBe(409);

    const other = await registerAdmin('TenantLain');
    const otherFin = await loginAs(other.orgId, ['FINANCE_AR']);
    const otherList = await request(app.getHttpServer())
      .get('/api/v1/approvals?status=all')
      .set('Cookie', otherFin.cookie);
    expect(otherList.status).toBe(200);
    expect(otherList.body).toHaveLength(0);
    const otherDetail = await request(app.getHttpServer())
      .get(`/api/v1/approvals/${requestId}`)
      .set('Cookie', otherFin.cookie);
    expect(otherDetail.status).toBe(404);
    const otherDecide = await decide(otherFin.cookie, requestId, 1, { decision: 'APPROVE' });
    expect(otherDecide.status).toBe(404);

    const allForAdmin = await request(app.getHttpServer())
      .get('/api/v1/approvals?status=all')
      .set('Cookie', admin.cookie);
    expect(allForAdmin.status).toBe(403);

    const cancelled = await request(app.getHttpServer())
      .post(`/api/v1/change-orders/${addendum.id}/cancel`)
      .set(WEB_HEADERS)
      .set('Cookie', qs.cookie);
    expect(cancelled.status).toBe(200);
    expect(cancelled.body.status).toBe('CANCELLED');

    const approvalAfterCancel = await request(app.getHttpServer())
      .get(`/api/v1/approvals/${requestId}`)
      .set('Cookie', pm1.cookie);
    expect(approvalAfterCancel.body.status).toBe('CANCELLED');
    expect(approvalAfterCancel.body.closedAt).not.toBeNull();
    expect(approvalAfterCancel.body.steps.map((step: { status: string }) => step.status)).toEqual([
      'SKIPPED',
      'SKIPPED',
    ]);

    const decideAfterCancel = await decide(pm1.cookie, requestId, 1, { decision: 'APPROVE' });
    expect(decideAfterCancel.status).toBe(409);
    expect(decideAfterCancel.body.error.code).toBe('APPROVAL_STALE');

    const submitCancelled = await submitAddendum(qs.cookie, addendum.id);
    expect(submitCancelled.status).toBe(409);
    expect(submitCancelled.body.error.code).toBe('CHANGE_ORDER_NOT_SUBMITTABLE');
  });
});
