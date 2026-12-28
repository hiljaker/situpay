import { randomUUID } from 'node:crypto';
import { Prisma } from '@prisma/client';
import type { NestExpressApplication } from '@nestjs/platform-express';
import request from 'supertest';
import { RateLimitService } from '../../src/platform/http/rate-limit.service';
import { PrismaService } from '../../src/platform/prisma/prisma.service';
import { PasswordService } from '../../src/platform/security/password.service';
import { createTestApp, extractSessionCookie, resetDatabase, WEB_HEADERS } from '../test-app';

type MemberRole = 'QS_ENGINEER' | 'PROJECT_MANAGER' | 'FINANCE_AR';

describe('Measurement confirmation, revisions & staleness (e2e)', () => {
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
    const admin = await registerAdmin('Konfirmasi');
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
        name: 'Proyek Konfirmasi',
        ownerOrgId: ownerOrg.id,
      });
    expect(project.status).toBe(201);
    const contract = await request(app.getHttpServer())
      .post(`/api/v1/projects/${project.body.id as string}/contracts`)
      .set(WEB_HEADERS)
      .set('Cookie', admin.cookie)
      .send({
        number: `KTR-KNF-${suffix().slice(-6)}`,
        title: 'Kontrak Konfirmasi',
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
    const version0Id = activate.body.versions[0].id as string;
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
      contractId,
      version0Id,
      periodId: period.body.id as string,
      quantityItemId: quantityItem.body.id as string,
      weightItemId: weightItem.body.id as string,
    };
  }

  async function createMeasurement(
    cookie: string,
    periodId: string,
    body: Record<string, unknown> = {},
  ) {
    const response = await request(app.getHttpServer())
      .post(`/api/v1/periods/${periodId}/measurements`)
      .set(WEB_HEADERS)
      .set('Cookie', cookie)
      .send(body);
    expect(response.status).toBe(201);
    return response.body as { id: string; revisionNo: number };
  }

  async function putLines(cookie: string, measurementId: string, body: Record<string, unknown>) {
    return request(app.getHttpServer())
      .put(`/api/v1/measurements/${measurementId}/lines`)
      .set(WEB_HEADERS)
      .set('Cookie', cookie)
      .send(body);
  }

  function confirm(cookie: string, measurementId: string, key = `idem-confirm-${randomUUID()}`) {
    return request(app.getHttpServer())
      .post(`/api/v1/measurements/${measurementId}/confirm`)
      .set(WEB_HEADERS)
      .set('Cookie', cookie)
      .set('Idempotency-Key', key)
      .send({});
  }

  async function seedAppRevision(
    contractId: string,
    periodId: string,
    contractVersionId: string,
    measurementId: string,
    number: string,
  ) {
    const application = await prisma.paymentApplication.create({
      data: {
        contractId,
        periodId,
        number,
        kind: 'PROGRESS',
        status: 'DRAFT',
        currentRevisionNo: 1,
      },
    });
    const revision = await prisma.paymentApplicationRevision.create({
      data: {
        applicationId: application.id,
        revisionNo: 1,
        contractVersionId,
        measurementId,
        staleFlags: [],
      },
    });
    await prisma.paymentApplication.update({
      where: { id: application.id },
      data: { currentRevisionId: revision.id },
    });
    return { application, revision };
  }

  it('confirms idempotently, supersedes prior revisions, requires note for decreases, and marks draft applications stale', async () => {
    const ctx = await setup();
    const first = await createMeasurement(ctx.qs.cookie, ctx.periodId);
    const saved = await putLines(ctx.qs.cookie, first.id, {
      lines: [
        { sovItemId: ctx.quantityItemId, cumQty: '40' },
        { sovItemId: ctx.weightItemId, cumPercentBp: 2500 },
      ],
    });
    expect(saved.status).toBe(200);

    const qsConfirm = await confirm(ctx.qs.cookie, first.id);
    expect(qsConfirm.status).toBe(403);
    const missingKey = await request(app.getHttpServer())
      .post(`/api/v1/measurements/${first.id}/confirm`)
      .set(WEB_HEADERS)
      .set('Cookie', ctx.pm.cookie)
      .send({});
    expect(missingKey.status).toBe(400);
    expect(missingKey.body.error.code).toBe('IDEMPOTENCY_KEY_REQUIRED');

    const confirmKey = `idem-confirm-${randomUUID()}`;
    const confirmed = await confirm(ctx.pm.cookie, first.id, confirmKey);
    expect(confirmed.status).toBe(200);
    expect(confirmed.body).toMatchObject({
      status: 'CONFIRMED',
      confirmedByUserId: ctx.pm.userId,
      totalEarned: 375_000_000,
      revisionNo: 1,
    });
    expect(confirmed.body.confirmedAt).not.toBeNull();

    const replay = await confirm(ctx.pm.cookie, first.id, confirmKey);
    expect(replay.status).toBe(200);
    expect(replay.body.status).toBe('CONFIRMED');
    const confirmAgain = await confirm(ctx.pm.cookie, first.id);
    expect(confirmAgain.status).toBe(409);
    expect(confirmAgain.body.error.code).toBe('MEASUREMENT_NOT_DRAFT');

    const editConfirmed = await putLines(ctx.qs.cookie, first.id, {
      lines: [
        { sovItemId: ctx.quantityItemId, cumQty: '45' },
        { sovItemId: ctx.weightItemId, cumPercentBp: 2500 },
      ],
    });
    expect(editConfirmed.status).toBe(409);
    expect(editConfirmed.body.error.code).toBe('MEASUREMENT_NOT_DRAFT');

    const oldApplication = await seedAppRevision(
      ctx.contractId,
      ctx.periodId,
      ctx.version0Id,
      first.id,
      'PA-OLD-1',
    );

    const revision = await createMeasurement(ctx.qs.cookie, ctx.periodId);
    expect(revision.revisionNo).toBe(2);
    const oldCurrentApplication = await seedAppRevision(
      ctx.contractId,
      ctx.periodId,
      ctx.version0Id,
      revision.id,
      'PA-CURRENT-1',
    );

    const lowered = await putLines(ctx.qs.cookie, revision.id, {
      lines: [
        { sovItemId: ctx.quantityItemId, cumQty: '30' },
        { sovItemId: ctx.weightItemId, cumPercentBp: 2500 },
      ],
    });
    expect(lowered.status).toBe(200);

    const withoutNote = await confirm(ctx.pm.cookie, revision.id);
    expect(withoutNote.status).toBe(409);
    expect(withoutNote.body.error.code).toBe('MEASUREMENT_NOTE_REQUIRED');
    expect(withoutNote.body.error.details).toEqual([
      expect.objectContaining({
        field: 'note',
        reason: 'required_for_decrease',
        minLength: 10,
        decreasedItems: [expect.objectContaining({ code: '1.1', previous: '40', current: '30' })],
      }),
    ]);

    const shortNote = await putLines(ctx.qs.cookie, revision.id, {
      lines: [{ sovItemId: ctx.quantityItemId, cumQty: '30' }],
      note: 'pendek',
    });
    expect(shortNote.status).toBe(200);
    const stillBlocked = await confirm(ctx.pm.cookie, revision.id);
    expect(stillBlocked.status).toBe(409);
    expect(stillBlocked.body.error.code).toBe('MEASUREMENT_NOTE_REQUIRED');
    expect(stillBlocked.body.error.details).toEqual([
      expect.objectContaining({ reason: 'too_short_for_decrease' }),
    ]);

    const noted = await putLines(ctx.qs.cookie, revision.id, {
      lines: [{ sovItemId: ctx.quantityItemId, cumQty: '30' }],
      note: 'Koreksi hasil opname ulang di lapangan',
    });
    expect(noted.status).toBe(200);
    expect(noted.body.note).toBe('Koreksi hasil opname ulang di lapangan');

    const confirmedRevision = await confirm(ctx.pm.cookie, revision.id);
    expect(confirmedRevision.status).toBe(200);
    expect(confirmedRevision.body).toMatchObject({
      status: 'CONFIRMED',
      revisionNo: 2,
      totalEarned: 275_000_000,
      note: 'Koreksi hasil opname ulang di lapangan',
    });

    const firstAfter = await prisma.progressMeasurement.findUniqueOrThrow({
      where: { id: first.id },
    });
    expect(firstAfter.status).toBe('SUPERSEDED');
    expect(firstAfter.confirmedByUserId).toBe(ctx.pm.userId);

    const staleOld = await prisma.paymentApplicationRevision.findUniqueOrThrow({
      where: { id: oldApplication.revision.id },
    });
    expect(staleOld.staleFlags).toEqual(['MEASUREMENT_STALE']);
    const stillFresh = await prisma.paymentApplicationRevision.findUniqueOrThrow({
      where: { id: oldCurrentApplication.revision.id },
    });
    expect(stillFresh.staleFlags).toEqual([]);

    const confirmedAudit = await prisma.auditEvent.findFirstOrThrow({
      where: {
        entityType: 'ProgressMeasurement',
        entityId: revision.id,
        action: 'measurement.confirmed',
      },
    });
    expect(confirmedAudit.metadata).toMatchObject({
      note: 'Koreksi hasil opname ulang di lapangan',
      supersededMeasurementIds: [first.id],
      staleApplicationRevisionIds: [oldApplication.revision.id],
      decreasedItems: [expect.objectContaining({ code: '1.1', previous: '40', current: '30' })],
    });
    expect(
      await prisma.auditEvent.count({
        where: {
          entityType: 'ProgressMeasurement',
          entityId: revision.id,
          action: 'measurement.decrease_noted',
        },
      }),
    ).toBe(1);
  });

  it('rejects confirmation below certified progress (PG-07) until progress catches up', async () => {
    const ctx = await setup();
    const measurement = await createMeasurement(ctx.qs.cookie, ctx.periodId);
    const saved = await putLines(ctx.qs.cookie, measurement.id, {
      lines: [
        { sovItemId: ctx.quantityItemId, cumQty: '40' },
        { sovItemId: ctx.weightItemId, cumPercentBp: 2500 },
      ],
    });
    expect(saved.status).toBe(200);

    await prisma.paymentCertificate.create({
      data: {
        contractId: ctx.contractId,
        contractVersionId: ctx.version0Id,
        kind: 'PROGRESS',
        certificateNo: 'PC-SEED-1',
        issueDate: new Date('2026-01-20T00:00:00.000Z'),
        lines: {
          create: [
            {
              sovItemId: ctx.quantityItemId,
              certifiedCumQty: new Prisma.Decimal('50'),
              certifiedCumBp: null,
              certifiedCumValue: 500_000_000n,
            },
            {
              sovItemId: ctx.weightItemId,
              certifiedCumQty: null,
              certifiedCumBp: 4000,
              certifiedCumValue: -40_000_000n,
            },
          ],
        },
      },
    });

    const below = await confirm(ctx.pm.cookie, measurement.id);
    expect(below.status).toBe(409);
    expect(below.body.error.code).toBe('PROGRESS_BELOW_CERTIFIED');
    expect(below.body.error.details).toEqual([
      expect.objectContaining({
        field: 'lines.0.cumQty',
        reason: 'below_certified',
        code: '1.1',
        certifiedProgress: '50',
        value: '40',
      }),
      expect.objectContaining({
        field: 'lines.1.cumPercentBp',
        reason: 'below_certified',
        code: '2.1',
        certifiedProgress: 4000,
        value: 2500,
      }),
    ]);

    const stillDraft = await prisma.progressMeasurement.findUniqueOrThrow({
      where: { id: measurement.id },
    });
    expect(stillDraft.status).toBe('DRAFT');

    const caughtUp = await putLines(ctx.qs.cookie, measurement.id, {
      lines: [
        { sovItemId: ctx.quantityItemId, cumQty: '50' },
        { sovItemId: ctx.weightItemId, cumPercentBp: 4000 },
      ],
    });
    expect(caughtUp.status).toBe(200);
    const confirmed = await confirm(ctx.pm.cookie, measurement.id);
    expect(confirmed.status).toBe(200);
    expect(confirmed.body.status).toBe('CONFIRMED');
    expect(confirmed.body.totalEarned).toBe(460_000_000);
  });

  it('rejects confirmation when the period is closed', async () => {
    const ctx = await setup();
    const measurement = await createMeasurement(ctx.qs.cookie, ctx.periodId);
    await prisma.billingPeriod.update({
      where: { id: ctx.periodId },
      data: { status: 'CLOSED', closedAt: new Date() },
    });
    const response = await confirm(ctx.pm.cookie, measurement.id);
    expect(response.status).toBe(409);
    expect(response.body.error.code).toBe('PERIOD_CLOSED');
  });
});
