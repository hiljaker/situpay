import { randomUUID } from 'node:crypto';
import type { NestExpressApplication } from '@nestjs/platform-express';
import request from 'supertest';
import { RateLimitService } from '../../src/platform/http/rate-limit.service';
import { PrismaService } from '../../src/platform/prisma/prisma.service';
import { PasswordService } from '../../src/platform/security/password.service';
import { createTestApp, extractSessionCookie, resetDatabase, WEB_HEADERS } from '../test-app';

type MemberRole = 'QS_ENGINEER' | 'PROJECT_MANAGER' | 'FINANCE_AR';

describe('Progress measurements draft & earned (e2e)', () => {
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
    const admin = await registerAdmin('Ukur');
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
      .send({ code: `PRJ-${suffix().slice(-6)}`, name: 'Proyek Ukur', ownerOrgId: ownerOrg.id });
    expect(project.status).toBe(201);
    const contract = await request(app.getHttpServer())
      .post(`/api/v1/projects/${project.body.id as string}/contracts`)
      .set(WEB_HEADERS)
      .set('Cookie', admin.cookie)
      .send({
        number: `KTR-UKR-${suffix().slice(-6)}`,
        title: 'Kontrak Ukur',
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
    return {
      admin,
      qs,
      pm,
      fin,
      ownerOrgId: ownerOrg.id,
      contractId,
      periodId: period.body.id as string,
      quantityItemId: quantityItem.body.id as string,
      weightItemId: weightItem.body.id as string,
    };
  }

  function createMeasurement(cookie: string, periodId: string, body: Record<string, unknown> = {}) {
    return request(app.getHttpServer())
      .post(`/api/v1/periods/${periodId}/measurements`)
      .set(WEB_HEADERS)
      .set('Cookie', cookie)
      .send(body);
  }

  function putLines(cookie: string, measurementId: string, lines: Record<string, unknown>[]) {
    return request(app.getHttpServer())
      .put(`/api/v1/measurements/${measurementId}/lines`)
      .set(WEB_HEADERS)
      .set('Cookie', cookie)
      .send({ lines });
  }

  it('creates a zero-prefilled draft, upserts cumulative lines with earned values, and validates ranges', async () => {
    const ctx = await setup();

    const forbidden = await createMeasurement(ctx.fin.cookie, ctx.periodId);
    expect(forbidden.status).toBe(403);

    const created = await createMeasurement(ctx.qs.cookie, ctx.periodId);
    expect(created.status).toBe(201);
    expect(created.body).toMatchObject({
      contractId: ctx.contractId,
      periodId: ctx.periodId,
      periodLabel: 'Termin 1 — Januari 2026',
      periodSequence: 1,
      periodStatus: 'OPEN',
      revisionNo: 1,
      contractVersionNo: 0,
      status: 'DRAFT',
      itemCount: 2,
      totalEarned: 0,
    });
    expect(created.body.lines).toEqual([
      expect.objectContaining({
        sovItemId: ctx.quantityItemId,
        code: '1.1',
        measurementMode: 'QUANTITY',
        quantity: '100',
        cumQty: '0',
        cumPercentBp: null,
        earnedCumValue: 0,
      }),
      expect.objectContaining({
        sovItemId: ctx.weightItemId,
        code: '2.1',
        measurementMode: 'WEIGHT',
        itemAmount: -100_000_000,
        cumQty: null,
        cumPercentBp: 0,
        earnedCumValue: 0,
      }),
    ]);
    const measurementId = created.body.id as string;

    const duplicateDraft = await createMeasurement(ctx.pm.cookie, ctx.periodId);
    expect(duplicateDraft.status).toBe(409);
    expect(duplicateDraft.body.error.code).toBe('MEASUREMENT_DRAFT_EXISTS');

    const partial = await putLines(ctx.qs.cookie, measurementId, [
      { sovItemId: ctx.quantityItemId, cumQty: '25.5' },
    ]);
    expect(partial.status).toBe(200);
    expect(partial.body.totalEarned).toBe(255_000_000);
    expect(partial.body.lines[0]).toMatchObject({
      cumQty: '25.5',
      earnedCumValue: 255_000_000,
    });
    expect(partial.body.lines[1]).toMatchObject({ cumPercentBp: 0, earnedCumValue: 0 });

    const both = await putLines(ctx.pm.cookie, measurementId, [
      { sovItemId: ctx.quantityItemId, cumQty: '25.5' },
      { sovItemId: ctx.weightItemId, cumPercentBp: 5000 },
    ]);
    expect(both.status).toBe(200);
    expect(both.body.totalEarned).toBe(205_000_000);
    expect(both.body.lines[1]).toMatchObject({
      cumPercentBp: 5000,
      earnedCumValue: -50_000_000,
    });

    const overQuantity = await putLines(ctx.qs.cookie, measurementId, [
      { sovItemId: ctx.quantityItemId, cumQty: '100.0001' },
    ]);
    expect(overQuantity.status).toBe(409);
    expect(overQuantity.body.error.code).toBe('MEASUREMENT_VALUE_INVALID');
    expect(overQuantity.body.error.details).toEqual([
      expect.objectContaining({
        field: 'lines.0.cumQty',
        reason: 'out_of_range',
        maxQuantity: '100',
      }),
    ]);

    const overWeight = await putLines(ctx.qs.cookie, measurementId, [
      { sovItemId: ctx.weightItemId, cumPercentBp: 10001 },
    ]);
    expect(overWeight.status).toBe(409);
    expect(overWeight.body.error.code).toBe('MEASUREMENT_VALUE_INVALID');
    expect(overWeight.body.error.details).toEqual([
      expect.objectContaining({ field: 'lines.0.cumPercentBp', reason: 'out_of_range' }),
    ]);

    const negativeWeight = await putLines(ctx.qs.cookie, measurementId, [
      { sovItemId: ctx.weightItemId, cumPercentBp: -1 },
    ]);
    expect(negativeWeight.status).toBe(409);

    const wrongMode = await putLines(ctx.qs.cookie, measurementId, [
      { sovItemId: ctx.quantityItemId, cumPercentBp: 1000 },
    ]);
    expect(wrongMode.status).toBe(409);
    expect(wrongMode.body.error.details).toEqual([
      expect.objectContaining({ reason: 'required_for_quantity_mode' }),
      expect.objectContaining({ reason: 'forbidden_for_quantity_mode' }),
    ]);

    const floatPercent = await putLines(ctx.qs.cookie, measurementId, [
      { sovItemId: ctx.weightItemId, cumPercentBp: 10.5 },
    ]);
    expect(floatPercent.status).toBe(400);

    const unknownItem = await putLines(ctx.qs.cookie, measurementId, [
      { sovItemId: randomUUID(), cumPercentBp: 100 },
    ]);
    expect(unknownItem.status).toBe(400);

    const duplicateItem = await putLines(ctx.qs.cookie, measurementId, [
      { sovItemId: ctx.quantityItemId, cumQty: '10' },
      { sovItemId: ctx.quantityItemId, cumQty: '20' },
    ]);
    expect(duplicateItem.status).toBe(400);

    const quarter = await putLines(ctx.qs.cookie, measurementId, [
      { sovItemId: ctx.quantityItemId, cumQty: '100' },
      { sovItemId: ctx.weightItemId, cumPercentBp: 10000 },
    ]);
    expect(quarter.status).toBe(200);
    expect(quarter.body.totalEarned).toBe(900_000_000);

    const detail = await request(app.getHttpServer())
      .get(`/api/v1/measurements/${measurementId}`)
      .set('Cookie', ctx.fin.cookie);
    expect(detail.status).toBe(200);
    expect(detail.body.totalEarned).toBe(900_000_000);

    const list = await request(app.getHttpServer())
      .get(`/api/v1/periods/${ctx.periodId}/measurements`)
      .set('Cookie', ctx.admin.cookie);
    expect(list.status).toBe(200);
    expect(list.body).toHaveLength(1);
    expect(list.body[0].revisionNo).toBe(1);

    const closeBlocked = await request(app.getHttpServer())
      .post(`/api/v1/periods/${ctx.periodId}/close`)
      .set(WEB_HEADERS)
      .set('Cookie', ctx.fin.cookie)
      .set('Idempotency-Key', `idem-close-${randomUUID()}`)
      .send({ confirm: true });
    expect(closeBlocked.status).toBe(409);
    expect(closeBlocked.body.error.code).toBe('PERIOD_CLOSE_BLOCKED');
    expect(closeBlocked.body.error.details).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ reason: 'draft_measurement', measurementId }),
      ]),
    );

    const auditActions = await prisma.auditEvent.findMany({
      where: { entityType: 'ProgressMeasurement', entityId: measurementId },
      orderBy: { occurredAt: 'asc' },
    });
    expect(auditActions.map((event) => event.action)).toEqual([
      'measurement.created',
      'measurement.lines_updated',
      'measurement.lines_updated',
      'measurement.lines_updated',
    ]);
  });

  it('rejects cross-tenant access and mutations once the period is closed', async () => {
    const ctx = await setup();
    const created = await createMeasurement(ctx.qs.cookie, ctx.periodId);
    expect(created.status).toBe(201);
    const measurementId = created.body.id as string;

    const other = await registerAdmin('UkurLain');
    const otherQs = await loginAs(other.orgId, ['QS_ENGINEER']);
    for (const response of [
      await request(app.getHttpServer())
        .get(`/api/v1/measurements/${measurementId}`)
        .set('Cookie', otherQs.cookie),
      await request(app.getHttpServer())
        .get(`/api/v1/periods/${ctx.periodId}/measurements`)
        .set('Cookie', otherQs.cookie),
      await putLines(otherQs.cookie, measurementId, [
        { sovItemId: ctx.quantityItemId, cumQty: '1' },
      ]),
    ]) {
      expect(response.status).toBe(404);
    }

    await prisma.billingPeriod.update({
      where: { id: ctx.periodId },
      data: { status: 'CLOSED', closedAt: new Date() },
    });
    const patchClosed = await putLines(ctx.qs.cookie, measurementId, [
      { sovItemId: ctx.quantityItemId, cumQty: '10' },
    ]);
    expect(patchClosed.status).toBe(409);
    expect(patchClosed.body.error.code).toBe('PERIOD_CLOSED');
    const createClosed = await createMeasurement(ctx.qs.cookie, ctx.periodId);
    expect(createClosed.status).toBe(409);
    expect(createClosed.body.error.code).toBe('PERIOD_CLOSED');

    await prisma.billingPeriod.update({
      where: { id: ctx.periodId },
      data: { status: 'OPEN', closedAt: null },
    });
    await prisma.progressMeasurement.update({
      where: { id: measurementId },
      data: { status: 'CONFIRMED', confirmedAt: new Date() },
    });
    const editConfirmed = await putLines(ctx.qs.cookie, measurementId, [
      { sovItemId: ctx.quantityItemId, cumQty: '15' },
    ]);
    expect(editConfirmed.status).toBe(409);
    expect(editConfirmed.body.error.code).toBe('MEASUREMENT_NOT_DRAFT');
  });

  it('prefills a new revision from the period CONFIRMED measurement and the next period from prior CONFIRMED', async () => {
    const ctx = await setup();
    const first = await createMeasurement(ctx.qs.cookie, ctx.periodId);
    expect(first.status).toBe(201);
    const firstId = first.body.id as string;
    const saved = await putLines(ctx.qs.cookie, firstId, [
      { sovItemId: ctx.quantityItemId, cumQty: '40' },
      { sovItemId: ctx.weightItemId, cumPercentBp: 2500 },
    ]);
    expect(saved.status).toBe(200);
    expect(saved.body.totalEarned).toBe(375_000_000);

    await prisma.progressMeasurement.update({
      where: { id: firstId },
      data: { status: 'CONFIRMED', confirmedByUserId: ctx.pm.userId, confirmedAt: new Date() },
    });

    const revision = await createMeasurement(ctx.qs.cookie, ctx.periodId, {
      note: 'Revisi setelah opname ulang',
    });
    expect(revision.status).toBe(201);
    expect(revision.body).toMatchObject({
      revisionNo: 2,
      status: 'DRAFT',
      note: 'Revisi setelah opname ulang',
      totalEarned: 375_000_000,
    });
    expect(revision.body.lines[0]).toMatchObject({ cumQty: '40', earnedCumValue: 400_000_000 });
    expect(revision.body.lines[1]).toMatchObject({
      cumPercentBp: 2500,
      earnedCumValue: -25_000_000,
    });

    // Confirm revision 1 is still the CONFIRMED baseline; close period 1 after removing the draft.
    await prisma.progressMeasurement.update({
      where: { id: revision.body.id as string },
      data: { status: 'SUPERSEDED' },
    });
    const close = await request(app.getHttpServer())
      .post(`/api/v1/periods/${ctx.periodId}/close`)
      .set(WEB_HEADERS)
      .set('Cookie', ctx.fin.cookie)
      .set('Idempotency-Key', `idem-close-${randomUUID()}`)
      .send({ confirm: true });
    expect(close.status).toBe(200);

    const period2 = await request(app.getHttpServer())
      .post(`/api/v1/contracts/${ctx.contractId}/periods`)
      .set(WEB_HEADERS)
      .set('Cookie', ctx.fin.cookie)
      .send({ label: 'Termin 2 — Februari 2026', startDate: '2026-02-01', endDate: '2026-02-28' });
    expect(period2.status).toBe(201);
    const secondPeriodDraft = await createMeasurement(ctx.qs.cookie, period2.body.id as string);
    expect(secondPeriodDraft.status).toBe(201);
    expect(secondPeriodDraft.body).toMatchObject({
      revisionNo: 1,
      periodSequence: 2,
      totalEarned: 375_000_000,
    });
    expect(secondPeriodDraft.body.lines[0]).toMatchObject({
      cumQty: '40',
      earnedCumValue: 400_000_000,
    });
    expect(secondPeriodDraft.body.lines[1]).toMatchObject({
      cumPercentBp: 2500,
      earnedCumValue: -25_000_000,
    });

    const invalidVersion = await createMeasurement(ctx.qs.cookie, period2.body.id as string, {
      contractVersionId: randomUUID(),
    });
    expect(invalidVersion.status).toBe(400);
  });
});
