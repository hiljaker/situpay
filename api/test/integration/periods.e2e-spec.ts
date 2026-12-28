import { randomUUID } from 'node:crypto';
import type { NestExpressApplication } from '@nestjs/platform-express';
import request from 'supertest';
import { RateLimitService } from '../../src/platform/http/rate-limit.service';
import { PrismaService } from '../../src/platform/prisma/prisma.service';
import { PasswordService } from '../../src/platform/security/password.service';
import { createTestApp, extractSessionCookie, resetDatabase, WEB_HEADERS } from '../test-app';

type MemberRole = 'QS_ENGINEER' | 'PROJECT_MANAGER' | 'FINANCE_AR';
type OwnerRole = 'OWNER_REVIEWER' | 'OWNER_VIEWER';

describe('Billing periods lifecycle (e2e)', () => {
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

  async function createOwnerUser(ownerOrgId: string, role: OwnerRole, projectId?: string) {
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

  async function setup(activate = true) {
    const admin = await registerAdmin('Periode');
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
        name: 'Proyek Periode',
        ownerOrgId: ownerOrg.id,
      });
    expect(project.status).toBe(201);
    const projectId = project.body.id as string;
    const contract = await request(app.getHttpServer())
      .post(`/api/v1/projects/${projectId}/contracts`)
      .set(WEB_HEADERS)
      .set('Cookie', admin.cookie)
      .send({
        number: `KTR-PRD-${suffix().slice(-6)}`,
        title: 'Kontrak Periode',
        startDate: '2026-01-01',
        plannedCompletionDate: '2027-12-31',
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
        measurementMode: 'WEIGHT',
        amount: 1_000_000_000,
      });
    expect(item.status).toBe(201);
    if (activate) {
      const activation = await request(app.getHttpServer())
        .post(`/api/v1/contracts/${contractId}/activate`)
        .set(WEB_HEADERS)
        .set('Cookie', admin.cookie)
        .set('Idempotency-Key', `idem-act-${randomUUID()}`)
        .send({ expectedContractSum: 1_000_000_000 });
      expect(activation.status).toBe(201);
    }
    const ownerReviewer = await createOwnerUser(ownerOrg.id, 'OWNER_REVIEWER', projectId);
    const ownerNoAccess = await createOwnerUser(ownerOrg.id, 'OWNER_VIEWER');
    return {
      admin,
      qs,
      pm,
      fin,
      ownerOrgId: ownerOrg.id,
      ownerReviewer,
      ownerNoAccess,
      projectId,
      contractId,
    };
  }

  function createPeriod(cookie: string, contractId: string, body: Record<string, unknown>) {
    return request(app.getHttpServer())
      .post(`/api/v1/contracts/${contractId}/periods`)
      .set(WEB_HEADERS)
      .set('Cookie', cookie)
      .send(body);
  }

  function closePeriod(
    cookie: string,
    periodId: string,
    body: Record<string, unknown> = { confirm: true },
    key = `idem-close-${randomUUID()}`,
  ) {
    return request(app.getHttpServer())
      .post(`/api/v1/periods/${periodId}/close`)
      .set(WEB_HEADERS)
      .set('Cookie', cookie)
      .set('Idempotency-Key', key)
      .send(body);
  }

  it('creates sequential periods, enforces one OPEN and validates dates and access', async () => {
    const ctx = await setup();
    const payload = {
      label: 'Termin 1 — Januari 2026',
      startDate: '2026-01-01',
      endDate: '2026-01-31',
      cutoffDate: '2026-01-25',
    };

    const unauth = await request(app.getHttpServer())
      .post(`/api/v1/contracts/${ctx.contractId}/periods`)
      .set(WEB_HEADERS)
      .send(payload);
    expect(unauth.status).toBe(401);
    const qsForbidden = await createPeriod(ctx.qs.cookie, ctx.contractId, payload);
    expect(qsForbidden.status).toBe(403);
    const ownerForbidden = await createPeriod(ctx.ownerReviewer.cookie, ctx.contractId, payload);
    expect(ownerForbidden.status).toBe(403);

    const invalidRange = await createPeriod(ctx.fin.cookie, ctx.contractId, {
      ...payload,
      endDate: '2025-12-31',
    });
    expect(invalidRange.status).toBe(400);

    const cutoffOutside = await createPeriod(ctx.fin.cookie, ctx.contractId, {
      ...payload,
      cutoffDate: '2026-02-01',
    });
    expect(cutoffOutside.status).toBe(409);
    expect(cutoffOutside.body.error.code).toBe('INVALID_PERIOD_CUTOFF');

    const futureCutoff = await createPeriod(ctx.fin.cookie, ctx.contractId, {
      ...payload,
      startDate: '2026-01-01',
      endDate: '2027-12-31',
      cutoffDate: '2027-12-31',
    });
    expect(futureCutoff.status).toBe(409);
    expect(futureCutoff.body.error.code).toBe('INVALID_PERIOD_CUTOFF');
    expect(futureCutoff.body.error.details).toEqual([
      expect.objectContaining({ reason: 'in_future' }),
    ]);

    const created = await createPeriod(ctx.fin.cookie, ctx.contractId, payload);
    expect(created.status).toBe(201);
    expect(created.body).toMatchObject({
      contractId: ctx.contractId,
      sequence: 1,
      label: payload.label,
      startDate: '2026-01-01',
      endDate: '2026-01-31',
      cutoffDate: '2026-01-25',
      status: 'OPEN',
      closedAt: null,
      closedByUserId: null,
      createdByUserId: ctx.fin.userId,
    });

    const secondOpen = await createPeriod(ctx.fin.cookie, ctx.contractId, {
      label: 'Termin 2 — Februari 2026',
      startDate: '2026-02-01',
      endDate: '2026-02-28',
    });
    expect(secondOpen.status).toBe(409);
    expect(secondOpen.body.error.code).toBe('PERIOD_ALREADY_OPEN');
    expect(secondOpen.body.error.details).toEqual([
      expect.objectContaining({ reason: 'period_already_open', periodId: created.body.id }),
    ]);

    const list = await request(app.getHttpServer())
      .get(`/api/v1/contracts/${ctx.contractId}/periods`)
      .set('Cookie', ctx.qs.cookie);
    expect(list.status).toBe(200);
    expect(list.body).toHaveLength(1);
    expect(list.body[0].sequence).toBe(1);

    const detailAsOwner = await request(app.getHttpServer())
      .get(`/api/v1/periods/${created.body.id as string}`)
      .set('Cookie', ctx.ownerReviewer.cookie);
    expect(detailAsOwner.status).toBe(200);
    expect(detailAsOwner.body.label).toBe(payload.label);
    const listAsOwner = await request(app.getHttpServer())
      .get(`/api/v1/contracts/${ctx.contractId}/periods`)
      .set('Cookie', ctx.ownerReviewer.cookie);
    expect(listAsOwner.status).toBe(200);
    expect(listAsOwner.body).toHaveLength(1);
    const noAccess = await request(app.getHttpServer())
      .get(`/api/v1/contracts/${ctx.contractId}/periods`)
      .set('Cookie', ctx.ownerNoAccess.cookie);
    expect(noAccess.status).toBe(404);

    const other = await registerAdmin('PeriodeLain');
    const otherQs = await loginAs(other.orgId, ['QS_ENGINEER']);
    const crossTenant = await request(app.getHttpServer())
      .get(`/api/v1/periods/${created.body.id as string}`)
      .set('Cookie', otherQs.cookie);
    expect(crossTenant.status).toBe(404);

    const patched = await request(app.getHttpServer())
      .patch(`/api/v1/periods/${created.body.id as string}`)
      .set(WEB_HEADERS)
      .set('Cookie', ctx.fin.cookie)
      .send({ label: 'Termin 1 — revisi label', cutoffDate: '2026-01-20' });
    expect(patched.status).toBe(200);
    expect(patched.body).toMatchObject({
      label: 'Termin 1 — revisi label',
      cutoffDate: '2026-01-20',
      startDate: '2026-01-01',
      endDate: '2026-01-31',
    });

    const badCutoffPatch = await request(app.getHttpServer())
      .patch(`/api/v1/periods/${created.body.id as string}`)
      .set(WEB_HEADERS)
      .set('Cookie', ctx.fin.cookie)
      .send({ cutoffDate: '2026-02-05' });
    expect(badCutoffPatch.status).toBe(409);
    expect(badCutoffPatch.body.error.code).toBe('INVALID_PERIOD_CUTOFF');

    const emptyPatch = await request(app.getHttpServer())
      .patch(`/api/v1/periods/${created.body.id as string}`)
      .set(WEB_HEADERS)
      .set('Cookie', ctx.fin.cookie)
      .send({});
    expect(emptyPatch.status).toBe(400);

    const qsPatch = await request(app.getHttpServer())
      .patch(`/api/v1/periods/${created.body.id as string}`)
      .set(WEB_HEADERS)
      .set('Cookie', ctx.qs.cookie)
      .send({ label: 'Tidak boleh' });
    expect(qsPatch.status).toBe(403);

    const draftCtx = await setup(false);
    const onDraft = await createPeriod(draftCtx.fin.cookie, draftCtx.contractId, payload);
    expect(onDraft.status).toBe(409);
    expect(onDraft.body.error.code).toBe('CONTRACT_NOT_ACTIVE');
  });

  it('blocks closing on active applications/jobs, locks the period, and starts the next sequence', async () => {
    const ctx = await setup();
    const created = await createPeriod(ctx.fin.cookie, ctx.contractId, {
      label: 'Termin 1',
      startDate: '2026-01-01',
      endDate: '2026-01-31',
    });
    expect(created.status).toBe(201);
    const periodId = created.body.id as string;

    const application = await prisma.paymentApplication.create({
      data: {
        contractId: ctx.contractId,
        periodId,
        number: 'PA-TEST-1',
        kind: 'PROGRESS',
        status: 'DRAFT',
        currentRevisionNo: 0,
      },
    });
    const pendingJob = await prisma.job.create({
      data: {
        type: 'DOCUMENT_RENDER',
        payload: { entityType: 'BILLING_PERIOD', entityId: periodId },
        status: 'PENDING',
        runAt: new Date(),
      },
    });

    const missingKey = await request(app.getHttpServer())
      .post(`/api/v1/periods/${periodId}/close`)
      .set(WEB_HEADERS)
      .set('Cookie', ctx.fin.cookie)
      .send({ confirm: true });
    expect(missingKey.status).toBe(400);
    expect(missingKey.body.error.code).toBe('IDEMPOTENCY_KEY_REQUIRED');

    const noConfirm = await closePeriod(ctx.fin.cookie, periodId, { confirm: false });
    expect(noConfirm.status).toBe(400);

    const blocked = await closePeriod(ctx.fin.cookie, periodId);
    expect(blocked.status).toBe(409);
    expect(blocked.body.error.code).toBe('PERIOD_CLOSE_BLOCKED');
    expect(blocked.body.error.details).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          reason: 'active_payment_application',
          applicationId: application.id,
          status: 'DRAFT',
        }),
        expect.objectContaining({
          reason: 'pending_document_job',
          jobId: pendingJob.id.toString(),
        }),
      ]),
    );

    await prisma.paymentApplication.update({
      where: { id: application.id },
      data: { status: 'CANCELLED' },
    });
    await prisma.job.update({
      where: { id: pendingJob.id },
      data: { status: 'SUCCEEDED', finishedAt: new Date() },
    });

    const closeKey = `idem-close-${randomUUID()}`;
    const closed = await closePeriod(ctx.fin.cookie, periodId, { confirm: true }, closeKey);
    expect(closed.status).toBe(200);
    expect(closed.body).toMatchObject({
      status: 'CLOSED',
      closedByUserId: ctx.fin.userId,
    });
    expect(closed.body.closedAt).not.toBeNull();

    const replay = await closePeriod(ctx.fin.cookie, periodId, { confirm: true }, closeKey);
    expect(replay.status).toBe(200);
    expect(replay.body.status).toBe('CLOSED');

    const closeAgain = await closePeriod(ctx.fin.cookie, periodId);
    expect(closeAgain.status).toBe(409);
    expect(closeAgain.body.error.code).toBe('PERIOD_CLOSED');

    const patchClosed = await request(app.getHttpServer())
      .patch(`/api/v1/periods/${periodId}`)
      .set(WEB_HEADERS)
      .set('Cookie', ctx.fin.cookie)
      .send({ label: 'Tidak boleh' });
    expect(patchClosed.status).toBe(409);
    expect(patchClosed.body.error.code).toBe('PERIOD_CLOSED');

    const overlapping = await createPeriod(ctx.fin.cookie, ctx.contractId, {
      label: 'Termin 2 overlap',
      startDate: '2026-01-31',
      endDate: '2026-02-28',
      cutoffDate: '2026-02-28',
    });
    expect(overlapping.status).toBe(409);
    expect(overlapping.body.error.code).toBe('PERIOD_OVERLAP');
    expect(overlapping.body.error.details).toEqual([
      expect.objectContaining({ reason: 'overlaps_previous_period', previousPeriodId: periodId }),
    ]);

    const second = await createPeriod(ctx.fin.cookie, ctx.contractId, {
      label: 'Termin 2',
      startDate: '2026-02-01',
      endDate: '2026-02-28',
    });
    expect(second.status).toBe(201);
    expect(second.body).toMatchObject({ sequence: 2, status: 'OPEN', cutoffDate: '2026-02-28' });

    const patchOverlapPrev = await request(app.getHttpServer())
      .patch(`/api/v1/periods/${second.body.id as string}`)
      .set(WEB_HEADERS)
      .set('Cookie', ctx.fin.cookie)
      .send({ startDate: '2026-01-15' });
    expect(patchOverlapPrev.status).toBe(409);
    expect(patchOverlapPrev.body.error.code).toBe('PERIOD_OVERLAP');

    const actions = await prisma.auditEvent.findMany({
      where: { entityType: 'BillingPeriod' },
      orderBy: { occurredAt: 'asc' },
    });
    expect(actions.map((event) => event.action)).toEqual([
      'billing_period.created',
      'billing_period.closed',
      'billing_period.created',
    ]);
  });

  it('allows only one of two concurrent period creations (I-09)', async () => {
    const ctx = await setup();
    const [first, second] = await Promise.all([
      createPeriod(ctx.fin.cookie, ctx.contractId, {
        label: 'Termin 1 A',
        startDate: '2026-01-01',
        endDate: '2026-01-31',
      }),
      createPeriod(ctx.admin.cookie, ctx.contractId, {
        label: 'Termin 1 B',
        startDate: '2026-02-01',
        endDate: '2026-02-28',
      }),
    ]);
    expect([first.status, second.status].sort((a, b) => a - b)).toEqual([201, 409]);
    const conflict = first.status === 409 ? first : second;
    expect(['PERIOD_ALREADY_OPEN', 'PERIOD_OVERLAP']).toContain(conflict.body.error.code);
    expect(await prisma.billingPeriod.count({ where: { contractId: ctx.contractId } })).toBe(1);
    const rows = await prisma.billingPeriod.findMany({ where: { contractId: ctx.contractId } });
    expect(rows[0]).toMatchObject({ sequence: 1, status: 'OPEN' });
  });
});
