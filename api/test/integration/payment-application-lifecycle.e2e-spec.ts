import { randomUUID } from 'node:crypto';
import { Prisma } from '@prisma/client';
import type { NestExpressApplication } from '@nestjs/platform-express';
import request from 'supertest';
import { RateLimitService } from '../../src/platform/http/rate-limit.service';
import { PrismaService } from '../../src/platform/prisma/prisma.service';
import { PasswordService } from '../../src/platform/security/password.service';
import { createTestApp, extractSessionCookie, resetDatabase, WEB_HEADERS } from '../test-app';

type MemberRole = 'QS_ENGINEER' | 'PROJECT_MANAGER' | 'FINANCE_AR';

describe('Payment application lifecycle: submit, revisions & cancel (e2e)', () => {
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

  async function setup() {
    const admin = await registerAdmin('Lifecycle');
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
        name: 'Proyek Lifecycle',
        ownerOrgId: ownerOrg.id,
      });
    expect(project.status).toBe(201);
    const contractNumber = `KTR-LC-${suffix().slice(-6)}`;
    const contract = await request(app.getHttpServer())
      .post(`/api/v1/projects/${project.body.id as string}/contracts`)
      .set(WEB_HEADERS)
      .set('Cookie', admin.cookie)
      .send({
        number: contractNumber,
        title: 'Kontrak Lifecycle',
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
    const version0 = activate.body.versions[0] as { id: string };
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
    const measurementId = measurement.body.id as string;
    const saved = await request(app.getHttpServer())
      .put(`/api/v1/measurements/${measurementId}/lines`)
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
      .post(`/api/v1/measurements/${measurementId}/confirm`)
      .set(WEB_HEADERS)
      .set('Cookie', pm.cookie)
      .set('Idempotency-Key', `idem-conf-${randomUUID()}`)
      .send({});
    expect(confirmed.status).toBe(200);

    const certificate = await prisma.paymentCertificate.create({
      data: {
        contractId,
        contractVersionId: version0.id,
        kind: 'PROGRESS',
        certificateNo: 'PC-PREV-1',
        issueDate: new Date('2026-01-15T00:00:00.000Z'),
        netPayable: 150_000_000n,
        lines: {
          create: [
            {
              sovItemId: quantityItem.body.id as string,
              certifiedCumQty: new Prisma.Decimal('20'),
              certifiedCumBp: null,
              certifiedCumValue: 200_000_000n,
            },
            {
              sovItemId: weightItem.body.id as string,
              certifiedCumQty: null,
              certifiedCumBp: 1000,
              certifiedCumValue: -10_000_000n,
            },
          ],
        },
      },
    });
    return {
      admin,
      qs,
      pm,
      fin,
      projectId: project.body.id as string,
      ownerOrgId: ownerOrg.id,
      contractId,
      contractNumber,
      periodId,
      measurementId,
      quantityItemId: quantityItem.body.id as string,
      weightItemId: weightItem.body.id as string,
      certificateId: certificate.id,
    };
  }

  async function createDraft(cookie: string, periodId: string) {
    const response = await request(app.getHttpServer())
      .post(`/api/v1/periods/${periodId}/payment-applications`)
      .set(WEB_HEADERS)
      .set('Cookie', cookie)
      .send({});
    expect(response.status).toBe(201);
    return response.body as { id: string; number: string; currentRevision: { id: string } };
  }

  function updateDraft(cookie: string, applicationId: string, body: Record<string, unknown>) {
    return request(app.getHttpServer())
      .put(`/api/v1/payment-applications/${applicationId}/draft`)
      .set(WEB_HEADERS)
      .set('Cookie', cookie)
      .send(body);
  }

  function submit(cookie: string, applicationId: string, key = `idem-sub-${randomUUID()}`) {
    return request(app.getHttpServer())
      .post(`/api/v1/payment-applications/${applicationId}/submit`)
      .set(WEB_HEADERS)
      .set('Cookie', cookie)
      .set('Idempotency-Key', key)
      .send({});
  }

  function revise(
    cookie: string,
    applicationId: string,
    body: Record<string, unknown>,
    key = `idem-rev-${randomUUID()}`,
  ) {
    return request(app.getHttpServer())
      .post(`/api/v1/payment-applications/${applicationId}/revisions`)
      .set(WEB_HEADERS)
      .set('Cookie', cookie)
      .set('Idempotency-Key', key)
      .send(body);
  }

  function cancel(cookie: string, applicationId: string, key = `idem-cancel-${randomUUID()}`) {
    return request(app.getHttpServer())
      .post(`/api/v1/payment-applications/${applicationId}/cancel`)
      .set(WEB_HEADERS)
      .set('Cookie', cookie)
      .set('Idempotency-Key', key)
      .send({});
  }

  it('submits to internal approval idempotently and validates status, empty claim, bounds, stale and closed period', async () => {
    const ctx = await setup();
    const draft = await createDraft(ctx.qs.cookie, ctx.periodId);
    await updateDraft(ctx.qs.cookie, draft.id, {
      lines: [
        { sovItemId: ctx.quantityItemId, claimedCumQty: '50' },
        { sovItemId: ctx.weightItemId, claimedCumBp: 2500 },
      ],
      adjustments: [
        {
          category: 'PENALTY',
          description: 'Denda keterlambatan lima hari',
          amount: -5_000_000,
          affectsInvoiceDpp: false,
        },
      ],
    });

    const finSubmit = await submit(ctx.fin.cookie, draft.id);
    expect(finSubmit.status).toBe(403);

    const submitKey = `idem-sub-${randomUUID()}`;
    const submitted = await submit(ctx.qs.cookie, draft.id, submitKey);
    expect(submitted.status).toBe(201);
    expect(submitted.body).toMatchObject({
      entityType: 'PAYMENT_APPLICATION',
      entityId: draft.id,
      status: 'IN_PROGRESS',
      currentStepNo: 1,
      revisionNo: 1,
    });
    expect(submitted.body.steps).toEqual([
      expect.objectContaining({ stepNo: 1, requiredRole: 'PROJECT_MANAGER', status: 'PENDING' }),
      expect.objectContaining({ stepNo: 2, requiredRole: 'FINANCE_AR', status: 'PENDING' }),
    ]);
    const requestId = submitted.body.id as string;

    const replay = await submit(ctx.qs.cookie, draft.id, submitKey);
    expect(replay.status).toBe(201);
    expect(replay.body.id).toBe(requestId);
    expect(await prisma.approvalRequest.count()).toBe(1);

    const resubmit = await submit(ctx.pm.cookie, draft.id);
    expect(resubmit.status).toBe(409);
    expect(resubmit.body.error.code).toBe('APPLICATION_STATE_CONFLICT');

    const appDetail = await request(app.getHttpServer())
      .get(`/api/v1/payment-applications/${draft.id}`)
      .set('Cookie', ctx.qs.cookie);
    expect(appDetail.body).toMatchObject({ status: 'INTERNAL_REVIEW' });
    expect(appDetail.body.submittedAt).not.toBeNull();

    const duplicateCreate = await request(app.getHttpServer())
      .post(`/api/v1/periods/${ctx.periodId}/payment-applications`)
      .set(WEB_HEADERS)
      .set('Cookie', ctx.qs.cookie)
      .send({});
    expect(duplicateCreate.status).toBe(409);
    expect(duplicateCreate.body.error.code).toBe('APPLICATION_ACTIVE_EXISTS');

    const submitAudit = await prisma.auditEvent.findFirstOrThrow({
      where: {
        entityType: 'PaymentApplication',
        entityId: draft.id,
        action: 'payment_application.submitted',
      },
    });
    expect(submitAudit.metadata).toMatchObject({
      revisionNo: 1,
      approvalRequestId: requestId,
      approvalRevisionNo: 1,
    });

    const other = await registerAdmin('LifecycleLain');
    const otherQs = await loginAs(other.orgId, ['QS_ENGINEER']);
    expect((await submit(otherQs.cookie, draft.id)).status).toBe(404);
  });

  it('rejects empty claim, tampered bounds, stale measurement and closed period on submit', async () => {
    const ctx = await setup();
    const draft = await createDraft(ctx.qs.cookie, ctx.periodId);
    const atPrev = await updateDraft(ctx.qs.cookie, draft.id, {
      lines: [
        { sovItemId: ctx.quantityItemId, claimedCumQty: '20' },
        { sovItemId: ctx.weightItemId, claimedCumBp: 1000 },
      ],
    });
    expect(atPrev.status).toBe(200);
    const emptyClaim = await submit(ctx.qs.cookie, draft.id);
    expect(emptyClaim.status).toBe(409);
    expect(emptyClaim.body.error.code).toBe('EMPTY_CLAIM');

    const adjustmentOnly = await updateDraft(ctx.qs.cookie, draft.id, {
      adjustments: [
        {
          category: 'PENALTY',
          description: 'Denda tanpa klaim baru',
          amount: -1_000_000,
          affectsInvoiceDpp: false,
        },
      ],
    });
    expect(adjustmentOnly.status).toBe(200);
    const submittedWithAdjustment = await submit(ctx.qs.cookie, draft.id);
    expect(submittedWithAdjustment.status).toBe(201);
    expect(
      await prisma.approvalRequest.count({
        where: { entityType: 'PAYMENT_APPLICATION', entityId: draft.id },
      }),
    ).toBe(1);

    // Tampered stored claim above earned.
    const second = await setup();
    const tampered = await createDraft(second.qs.cookie, second.periodId);
    const line = await prisma.applicationLine.findFirstOrThrow({
      where: { revisionId: tampered.currentRevision.id, sovItemId: second.quantityItemId },
    });
    await prisma.applicationLine.update({
      where: { id: line.id },
      data: { claimedCumQty: new Prisma.Decimal('70'), claimedCumValue: 700_000_000n },
    });
    const above = await submit(second.qs.cookie, tampered.id);
    expect(above.status).toBe(409);
    expect(above.body.error.code).toBe('CLAIM_ABOVE_EARNED');
    expect(above.body.error.details).toEqual([
      expect.objectContaining({
        field: 'lines.0.claimedCumQty',
        reason: 'above_earned',
        code: '1.1',
        earnedProgress: '60',
      }),
    ]);

    // Stale measurement blocks submit.
    const third = await setup();
    const staleDraft = await createDraft(third.qs.cookie, third.periodId);
    const revision2 = await request(app.getHttpServer())
      .post(`/api/v1/periods/${third.periodId}/measurements`)
      .set(WEB_HEADERS)
      .set('Cookie', third.qs.cookie)
      .send({});
    expect(revision2.status).toBe(201);
    const savedLines = await request(app.getHttpServer())
      .put(`/api/v1/measurements/${revision2.body.id as string}/lines`)
      .set(WEB_HEADERS)
      .set('Cookie', third.qs.cookie)
      .send({
        lines: [
          { sovItemId: third.quantityItemId, cumQty: '60' },
          { sovItemId: third.weightItemId, cumPercentBp: 3000 },
        ],
      });
    expect(savedLines.status).toBe(200);
    const confirmed2 = await request(app.getHttpServer())
      .post(`/api/v1/measurements/${revision2.body.id as string}/confirm`)
      .set(WEB_HEADERS)
      .set('Cookie', third.pm.cookie)
      .set('Idempotency-Key', `idem-conf-${randomUUID()}`)
      .send({});
    expect(confirmed2.status).toBe(200);
    const staleSubmit = await submit(third.qs.cookie, staleDraft.id);
    expect(staleSubmit.status).toBe(409);
    expect(staleSubmit.body.error.code).toBe('APPLICATION_STALE');
    expect(staleSubmit.body.error.details).toEqual([
      expect.objectContaining({ flags: ['MEASUREMENT_STALE'] }),
    ]);
    expect(
      await prisma.approvalRequest.count({
        where: { entityType: 'PAYMENT_APPLICATION', entityId: staleDraft.id },
      }),
    ).toBe(0);

    // Closed period blocks submit.
    const fourth = await setup();
    const closedDraft = await createDraft(fourth.qs.cookie, fourth.periodId);
    await prisma.billingPeriod.update({
      where: { id: fourth.periodId },
      data: { status: 'CLOSED', closedAt: new Date() },
    });
    const periodClosed = await submit(fourth.qs.cookie, closedDraft.id);
    expect(periodClosed.status).toBe(409);
    expect(periodClosed.body.error.code).toBe('PERIOD_CLOSED');
  });

  it('creates a new revision from CHANGES_REQUESTED, keeps history, and allows resubmission', async () => {
    const ctx = await setup();
    const draft = await createDraft(ctx.qs.cookie, ctx.periodId);
    await updateDraft(ctx.qs.cookie, draft.id, {
      lines: [
        { sovItemId: ctx.quantityItemId, claimedCumQty: '55' },
        { sovItemId: ctx.weightItemId, claimedCumBp: 2600 },
      ],
      adjustments: [
        {
          category: 'PENALTY',
          description: 'Denda keterlambatan lima hari',
          amount: -2_000_000,
          affectsInvoiceDpp: false,
        },
      ],
    });
    const submitted = await submit(ctx.qs.cookie, draft.id);
    expect(submitted.status).toBe(201);

    const notChanges = await revise(ctx.qs.cookie, draft.id, {
      reason: 'Revisi sebelum diminta',
    });
    expect(notChanges.status).toBe(409);
    expect(notChanges.body.error.code).toBe('APPLICATION_STATE_CONFLICT');

    await prisma.paymentApplication.update({
      where: { id: draft.id },
      data: { status: 'CHANGES_REQUESTED' },
    });
    await prisma.approvalRequest.updateMany({
      where: {
        entityType: 'PAYMENT_APPLICATION',
        entityId: draft.id,
        status: 'IN_PROGRESS',
      },
      data: { status: 'CHANGES_REQUESTED', closedAt: new Date() },
    });

    const missingKey = await request(app.getHttpServer())
      .post(`/api/v1/payment-applications/${draft.id}/revisions`)
      .set(WEB_HEADERS)
      .set('Cookie', ctx.qs.cookie)
      .send({ reason: 'Tanpa idempotency key' });
    expect(missingKey.status).toBe(400);
    expect(missingKey.body.error.code).toBe('IDEMPOTENCY_KEY_REQUIRED');

    const missingReason = await revise(ctx.qs.cookie, draft.id, {});
    expect(missingReason.status).toBe(400);
    const shortReason = await revise(ctx.qs.cookie, draft.id, { reason: 'abc' });
    expect(shortReason.status).toBe(400);

    const revisionKey = `idem-rev-${randomUUID()}`;
    const revised = await revise(
      ctx.qs.cookie,
      draft.id,
      { reason: 'Perbaiki klaim item sesuai catatan owner' },
      revisionKey,
    );
    expect(revised.status).toBe(201);
    expect(revised.body).toMatchObject({
      status: 'DRAFT',
      currentRevisionNo: 2,
      submittedAt: submitted.body.submittedAt ?? null,
    });
    expect(revised.body.currentRevision).toMatchObject({
      revisionNo: 2,
      changeReason: 'Perbaiki klaim item sesuai catatan owner',
      staleFlags: [],
    });
    expect(revised.body.currentRevision.lines).toEqual([
      expect.objectContaining({
        code: '1.1',
        claimedCumQty: '55',
        claimedCumValue: 550_000_000,
      }),
      expect.objectContaining({
        code: '2.1',
        claimedCumBp: 2600,
        claimedCumValue: -26_000_000,
      }),
    ]);
    expect(revised.body.currentRevision.adjustments).toEqual([
      expect.objectContaining({
        description: 'Denda keterlambatan lima hari',
        amount: -2_000_000,
      }),
    ]);
    expect(revised.body.revisionHistory).toHaveLength(2);
    expect(revised.body.revisionHistory[0]).toMatchObject({
      revisionNo: 1,
      changeReason: null,
    });
    expect(revised.body.revisionHistory[1]).toMatchObject({
      revisionNo: 2,
      changeReason: 'Perbaiki klaim item sesuai catatan owner',
    });

    const replay = await revise(
      ctx.qs.cookie,
      draft.id,
      { reason: 'Perbaiki klaim item sesuai catatan owner' },
      revisionKey,
    );
    expect(replay.status).toBe(201);
    expect(replay.body.currentRevisionNo).toBe(2);
    expect(
      await prisma.paymentApplicationRevision.count({ where: { applicationId: draft.id } }),
    ).toBe(2);

    const againWhileDraft = await revise(ctx.qs.cookie, draft.id, {
      reason: 'Revisi kedua tanpa permintaan',
    });
    expect(againWhileDraft.status).toBe(409);

    // Old revision remains intact.
    const oldRevision = await prisma.paymentApplicationRevision.findFirstOrThrow({
      where: { applicationId: draft.id, revisionNo: 1 },
      include: { lines: { include: { sovItem: true } }, adjustments: true },
    });
    expect(
      oldRevision.lines.find((line) => line.sovItem.code === '1.1')?.claimedCumQty?.toString(),
    ).toBe('55');
    expect(oldRevision.adjustments).toHaveLength(1);

    const updatedRevision = await updateDraft(ctx.qs.cookie, draft.id, {
      lines: [
        { sovItemId: ctx.quantityItemId, claimedCumQty: '45' },
        { sovItemId: ctx.weightItemId, claimedCumBp: 2200 },
      ],
    });
    expect(updatedRevision.status).toBe(200);
    expect(updatedRevision.body.currentRevision.lines[0].claimedCumQty).toBe('45');
    const resubmitted = await submit(ctx.qs.cookie, draft.id);
    expect(resubmitted.status).toBe(201);
    expect(resubmitted.body.revisionNo).toBe(2);
    expect(resubmitted.body.entityId).toBe(draft.id);

    const revisedAudit = await prisma.auditEvent.findFirstOrThrow({
      where: {
        entityType: 'PaymentApplication',
        entityId: draft.id,
        action: 'payment_application.revised',
      },
    });
    expect(revisedAudit.metadata).toMatchObject({
      previousRevisionNo: 1,
      revisionNo: 2,
      changeReason: 'Perbaiki klaim item sesuai catatan owner',
    });
  });

  it('cancels applications (including open approvals), unblocks new drafts, and treats REJECTED as inactive', async () => {
    const ctx = await setup();
    const first = await createDraft(ctx.qs.cookie, ctx.periodId);

    const missingKey = await request(app.getHttpServer())
      .post(`/api/v1/payment-applications/${first.id}/cancel`)
      .set(WEB_HEADERS)
      .set('Cookie', ctx.qs.cookie)
      .send({});
    expect(missingKey.status).toBe(400);
    expect(missingKey.body.error.code).toBe('IDEMPOTENCY_KEY_REQUIRED');

    const cancelKey = `idem-cancel-${randomUUID()}`;
    const cancelled = await cancel(ctx.qs.cookie, first.id, cancelKey);
    expect(cancelled.status).toBe(200);
    expect(cancelled.body.status).toBe('CANCELLED');
    const replay = await cancel(ctx.qs.cookie, first.id, cancelKey);
    expect(replay.status).toBe(200);
    expect(replay.body.status).toBe('CANCELLED');
    const cancelAgain = await cancel(ctx.qs.cookie, first.id);
    expect(cancelAgain.status).toBe(409);
    expect(cancelAgain.body.error.code).toBe('APPLICATION_STATE_CONFLICT');

    const cancelledAudit = await prisma.auditEvent.findFirstOrThrow({
      where: {
        entityType: 'PaymentApplication',
        entityId: first.id,
        action: 'payment_application.cancelled',
      },
    });
    expect(cancelledAudit.metadata).toMatchObject({ cancelledApprovalRequestIds: [] });

    const second = await createDraft(ctx.qs.cookie, ctx.periodId);
    expect(second.number).toBe(`PA-${ctx.contractNumber}-2`);
    const submitted = await submit(ctx.qs.cookie, second.id);
    expect(submitted.status).toBe(201);
    const requestId = submitted.body.id as string;

    const cancelledInReview = await cancel(ctx.pm.cookie, second.id);
    expect(cancelledInReview.status).toBe(200);
    expect(cancelledInReview.body.status).toBe('CANCELLED');
    const approval = await prisma.approvalRequest.findUniqueOrThrow({
      where: { id: requestId },
      include: { steps: { orderBy: { stepNo: 'asc' } } },
    });
    expect(approval.status).toBe('CANCELLED');
    expect(approval.closedAt).not.toBeNull();
    expect(approval.steps.map((step) => step.status)).toEqual(['SKIPPED', 'SKIPPED']);
    const approvalApi = await request(app.getHttpServer())
      .get(`/api/v1/approvals/${requestId}`)
      .set('Cookie', ctx.pm.cookie);
    expect(approvalApi.status).toBe(200);
    expect(approvalApi.body.status).toBe('CANCELLED');

    const third = await createDraft(ctx.qs.cookie, ctx.periodId);
    expect(third.number).toBe(`PA-${ctx.contractNumber}-3`);
    await prisma.paymentApplication.update({
      where: { id: third.id },
      data: { status: 'REJECTED' },
    });
    const fourth = await createDraft(ctx.qs.cookie, ctx.periodId);
    expect(fourth.number).toBe(`PA-${ctx.contractNumber}-4`);

    await prisma.paymentApplication.update({
      where: { id: fourth.id },
      data: { status: 'CERTIFIED', certifiedAt: new Date() },
    });
    const cancelCertified = await cancel(ctx.qs.cookie, fourth.id);
    expect(cancelCertified.status).toBe(409);
    expect(cancelCertified.body.error.code).toBe('APPLICATION_STATE_CONFLICT');

    const finCancel = await cancel(ctx.fin.cookie, third.id);
    expect(finCancel.status).toBe(403);
    const other = await registerAdmin('CancelLain');
    const otherQs = await loginAs(other.orgId, ['QS_ENGINEER']);
    expect((await cancel(otherQs.cookie, fourth.id)).status).toBe(404);
  });

  it('exposes revisions and restricts owner access to submitted applications only', async () => {
    const ctx = await setup();
    const createOwnerUser = async (
      role: 'OWNER_REVIEWER' | 'OWNER_VIEWER',
      withAccess: boolean,
    ) => {
      const email = `${role.toLowerCase()}-${suffix()}@situpay.test`;
      const user = await prisma.user.create({
        data: { email, name: role, passwordHash: await passwords.hash('OwnerDemo123!') },
      });
      await prisma.membership.create({
        data: { userId: user.id, organizationId: ctx.ownerOrgId, roles: { create: [{ role }] } },
      });
      if (withAccess) {
        await prisma.projectOwnerAccess.create({
          data: { projectId: ctx.projectId, userId: user.id },
        });
      }
      const login = await request(app.getHttpServer())
        .post('/api/v1/auth/login')
        .set(WEB_HEADERS)
        .send({ email, password: 'OwnerDemo123!' });
      expect(login.status).toBe(200);
      return { cookie: extractSessionCookie(login.headers['set-cookie']), userId: user.id };
    };
    const ownerReviewer = await createOwnerUser('OWNER_REVIEWER', true);
    const ownerViewer = await createOwnerUser('OWNER_VIEWER', true);
    const ownerNoAccess = await createOwnerUser('OWNER_REVIEWER', false);

    const draft = await createDraft(ctx.qs.cookie, ctx.periodId);
    for (const response of [
      await request(app.getHttpServer())
        .get(`/api/v1/payment-applications/${draft.id}`)
        .set('Cookie', ownerReviewer.cookie),
      await request(app.getHttpServer())
        .get(`/api/v1/payment-applications/${draft.id}/revisions`)
        .set('Cookie', ownerReviewer.cookie),
    ]) {
      expect(response.status).toBe(404);
    }
    const ownerDraftList = await request(app.getHttpServer())
      .get(`/api/v1/contracts/${ctx.contractId}/payment-applications`)
      .set('Cookie', ownerReviewer.cookie);
    expect(ownerDraftList.status).toBe(200);
    expect(ownerDraftList.body).toEqual([]);
    const ownerDraftFilter = await request(app.getHttpServer())
      .get(`/api/v1/contracts/${ctx.contractId}/payment-applications?status=DRAFT`)
      .set('Cookie', ownerReviewer.cookie);
    expect(ownerDraftFilter.status).toBe(200);
    expect(ownerDraftFilter.body).toEqual([]);

    const submitted = await submit(ctx.qs.cookie, draft.id);
    expect(submitted.status).toBe(201);
    const requestId = submitted.body.id as string;
    const ownerInternal = await request(app.getHttpServer())
      .get(`/api/v1/payment-applications/${draft.id}`)
      .set('Cookie', ownerReviewer.cookie);
    expect(ownerInternal.status).toBe(404);

    const step1 = await request(app.getHttpServer())
      .post(`/api/v1/approvals/${requestId}/steps/1/decision`)
      .set(WEB_HEADERS)
      .set('Cookie', ctx.pm.cookie)
      .set('Idempotency-Key', `idem-step1-${randomUUID()}`)
      .send({ decision: 'APPROVE' });
    expect(step1.status).toBe(200);
    const step2 = await request(app.getHttpServer())
      .post(`/api/v1/approvals/${requestId}/steps/2/decision`)
      .set(WEB_HEADERS)
      .set('Cookie', ctx.fin.cookie)
      .set('Idempotency-Key', `idem-step2-${randomUUID()}`)
      .send({ decision: 'APPROVE' });
    expect(step2.status).toBe(200);

    const ownerDetail = await request(app.getHttpServer())
      .get(`/api/v1/payment-applications/${draft.id}`)
      .set('Cookie', ownerReviewer.cookie);
    expect(ownerDetail.status).toBe(200);
    expect(ownerDetail.body).toMatchObject({
      id: draft.id,
      status: 'OWNER_REVIEW',
      latestDecision: null,
    });
    const ownerViewerDetail = await request(app.getHttpServer())
      .get(`/api/v1/payment-applications/${draft.id}`)
      .set('Cookie', ownerViewer.cookie);
    expect(ownerViewerDetail.status).toBe(200);
    const ownerList = await request(app.getHttpServer())
      .get(`/api/v1/contracts/${ctx.contractId}/payment-applications`)
      .set('Cookie', ownerViewer.cookie);
    expect(ownerList.status).toBe(200);
    expect(ownerList.body).toHaveLength(1);
    const ownerRevisions = await request(app.getHttpServer())
      .get(`/api/v1/payment-applications/${draft.id}/revisions`)
      .set('Cookie', ownerViewer.cookie);
    expect(ownerRevisions.status).toBe(200);
    expect(ownerRevisions.body).toHaveLength(1);
    expect(ownerRevisions.body[0].lines).toHaveLength(2);

    const noAccessDetail = await request(app.getHttpServer())
      .get(`/api/v1/payment-applications/${draft.id}`)
      .set('Cookie', ownerNoAccess.cookie);
    expect(noAccessDetail.status).toBe(404);
    const noAccessList = await request(app.getHttpServer())
      .get(`/api/v1/contracts/${ctx.contractId}/payment-applications`)
      .set('Cookie', ownerNoAccess.cookie);
    expect(noAccessList.status).toBe(404);

    // Internal request changes on a fresh draft are not owner-visible, but the comment is surfaced to the contractor.
    const secondCtx = await setup();
    const secondDraft = await createDraft(secondCtx.qs.cookie, secondCtx.periodId);
    const secondSubmitted = await submit(secondCtx.qs.cookie, secondDraft.id);
    expect(secondSubmitted.status).toBe(201);
    const changes = await request(app.getHttpServer())
      .post(`/api/v1/approvals/${secondSubmitted.body.id as string}/steps/1/decision`)
      .set(WEB_HEADERS)
      .set('Cookie', secondCtx.pm.cookie)
      .set('Idempotency-Key', `idem-step1-${randomUUID()}`)
      .send({ decision: 'REQUEST_CHANGES', comment: 'Perbaiki volume item 1.1' });
    expect(changes.status).toBe(200);
    const contractorDetail = await request(app.getHttpServer())
      .get(`/api/v1/payment-applications/${secondDraft.id}`)
      .set('Cookie', secondCtx.qs.cookie);
    expect(contractorDetail.status).toBe(200);
    expect(contractorDetail.body).toMatchObject({
      status: 'CHANGES_REQUESTED',
      latestDecision: {
        status: 'CHANGES_REQUESTED',
        comment: 'Perbaiki volume item 1.1',
      },
    });
    expect(contractorDetail.body.latestDecision.decidedAt).not.toBeNull();

    const secondOwner = await prisma.user.create({
      data: {
        email: `owner2-${suffix()}@situpay.test`,
        name: 'Owner 2',
        passwordHash: await passwords.hash('OwnerDemo123!'),
      },
    });
    await prisma.membership.create({
      data: {
        userId: secondOwner.id,
        organizationId: secondCtx.ownerOrgId,
        roles: { create: [{ role: 'OWNER_REVIEWER' }] },
      },
    });
    await prisma.projectOwnerAccess.create({
      data: { projectId: secondCtx.projectId, userId: secondOwner.id },
    });
    const owner2Login = await request(app.getHttpServer())
      .post('/api/v1/auth/login')
      .set(WEB_HEADERS)
      .send({ email: secondOwner.email, password: 'OwnerDemo123!' });
    const owner2Cookie = extractSessionCookie(owner2Login.headers['set-cookie']);
    const hiddenChanges = await request(app.getHttpServer())
      .get(`/api/v1/payment-applications/${secondDraft.id}`)
      .set('Cookie', owner2Cookie);
    expect(hiddenChanges.status).toBe(404);

    const revisions = await request(app.getHttpServer())
      .get(`/api/v1/payment-applications/${secondDraft.id}/revisions`)
      .set('Cookie', secondCtx.fin.cookie);
    expect(revisions.status).toBe(200);
    expect(revisions.body).toHaveLength(1);
    expect(revisions.body[0]).toMatchObject({
      revisionNo: 1,
      changeReason: null,
    });

    // New revision via CHANGES_REQUESTED shows both revisions with full lines.
    const revised = await revise(secondCtx.qs.cookie, secondDraft.id, {
      reason: 'Perbaiki volume item 1.1',
    });
    expect(revised.status).toBe(201);
    const allRevisions = await request(app.getHttpServer())
      .get(`/api/v1/payment-applications/${secondDraft.id}/revisions`)
      .set('Cookie', secondCtx.qs.cookie);
    expect(allRevisions.status).toBe(200);
    expect(allRevisions.body).toHaveLength(2);
    expect(allRevisions.body[1]).toMatchObject({
      revisionNo: 2,
      changeReason: 'Perbaiki volume item 1.1',
    });
    expect(allRevisions.body[1].lines).toHaveLength(2);
  });
});
