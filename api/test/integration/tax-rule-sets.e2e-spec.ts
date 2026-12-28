import type { NestExpressApplication } from '@nestjs/platform-express';
import request from 'supertest';
import { RateLimitService } from '../../src/platform/http/rate-limit.service';
import { PrismaService } from '../../src/platform/prisma/prisma.service';
import { PasswordService } from '../../src/platform/security/password.service';
import { createTestApp, extractSessionCookie, resetDatabase, WEB_HEADERS } from '../test-app';

type MemberRole = 'QS_ENGINEER' | 'FINANCE_AR';

describe('Tax rule sets admin, lookup & snapshot (e2e)', () => {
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

  const baseRuleSet = {
    code: 'ID_2027_V1',
    name: 'Indonesia 2027 — contoh',
    effectiveFrom: '2027-01-01',
    ppnRateBp: 1200,
    ppnDppFactorNum: 11,
    ppnDppFactorDen: 12,
    pphRatesBp: { SMALL_SBU: 175, OTHER_SBU: 265, NO_SBU: 400, INTEGRATED_SBU: 265 },
    notes: 'Data contoh pengujian',
    sourceUrl: 'https://www.pajak.go.id',
  };

  it('seeds ID_2026_V1, resolves by date, and restricts admin endpoints', async () => {
    const admin = await registerAdmin('Pajak');
    const fin = await loginAs(admin.orgId, ['FINANCE_AR']);
    const qs = await loginAs(admin.orgId, ['QS_ENGINEER']);

    const unauth = await request(app.getHttpServer()).get('/api/v1/tax-rule-sets');
    expect(unauth.status).toBe(401);
    const qsList = await request(app.getHttpServer())
      .get('/api/v1/tax-rule-sets')
      .set('Cookie', qs.cookie);
    expect(qsList.status).toBe(403);

    const list = await request(app.getHttpServer())
      .get('/api/v1/tax-rule-sets')
      .set('Cookie', fin.cookie);
    expect(list.status).toBe(200);
    expect(list.body).toHaveLength(1);
    expect(list.body[0]).toMatchObject({
      code: 'ID_2026_V1',
      name: 'Indonesia 2026 — PPN 12% DPP 11/12, PPh PP 9/2022',
      effectiveFrom: '2026-01-01',
      effectiveTo: null,
      ppnRateBp: 1200,
      ppnDppFactorNum: 11,
      ppnDppFactorDen: 12,
      pphRatesBp: { SMALL_SBU: 175, OTHER_SBU: 265, NO_SBU: 400, INTEGRATED_SBU: 265 },
      sourceUrl: 'https://www.pajak.go.id',
    });
    expect(list.body[0].notes).toContain('Bukan nasihat pajak');

    const effective = await request(app.getHttpServer())
      .get('/api/v1/tax-rule-sets/effective?date=2026-06-15')
      .set('Cookie', fin.cookie);
    expect(effective.status).toBe(200);
    expect(effective.body.code).toBe('ID_2026_V1');

    const notFound = await request(app.getHttpServer())
      .get('/api/v1/tax-rule-sets/effective?date=2025-12-31')
      .set('Cookie', fin.cookie);
    expect(notFound.status).toBe(409);
    expect(notFound.body.error.code).toBe('TAX_RULE_SET_NOT_FOUND');

    const invalidDate = await request(app.getHttpServer())
      .get('/api/v1/tax-rule-sets/effective?date=2026-02-30')
      .set('Cookie', fin.cookie);
    expect(invalidDate.status).toBe(400);

    const qsCreate = await request(app.getHttpServer())
      .post('/api/v1/tax-rule-sets')
      .set(WEB_HEADERS)
      .set('Cookie', qs.cookie)
      .send(baseRuleSet);
    expect(qsCreate.status).toBe(403);
  });

  it('validates ranges/overlaps, patches only unused rule sets, and keeps certificate snapshots intact', async () => {
    const admin = await registerAdmin('PajakAdmin');
    const fin = await loginAs(admin.orgId, ['FINANCE_AR']);

    const list = await request(app.getHttpServer())
      .get('/api/v1/tax-rule-sets')
      .set('Cookie', admin.cookie);
    const seedId = list.body[0].id as string;

    const overlapSeed = await request(app.getHttpServer())
      .post('/api/v1/tax-rule-sets')
      .set(WEB_HEADERS)
      .set('Cookie', admin.cookie)
      .send(baseRuleSet);
    expect(overlapSeed.status).toBe(409);
    expect(overlapSeed.body.error.code).toBe('TAX_RULE_SET_OVERLAP');
    expect(overlapSeed.body.error.details).toEqual([
      expect.objectContaining({
        reason: 'overlaps_existing_rule_set',
        conflictingRuleSetId: seedId,
        conflictingCode: 'ID_2026_V1',
      }),
    ]);

    const invalidRange = await request(app.getHttpServer())
      .post('/api/v1/tax-rule-sets')
      .set(WEB_HEADERS)
      .set('Cookie', admin.cookie)
      .send({ ...baseRuleSet, effectiveFrom: '2027-06-01', effectiveTo: '2027-06-01' });
    expect(invalidRange.status).toBe(400);

    const invalidRates = await request(app.getHttpServer())
      .post('/api/v1/tax-rule-sets')
      .set(WEB_HEADERS)
      .set('Cookie', admin.cookie)
      .send({
        ...baseRuleSet,
        effectiveFrom: '2025-01-01',
        effectiveTo: '2025-12-31',
        pphRatesBp: { SMALL_SBU: 175, OTHER_SBU: 265 },
      });
    expect(invalidRates.status).toBe(400);

    const older = await request(app.getHttpServer())
      .post('/api/v1/tax-rule-sets')
      .set(WEB_HEADERS)
      .set('Cookie', admin.cookie)
      .send({
        ...baseRuleSet,
        code: 'ID_2025_V1',
        name: 'Indonesia 2025 — contoh',
        effectiveFrom: '2025-01-01',
        effectiveTo: '2026-01-01',
      });
    expect(older.status).toBe(201);
    expect(older.body).toMatchObject({
      code: 'ID_2025_V1',
      effectiveFrom: '2025-01-01',
      effectiveTo: '2026-01-01',
    });

    const duplicateCode = await request(app.getHttpServer())
      .post('/api/v1/tax-rule-sets')
      .set(WEB_HEADERS)
      .set('Cookie', admin.cookie)
      .send({
        ...baseRuleSet,
        code: 'ID_2025_V1',
        effectiveFrom: '2024-01-01',
        effectiveTo: '2024-12-31',
      });
    expect(duplicateCode.status).toBe(409);
    expect(duplicateCode.body.error.code).toBe('TAX_RULE_SET_CODE_CONFLICT');

    const overlapPatch = await request(app.getHttpServer())
      .patch(`/api/v1/tax-rule-sets/${older.body.id as string}`)
      .set(WEB_HEADERS)
      .set('Cookie', admin.cookie)
      .send({ effectiveFrom: '2025-06-01', effectiveTo: '2026-06-01' });
    expect(overlapPatch.status).toBe(409);
    expect(overlapPatch.body.error.code).toBe('TAX_RULE_SET_OVERLAP');

    // Close the off-the-shelf seed period, then add the 2027 rule set.
    const patchedSeed = await request(app.getHttpServer())
      .patch(`/api/v1/tax-rule-sets/${seedId}`)
      .set(WEB_HEADERS)
      .set('Cookie', admin.cookie)
      .send({ effectiveTo: '2027-01-01' });
    expect(patchedSeed.status).toBe(200);
    expect(patchedSeed.body.effectiveTo).toBe('2027-01-01');

    const future = await request(app.getHttpServer())
      .post('/api/v1/tax-rule-sets')
      .set(WEB_HEADERS)
      .set('Cookie', admin.cookie)
      .send(baseRuleSet);
    expect(future.status).toBe(201);
    expect(future.body).toMatchObject({ code: 'ID_2027_V1', effectiveFrom: '2027-01-01' });

    const effective2027 = await request(app.getHttpServer())
      .get('/api/v1/tax-rule-sets/effective?date=2027-02-01')
      .set('Cookie', fin.cookie);
    expect(effective2027.status).toBe(200);
    expect(effective2027.body.code).toBe('ID_2027_V1');
    const effective2026 = await request(app.getHttpServer())
      .get('/api/v1/tax-rule-sets/effective?date=2026-12-31')
      .set('Cookie', fin.cookie);
    expect(effective2026.body.code).toBe('ID_2026_V1');

    const patchedFuture = await request(app.getHttpServer())
      .patch(`/api/v1/tax-rule-sets/${future.body.id as string}`)
      .set(WEB_HEADERS)
      .set('Cookie', admin.cookie)
      .send({ name: 'Indonesia 2027 — revisi', ppnRateBp: 1100 });
    expect(patchedFuture.status).toBe(200);
    expect(patchedFuture.body).toMatchObject({
      name: 'Indonesia 2027 — revisi',
      ppnRateBp: 1100,
    });

    // Certificate references the 2026 seed with a snapshot of its rates.
    const contract = await prisma.contract.create({
      data: {
        projectId: (
          await prisma.project.create({
            data: {
              contractorOrgId: admin.orgId,
              code: `PRJ-${suffix().slice(-6)}`,
              name: 'Proyek Pajak',
            },
          })
        ).id,
        contractorOrgId: admin.orgId,
        number: `KTR-TAX-${suffix().slice(-6)}`,
        title: 'Kontrak Pajak',
        baselineContractSum: 1_000_000_000n,
        startDate: new Date('2026-01-01T00:00:00.000Z'),
        plannedCompletionDate: new Date('2026-12-31T00:00:00.000Z'),
      },
    });
    const certificate = await prisma.paymentCertificate.create({
      data: {
        contractId: contract.id,
        kind: 'PROGRESS',
        certificateNo: 'PC-TAX-1',
        issueDate: new Date('2026-06-30T00:00:00.000Z'),
        netPayable: 100_000_000n,
        taxRuleSetId: seedId,
        ppnRateBp: 1200,
        ppnDppFactorNum: 11,
        ppnDppFactorDen: 12,
        pphCategory: 'OTHER_SBU',
        pphRateBp: 265,
      },
    });

    const inUse = await request(app.getHttpServer())
      .patch(`/api/v1/tax-rule-sets/${seedId}`)
      .set(WEB_HEADERS)
      .set('Cookie', admin.cookie)
      .send({ ppnRateBp: 1100 });
    expect(inUse.status).toBe(409);
    expect(inUse.body.error.code).toBe('TAX_RULE_SET_IN_USE');
    expect(inUse.body.error.details).toEqual([
      expect.objectContaining({ reason: 'referenced_by_certificates', certificateCount: 1 }),
    ]);

    const seedRow = await prisma.taxRuleSet.findUniqueOrThrow({ where: { id: seedId } });
    expect(seedRow.ppnRateBp).toBe(1200);
    const snapshot = await prisma.paymentCertificate.findUniqueOrThrow({
      where: { id: certificate.id },
    });
    expect(snapshot).toMatchObject({
      taxRuleSetId: seedId,
      ppnRateBp: 1200,
      ppnDppFactorNum: 11,
      ppnDppFactorDen: 12,
      pphCategory: 'OTHER_SBU',
      pphRateBp: 265,
    });

    const lookupAfterUse = await request(app.getHttpServer())
      .get('/api/v1/tax-rule-sets/effective?date=2026-06-30')
      .set('Cookie', fin.cookie);
    expect(lookupAfterUse.body).toMatchObject({ id: seedId, ppnRateBp: 1200 });

    const audits = await prisma.auditEvent.findMany({
      where: { entityType: 'TaxRuleSet' },
      orderBy: { occurredAt: 'asc' },
    });
    expect(audits.map((event) => event.action)).toEqual([
      'tax_rule_set.created',
      'tax_rule_set.updated',
      'tax_rule_set.created',
      'tax_rule_set.updated',
    ]);
  });
});
