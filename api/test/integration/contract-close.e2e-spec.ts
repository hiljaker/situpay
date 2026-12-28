import { randomUUID } from 'node:crypto';
import type { NestExpressApplication } from '@nestjs/platform-express';
import request from 'supertest';
import { RateLimitService } from '../../src/platform/http/rate-limit.service';
import { PrismaService } from '../../src/platform/prisma/prisma.service';
import { PasswordService } from '../../src/platform/security/password.service';
import { createTestApp, extractSessionCookie, resetDatabase, WEB_HEADERS } from '../test-app';

type MemberRole = 'QS_ENGINEER' | 'PROJECT_MANAGER' | 'FINANCE_AR';

describe('Contract close prerequisites & closed-state guards (e2e)', () => {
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

  async function createOwnerUser(
    ownerOrgId: string,
    role: 'OWNER_REVIEWER' | 'OWNER_VIEWER',
    projectId: string,
  ) {
    const email = `${role.toLowerCase()}-${suffix()}@situpay.test`;
    const user = await prisma.user.create({
      data: { email, name: role, passwordHash: await passwords.hash('OwnerDemo123!') },
    });
    await prisma.membership.create({
      data: { userId: user.id, organizationId: ownerOrgId, roles: { create: [{ role }] } },
    });
    await prisma.projectOwnerAccess.create({ data: { projectId, userId: user.id } });
    const login = await request(app.getHttpServer())
      .post('/api/v1/auth/login')
      .set(WEB_HEADERS)
      .send({ email, password: 'OwnerDemo123!' });
    expect(login.status).toBe(200);
    return { cookie: extractSessionCookie(login.headers['set-cookie']), userId: user.id };
  }

  async function setupBase() {
    const admin = await registerAdmin('Tutup');
    const qs = await loginAs(admin.orgId, ['QS_ENGINEER']);
    const pm = await loginAs(admin.orgId, ['PROJECT_MANAGER']);
    const fin = await loginAs(admin.orgId, ['FINANCE_AR']);
    const ownerOrg = await prisma.organization.create({
      data: { type: 'OWNER', name: `PT Owner Tutup ${suffix().slice(-4)}` },
    });
    const project = await request(app.getHttpServer())
      .post('/api/v1/projects')
      .set(WEB_HEADERS)
      .set('Cookie', admin.cookie)
      .send({ code: `PRJ-${suffix().slice(-6)}`, name: 'Proyek Tutup', ownerOrgId: ownerOrg.id });
    expect(project.status).toBe(201);
    const projectId = project.body.id as string;
    const ownerReviewer = await createOwnerUser(ownerOrg.id, 'OWNER_REVIEWER', projectId);
    const ownerViewer = await createOwnerUser(ownerOrg.id, 'OWNER_VIEWER', projectId);
    const contractNumber = `KTR-CLOSE-${suffix().slice(-6)}`;
    const contract = await request(app.getHttpServer())
      .post(`/api/v1/projects/${projectId}/contracts`)
      .set(WEB_HEADERS)
      .set('Cookie', admin.cookie)
      .send({
        number: contractNumber,
        title: 'Kontrak Tutup',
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
    return {
      admin,
      qs,
      pm,
      fin,
      ownerOrg,
      ownerReviewer,
      ownerViewer,
      projectId,
      contractId,
      contractNumber,
      itemId: item.body.id as string,
    };
  }

  function closeContract(cookie: string, contractId: string, key: string | null) {
    const builder = request(app.getHttpServer())
      .post(`/api/v1/contracts/${contractId}/close`)
      .set(WEB_HEADERS)
      .set('Cookie', cookie);
    if (key !== null) {
      builder.set('Idempotency-Key', key);
    }
    return builder.send({});
  }

  function blockerCodes(body: { error?: { details?: { code?: string }[] } }): string[] {
    return (body.error?.details ?? []).map((detail) => detail.code ?? '');
  }

  it('blocks closing with CONTRACT_CLOSE_BLOCKED listing every unmet prerequisite and enforces role/idempotency', async () => {
    const ctx = await setupBase();
    const period = await request(app.getHttpServer())
      .post(`/api/v1/contracts/${ctx.contractId}/periods`)
      .set(WEB_HEADERS)
      .set('Cookie', ctx.fin.cookie)
      .send({ label: 'Termin 1', startDate: '2026-01-01', endDate: '2026-01-31' });
    expect(period.status).toBe(201);
    const periodId = period.body.id as string;
    const measurement = await request(app.getHttpServer())
      .post(`/api/v1/periods/${periodId}/measurements`)
      .set(WEB_HEADERS)
      .set('Cookie', ctx.qs.cookie)
      .send({});
    expect(measurement.status).toBe(201);
    const saved = await request(app.getHttpServer())
      .put(`/api/v1/measurements/${measurement.body.id as string}/lines`)
      .set(WEB_HEADERS)
      .set('Cookie', ctx.qs.cookie)
      .send({ lines: [{ sovItemId: ctx.itemId, cumQty: '60' }] });
    expect(saved.status).toBe(200);
    const confirmed = await request(app.getHttpServer())
      .post(`/api/v1/measurements/${measurement.body.id as string}/confirm`)
      .set(WEB_HEADERS)
      .set('Cookie', ctx.pm.cookie)
      .set('Idempotency-Key', `idem-conf-${randomUUID()}`)
      .send({});
    expect(confirmed.status).toBe(200);
    const draft = await request(app.getHttpServer())
      .post(`/api/v1/periods/${periodId}/payment-applications`)
      .set(WEB_HEADERS)
      .set('Cookie', ctx.qs.cookie)
      .send({});
    expect(draft.status).toBe(201);
    await prisma.retentionLedgerEntry.create({
      data: {
        contractId: ctx.contractId,
        entryType: 'WITHHELD',
        amount: 1_000_000n,
        createdByUserId: ctx.pm.userId,
      },
    });

    const missingKey = await closeContract(ctx.admin.cookie, ctx.contractId, null);
    expect(missingKey.status).toBe(400);
    expect(missingKey.body.error.code).toBe('IDEMPOTENCY_KEY_REQUIRED');
    const qsForbidden = await closeContract(
      ctx.qs.cookie,
      ctx.contractId,
      `idem-close-${randomUUID()}`,
    );
    expect(qsForbidden.status).toBe(403);
    const finForbidden = await closeContract(
      ctx.fin.cookie,
      ctx.contractId,
      `idem-close-${randomUUID()}`,
    );
    expect(finForbidden.status).toBe(403);
    const other = await registerAdmin('TutupLain');
    const otherTenant = await closeContract(
      other.cookie,
      ctx.contractId,
      `idem-close-${randomUUID()}`,
    );
    expect(otherTenant.status).toBe(404);

    const blocked = await closeContract(
      ctx.admin.cookie,
      ctx.contractId,
      `idem-close-${randomUUID()}`,
    );
    expect(blocked.status).toBe(409);
    expect(blocked.body.error.code).toBe('CONTRACT_CLOSE_BLOCKED');
    const codes = blockerCodes(blocked.body);
    expect(codes).toEqual(
      expect.arrayContaining([
        'FHO_NOT_CONFIRMED',
        'PERIODS_NOT_CLOSED',
        'PAYMENT_APPLICATIONS_IN_PROGRESS',
        'RETENTION_BALANCE_OUTSTANDING',
      ]),
    );
    expect(codes).toHaveLength(4);
    expect(blocked.body.error.details).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ code: 'RETENTION_BALANCE_OUTSTANDING', balance: 1_000_000 }),
        expect.objectContaining({ code: 'PERIODS_NOT_CLOSED', count: 1 }),
        expect.objectContaining({ code: 'PAYMENT_APPLICATIONS_IN_PROGRESS', count: 1 }),
      ]),
    );
    const contractAfter = await prisma.contract.findUniqueOrThrow({
      where: { id: ctx.contractId },
    });
    expect(contractAfter.status).toBe('ACTIVE');
    expect(contractAfter.closedAt).toBeNull();
    expect(
      await prisma.auditEvent.count({
        where: { entityType: 'Contract', entityId: ctx.contractId, action: 'contract.closed' },
      }),
    ).toBe(0);
  });

  it('closes ACTIVE contract after FHO confirmation, zero retention and closed periods; blocks new period/applications and keeps AR readable', async () => {
    const ctx = await setupBase();
    const period = await request(app.getHttpServer())
      .post(`/api/v1/contracts/${ctx.contractId}/periods`)
      .set(WEB_HEADERS)
      .set('Cookie', ctx.fin.cookie)
      .send({ label: 'Termin 1', startDate: '2026-01-01', endDate: '2026-01-31' });
    expect(period.status).toBe(201);
    const periodId = period.body.id as string;
    const measurement = await request(app.getHttpServer())
      .post(`/api/v1/periods/${periodId}/measurements`)
      .set(WEB_HEADERS)
      .set('Cookie', ctx.qs.cookie)
      .send({});
    expect(measurement.status).toBe(201);
    const saved = await request(app.getHttpServer())
      .put(`/api/v1/measurements/${measurement.body.id as string}/lines`)
      .set(WEB_HEADERS)
      .set('Cookie', ctx.qs.cookie)
      .send({ lines: [{ sovItemId: ctx.itemId, cumQty: '60' }] });
    expect(saved.status).toBe(200);
    const confirmed = await request(app.getHttpServer())
      .post(`/api/v1/measurements/${measurement.body.id as string}/confirm`)
      .set(WEB_HEADERS)
      .set('Cookie', ctx.pm.cookie)
      .set('Idempotency-Key', `idem-conf-${randomUUID()}`)
      .send({});
    expect(confirmed.status).toBe(200);
    const draft = await request(app.getHttpServer())
      .post(`/api/v1/periods/${periodId}/payment-applications`)
      .set(WEB_HEADERS)
      .set('Cookie', ctx.qs.cookie)
      .send({});
    expect(draft.status).toBe(201);
    const submitted = await request(app.getHttpServer())
      .post(`/api/v1/payment-applications/${draft.body.id as string}/submit`)
      .set(WEB_HEADERS)
      .set('Cookie', ctx.qs.cookie)
      .set('Idempotency-Key', `idem-sub-${randomUUID()}`)
      .send({});
    expect(submitted.status).toBe(201);
    expect(
      (
        await request(app.getHttpServer())
          .post(`/api/v1/approvals/${submitted.body.id as string}/steps/1/decision`)
          .set(WEB_HEADERS)
          .set('Cookie', ctx.pm.cookie)
          .set('Idempotency-Key', `idem-step1-${randomUUID()}`)
          .send({ decision: 'APPROVE' })
      ).status,
    ).toBe(200);
    expect(
      (
        await request(app.getHttpServer())
          .post(`/api/v1/approvals/${submitted.body.id as string}/steps/2/decision`)
          .set(WEB_HEADERS)
          .set('Cookie', ctx.fin.cookie)
          .set('Idempotency-Key', `idem-step2-${randomUUID()}`)
          .send({ decision: 'APPROVE' })
      ).status,
    ).toBe(200);
    const certified = await request(app.getHttpServer())
      .post(`/api/v1/payment-applications/${draft.body.id as string}/owner-decision`)
      .set(WEB_HEADERS)
      .set('Cookie', ctx.ownerReviewer.cookie)
      .set('Idempotency-Key', `idem-cert-${randomUUID()}`)
      .send({
        decision: 'CERTIFY',
        certifiedLines: [{ sovItemId: ctx.itemId, certifiedCumQty: '60' }],
      });
    expect(certified.status).toBe(200);
    expect(certified.body.certificate.netPayable).toBe(48_757_500);

    const closePeriod = await request(app.getHttpServer())
      .post(`/api/v1/periods/${periodId}/close`)
      .set(WEB_HEADERS)
      .set('Cookie', ctx.fin.cookie)
      .set('Idempotency-Key', `idem-close-period-${randomUUID()}`)
      .send({ confirm: true });
    expect(closePeriod.status).toBe(200);

    const beforeFho = await closeContract(
      ctx.admin.cookie,
      ctx.contractId,
      `idem-close-${randomUUID()}`,
    );
    expect(beforeFho.status).toBe(409);
    expect(beforeFho.body.error.code).toBe('CONTRACT_CLOSE_BLOCKED');
    expect(blockerCodes(beforeFho.body).sort()).toEqual([
      'FHO_NOT_CONFIRMED',
      'RETENTION_BALANCE_OUTSTANDING',
    ]);

    const createEvent = (kind: 'PHO' | 'FHO', eventDate: string) =>
      request(app.getHttpServer())
        .post(`/api/v1/contracts/${ctx.contractId}/handover-events`)
        .set(WEB_HEADERS)
        .set('Cookie', ctx.pm.cookie)
        .set('Idempotency-Key', `idem-ho-${randomUUID()}`)
        .send({ kind, eventDate });
    const confirmEvent = (eventId: string) =>
      request(app.getHttpServer())
        .post(`/api/v1/handover-events/${eventId}/owner-decision`)
        .set(WEB_HEADERS)
        .set('Cookie', ctx.ownerReviewer.cookie)
        .set('Idempotency-Key', `idem-hod-${randomUUID()}`)
        .send({ decision: 'APPROVE' });
    const pho = await createEvent('PHO', '2026-12-01');
    expect(pho.status).toBe(201);
    expect((await confirmEvent(pho.body.id as string)).status).toBe(200);
    const fho = await createEvent('FHO', '2026-12-10');
    expect(fho.status).toBe(201);
    expect((await confirmEvent(fho.body.id as string)).status).toBe(200);

    const retentionOnly = await closeContract(
      ctx.admin.cookie,
      ctx.contractId,
      `idem-close-${randomUUID()}`,
    );
    expect(retentionOnly.status).toBe(409);
    expect(blockerCodes(retentionOnly.body)).toEqual(['RETENTION_BALANCE_OUTSTANDING']);
    expect(retentionOnly.body.error.details).toEqual([
      expect.objectContaining({
        code: 'RETENTION_BALANCE_OUTSTANDING',
        balance: 3_000_000,
      }),
    ]);

    const releaseMilestone = async (milestone: 'PHO' | 'FHO') => {
      const response = await request(app.getHttpServer())
        .post(`/api/v1/contracts/${ctx.contractId}/retention-releases`)
        .set(WEB_HEADERS)
        .set('Cookie', ctx.fin.cookie)
        .set('Idempotency-Key', `idem-rel-${randomUUID()}`)
        .send({ milestone });
      expect(response.status).toBe(201);
    };
    await releaseMilestone('PHO');
    const halfReleased = await closeContract(
      ctx.admin.cookie,
      ctx.contractId,
      `idem-close-${randomUUID()}`,
    );
    expect(halfReleased.status).toBe(409);
    expect(blockerCodes(halfReleased.body)).toEqual(['RETENTION_BALANCE_OUTSTANDING']);
    expect(halfReleased.body.error.details).toEqual([
      expect.objectContaining({ balance: 1_500_000 }),
    ]);
    await releaseMilestone('FHO');
    const ledger = await request(app.getHttpServer())
      .get(`/api/v1/contracts/${ctx.contractId}/retention-ledger`)
      .set('Cookie', ctx.qs.cookie);
    expect(ledger.status).toBe(200);
    expect(ledger.body.heldBalance).toBe(0);

    const closeKey = `idem-close-${randomUUID()}`;
    const closed = await closeContract(ctx.admin.cookie, ctx.contractId, closeKey);
    expect(closed.status).toBe(200);
    expect(closed.body).toMatchObject({
      id: ctx.contractId,
      status: 'CLOSED',
    });
    expect(closed.body.closedAt).not.toBeNull();
    const storedContract = await prisma.contract.findUniqueOrThrow({
      where: { id: ctx.contractId },
    });
    expect(storedContract.status).toBe('CLOSED');
    expect(storedContract.closedByUserId).toBe(ctx.admin.userId);
    const closeAudit = await prisma.auditEvent.findFirstOrThrow({
      where: { entityType: 'Contract', entityId: ctx.contractId, action: 'contract.closed' },
    });
    expect(closeAudit.organizationId).toBe(ctx.admin.orgId);
    expect(closeAudit.actorUserId).toBe(ctx.admin.userId);
    expect(closeAudit.metadata).toMatchObject({
      contractId: ctx.contractId,
      contractNumber: ctx.contractNumber,
    });

    const replay = await closeContract(ctx.admin.cookie, ctx.contractId, closeKey);
    expect(replay.status).toBe(200);
    expect(replay.body.closedAt).toBe(closed.body.closedAt);
    const closeAgain = await closeContract(
      ctx.admin.cookie,
      ctx.contractId,
      `idem-close-${randomUUID()}`,
    );
    expect(closeAgain.status).toBe(409);
    expect(closeAgain.body.error.code).toBe('CONTRACT_STATE_CONFLICT');

    const newPeriod = await request(app.getHttpServer())
      .post(`/api/v1/contracts/${ctx.contractId}/periods`)
      .set(WEB_HEADERS)
      .set('Cookie', ctx.fin.cookie)
      .send({ label: 'Termin 2', startDate: '2026-02-01', endDate: '2026-02-28' });
    expect(newPeriod.status).toBe(409);
    expect(newPeriod.body.error.code).toBe('CONTRACT_NOT_ACTIVE');
    const newApplication = await request(app.getHttpServer())
      .post(`/api/v1/periods/${periodId}/payment-applications`)
      .set(WEB_HEADERS)
      .set('Cookie', ctx.qs.cookie)
      .send({});
    expect(newApplication.status).toBe(409);
    expect(newApplication.body.error.code).toBe('PERIOD_CLOSED');

    const aging = await request(app.getHttpServer())
      .get(`/api/v1/contracts/${ctx.contractId}/ar-aging`)
      .set('Cookie', ctx.fin.cookie);
    expect(aging.status).toBe(200);
    expect(aging.body.totals.outstanding).toBe(52_008_000);
    const receivables = await request(app.getHttpServer())
      .get(`/api/v1/contracts/${ctx.contractId}/receivables`)
      .set('Cookie', ctx.fin.cookie);
    expect(receivables.status).toBe(200);
    expect(receivables.body.totals.outstanding).toBe(52_008_000);
    expect(receivables.body.items).toHaveLength(3);
    const ownerContract = await request(app.getHttpServer())
      .get(`/api/v1/contracts/${ctx.contractId}`)
      .set('Cookie', ctx.ownerViewer.cookie);
    expect(ownerContract.status).toBe(200);
    expect(ownerContract.body.status).toBe('CLOSED');
  });
});
