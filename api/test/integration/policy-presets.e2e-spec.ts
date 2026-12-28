import type { NestExpressApplication } from '@nestjs/platform-express';
import request from 'supertest';
import { RateLimitService } from '../../src/platform/http/rate-limit.service';
import { PrismaService } from '../../src/platform/prisma/prisma.service';
import { PasswordService } from '../../src/platform/security/password.service';
import { createTestApp, extractSessionCookie, resetDatabase, WEB_HEADERS } from '../test-app';

describe('Policy presets & contract policy validation (e2e)', () => {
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
  const upperSuffix = () =>
    suffix()
      .replace(/[^A-Za-z0-9]/g, '')
      .toUpperCase();

  async function registerAdmin(label: string) {
    const email = `admin-${label}-${suffix()}@situpay.test`.toLowerCase();
    const response = await request(app.getHttpServer())
      .post('/api/v1/auth/register-contractor')
      .set(WEB_HEADERS)
      .send({ orgName: `PT ${label}`, name: `Admin ${label}`, email, password: 'SitupayDemo123!' });
    expect(response.status).toBe(201);
    const cookie = extractSessionCookie(response.headers['set-cookie']);
    const me = await request(app.getHttpServer()).get('/api/v1/auth/me').set('Cookie', cookie);
    return { email, cookie, orgId: me.body.activeOrganization.id as string };
  }

  async function loginAs(orgId: string, role: 'QS_ENGINEER' | 'FINANCE_AR' | 'PROJECT_MANAGER') {
    const email = `${role.toLowerCase()}-${suffix()}@situpay.test`;
    const user = await prisma.user.create({
      data: { email, name: role, passwordHash: await passwords.hash('MemberDemo123!') },
    });
    await prisma.membership.create({
      data: { userId: user.id, organizationId: orgId, roles: { create: [{ role }] } },
    });
    const login = await request(app.getHttpServer())
      .post('/api/v1/auth/login')
      .set(WEB_HEADERS)
      .send({ email, password: 'MemberDemo123!' });
    expect(login.status).toBe(200);
    return extractSessionCookie(login.headers['set-cookie']);
  }

  async function createDraftContract(cookie: string, overrides: Record<string, unknown> = {}) {
    const owner = await prisma.organization.create({
      data: { type: 'OWNER', name: `PT Owner ${suffix().slice(-4)}` },
    });
    const project = await request(app.getHttpServer())
      .post('/api/v1/projects')
      .set(WEB_HEADERS)
      .set('Cookie', cookie)
      .send({ code: `PRJ-${suffix().slice(-6)}`, name: 'Proyek Kebijakan', ownerOrgId: owner.id });
    expect(project.status).toBe(201);
    return request(app.getHttpServer())
      .post(`/api/v1/projects/${project.body.id as string}/contracts`)
      .set(WEB_HEADERS)
      .set('Cookie', cookie)
      .send({
        number: `KTR-${suffix().slice(-8)}`,
        title: 'Kontrak Kebijakan',
        startDate: '2026-01-01',
        plannedCompletionDate: '2026-12-31',
        baselineContractSum: 1_000_000_000,
        ...overrides,
      });
  }

  it('lists builtin presets and exposes government limits to contractor roles only', async () => {
    const admin = await registerAdmin('Preset');

    const unauth = await request(app.getHttpServer()).get('/api/v1/policy-presets');
    expect(unauth.status).toBe(401);

    for (const role of ['QS_ENGINEER', 'FINANCE_AR', 'PROJECT_MANAGER'] as const) {
      const cookie = await loginAs(admin.orgId, role);
      const response = await request(app.getHttpServer())
        .get('/api/v1/policy-presets')
        .set('Cookie', cookie);
      expect(response.status).toBe(200);
      expect(response.body.map((item: { code: string }) => item.code)).toEqual([
        'GOVERNMENT_PERPRE46_2025',
        'PRIVATE_DEFAULT',
      ]);
    }

    const list = await request(app.getHttpServer())
      .get('/api/v1/policy-presets')
      .set('Cookie', admin.cookie);
    expect(list.status).toBe(200);
    const [government, privatePreset] = list.body as {
      code: string;
      isBuiltin: boolean;
      basePresetCode: string;
      policy: Record<string, unknown>;
      governmentLimits: { advanceBands: unknown[]; variationCapMaxPercentBp: number } | null;
    }[];
    expect(government).toMatchObject({
      code: 'GOVERNMENT_PERPRE46_2025',
      isBuiltin: true,
      basePresetCode: 'GOVERNMENT_PERPRE46_2025',
      organizationId: null,
    });
    expect(government?.governmentLimits?.variationCapMaxPercentBp).toBe(1000);
    expect(government?.governmentLimits?.advanceBands).toHaveLength(6);
    expect(government?.policy).toMatchObject({
      presetCode: 'GOVERNMENT_PERPRE46_2025',
      providerCategory: null,
      retention: { percentBp: 500, phoReleaseBp: 0, fhoReleaseBp: 10000 },
      variationCap: { capPercentBp: 1000, enforcement: 'BLOCK' },
      tax: { ppnCollector: 'OWNER_GOVERNMENT', ppnBasis: 'CERTIFIED_WORK_VALUE' },
      paymentTermsDays: 14,
    });
    expect(privatePreset).toMatchObject({
      code: 'PRIVATE_DEFAULT',
      isBuiltin: true,
      governmentLimits: null,
      policy: {
        presetCode: 'PRIVATE_DEFAULT',
        advance: { percentBp: 2000, recoveryMethod: 'PROPORTIONAL' },
        retention: { percentBp: 500, phoReleaseBp: 5000, fhoReleaseBp: 5000 },
        variationCap: { capPercentBp: 1000, enforcement: 'WARN' },
      },
    });
  });

  it('creates, updates, scopes, and deletes custom presets (admin only)', async () => {
    const admin = await registerAdmin('CRUD');
    const other = await registerAdmin('CRUDLain');
    const qsCookie = await loginAs(admin.orgId, 'QS_ENGINEER');
    const code = `GOV_CUSTOM_${upperSuffix()}`;

    const forbidden = await request(app.getHttpServer())
      .post('/api/v1/policy-presets')
      .set(WEB_HEADERS)
      .set('Cookie', qsCookie)
      .send({ code, name: 'Tidak boleh', basePresetCode: 'PRIVATE_DEFAULT' });
    expect(forbidden.status).toBe(403);

    const invalid = await request(app.getHttpServer())
      .post('/api/v1/policy-presets')
      .set(WEB_HEADERS)
      .set('Cookie', admin.cookie)
      .send({
        code,
        name: 'Melanggar batas',
        basePresetCode: 'GOVERNMENT_PERPRE46_2025',
        policy: { variationCap: { capPercentBp: 1500, enforcement: 'WARN' } },
      });
    expect(invalid.status).toBe(409);
    expect(invalid.body.error.code).toBe('POLICY_PRESET_VIOLATION');

    const builtinCode = await request(app.getHttpServer())
      .post('/api/v1/policy-presets')
      .set(WEB_HEADERS)
      .set('Cookie', admin.cookie)
      .send({ code: 'PRIVATE_DEFAULT', name: 'Dup', basePresetCode: 'PRIVATE_DEFAULT' });
    expect(builtinCode.status).toBe(409);
    expect(builtinCode.body.error.code).toBe('POLICY_PRESET_CODE_CONFLICT');

    const created = await request(app.getHttpServer())
      .post('/api/v1/policy-presets')
      .set(WEB_HEADERS)
      .set('Cookie', admin.cookie)
      .send({
        code,
        name: 'Pemerintah — DP 15%',
        basePresetCode: 'GOVERNMENT_PERPRE46_2025',
        policy: {
          advance: { percentBp: 1500 },
          paymentTermsDays: 21,
          retention: { phoReleaseBp: 0, fhoReleaseBp: 10000 },
        },
      });
    expect(created.status).toBe(201);
    expect(created.body).toMatchObject({
      code,
      name: 'Pemerintah — DP 15%',
      isBuiltin: false,
      organizationId: admin.orgId,
      basePresetCode: 'GOVERNMENT_PERPRE46_2025',
      policy: {
        presetCode: 'GOVERNMENT_PERPRE46_2025',
        providerCategory: null,
        advance: { percentBp: 1500, recoveryMethod: 'PROPORTIONAL' },
        paymentTermsDays: 21,
        retention: { phoReleaseBp: 0, fhoReleaseBp: 10000 },
      },
    });
    expect(created.body.governmentLimits.advanceBands).toHaveLength(6);

    const duplicate = await request(app.getHttpServer())
      .post('/api/v1/policy-presets')
      .set(WEB_HEADERS)
      .set('Cookie', admin.cookie)
      .send({ code, name: 'Duplikat', basePresetCode: 'PRIVATE_DEFAULT' });
    expect(duplicate.status).toBe(409);
    expect(duplicate.body.error.code).toBe('POLICY_PRESET_CODE_CONFLICT');

    const otherList = await request(app.getHttpServer())
      .get('/api/v1/policy-presets')
      .set('Cookie', other.cookie);
    expect(otherList.body.some((item: { code: string }) => item.code === code)).toBe(false);

    const otherUpdate = await request(app.getHttpServer())
      .patch(`/api/v1/policy-presets/${created.body.id as string}`)
      .set(WEB_HEADERS)
      .set('Cookie', other.cookie)
      .send({ name: 'Bajak' });
    expect(otherUpdate.status).toBe(404);

    const updated = await request(app.getHttpServer())
      .patch(`/api/v1/policy-presets/${created.body.id as string}`)
      .set(WEB_HEADERS)
      .set('Cookie', admin.cookie)
      .send({ name: 'Pemerintah — DP 18%', policy: { advance: { percentBp: 1800 } } });
    expect(updated.status).toBe(200);
    expect(updated.body.name).toBe('Pemerintah — DP 18%');
    expect(updated.body.policy.advance.percentBp).toBe(1800);
    expect(updated.body.policy.paymentTermsDays).toBe(21);

    const badUpdate = await request(app.getHttpServer())
      .patch(`/api/v1/policy-presets/${created.body.id as string}`)
      .set(WEB_HEADERS)
      .set('Cookie', admin.cookie)
      .send({ policy: { variationCap: { enforcement: 'WARN' } } });
    expect(badUpdate.status).toBe(409);
    expect(badUpdate.body.error.code).toBe('POLICY_PRESET_VIOLATION');

    const builtins = await request(app.getHttpServer())
      .get('/api/v1/policy-presets')
      .set('Cookie', admin.cookie);
    const builtinId = (builtins.body as { id: string; code: string }[]).find(
      (item) => item.code === 'PRIVATE_DEFAULT',
    )?.id;
    expect(builtinId).toBeTruthy();

    const builtinUpdate = await request(app.getHttpServer())
      .patch(`/api/v1/policy-presets/${builtinId ?? ''}`)
      .set(WEB_HEADERS)
      .set('Cookie', admin.cookie)
      .send({ name: 'Ubah bawaan' });
    expect(builtinUpdate.status).toBe(409);
    expect(builtinUpdate.body.error.code).toBe('POLICY_PRESET_IMMUTABLE');

    const builtinDelete = await request(app.getHttpServer())
      .delete(`/api/v1/policy-presets/${builtinId ?? ''}`)
      .set(WEB_HEADERS)
      .set('Cookie', admin.cookie);
    expect(builtinDelete.status).toBe(409);
    expect(builtinDelete.body.error.code).toBe('POLICY_PRESET_IMMUTABLE');

    const removed = await request(app.getHttpServer())
      .delete(`/api/v1/policy-presets/${created.body.id as string}`)
      .set(WEB_HEADERS)
      .set('Cookie', admin.cookie);
    expect(removed.status).toBe(204);

    const auditActions = await prisma.auditEvent.findMany({
      where: { entityType: 'PolicyPreset' },
      orderBy: { occurredAt: 'asc' },
    });
    expect(auditActions.map((event) => event.action)).toEqual([
      'policy_preset.created',
      'policy_preset.updated',
      'policy_preset.deleted',
    ]);
  });

  it('validates government DP bands on contract create/update and policy-validation endpoint', async () => {
    const admin = await registerAdmin('BatasDP');
    const qsCookie = await loginAs(admin.orgId, 'QS_ENGINEER');

    const valid = await createDraftContract(admin.cookie, {
      baselineContractSum: 300_000_000,
      policy: {
        presetCode: 'GOVERNMENT_PERPRE46_2025',
        providerCategory: 'UMK',
        advance: { percentBp: 3000 },
      },
    });
    expect(valid.status).toBe(201);
    expect(valid.body.versions[0].policy).toMatchObject({
      presetCode: 'GOVERNMENT_PERPRE46_2025',
      providerCategory: 'UMK',
      advance: { percentBp: 3000 },
      retention: { phoReleaseBp: 0, fhoReleaseBp: 10000 },
      variationCap: { capPercentBp: 1000, enforcement: 'BLOCK' },
    });

    const tooLow = await createDraftContract(admin.cookie, {
      baselineContractSum: 300_000_000,
      policy: {
        presetCode: 'GOVERNMENT_PERPRE46_2025',
        providerCategory: 'UMK',
        advance: { percentBp: 2999 },
      },
    });
    expect(tooLow.status).toBe(409);
    expect(tooLow.body.error.code).toBe('POLICY_PRESET_VIOLATION');
    expect(tooLow.body.error.details).toEqual([
      expect.objectContaining({
        field: 'policy.advance.percentBp',
        reason: 'advance_below_minimum_for_band',
        minPercentBp: 3000,
      }),
    ]);

    const missingCategory = await createDraftContract(admin.cookie, {
      baselineContractSum: 300_000_000,
      policy: { presetCode: 'GOVERNMENT_PERPRE46_2025' },
    });
    expect(missingCategory.status).toBe(409);
    expect(missingCategory.body.error.code).toBe('POLICY_PRESET_VIOLATION');
    expect(missingCategory.body.error.details).toEqual([
      expect.objectContaining({
        field: 'policy.providerCategory',
        reason: 'provider_category_required',
      }),
    ]);

    const lead = await createDraftContract(admin.cookie, {
      baselineContractSum: 10_000_000_000,
      policy: {
        presetCode: 'GOVERNMENT_PERPRE46_2025',
        providerCategory: 'UMK',
        advance: { percentBp: 3001 },
      },
    });
    expect(lead.status).toBe(409);
    expect(lead.body.error.details).toEqual([
      expect.objectContaining({ reason: 'advance_above_maximum_for_band' }),
    ]);

    const contractId = valid.body.id as string;
    const stored = await request(app.getHttpServer())
      .get(`/api/v1/contracts/${contractId}/draft/policy-validation`)
      .set('Cookie', qsCookie);
    expect(stored.status).toBe(200);
    expect(stored.body).toMatchObject({
      valid: true,
      code: null,
      policy: { providerCategory: 'UMK', advance: { percentBp: 3000 } },
    });

    const proposed = await request(app.getHttpServer())
      .post(`/api/v1/contracts/${contractId}/draft/policy-validation`)
      .set(WEB_HEADERS)
      .set('Cookie', qsCookie)
      .send({
        baselineContractSum: 100_000_000,
        policy: {
          presetCode: 'GOVERNMENT_PERPRE46_2025',
          providerCategory: 'UMK',
          advance: { percentBp: 3000 },
        },
      });
    expect(proposed.status).toBe(200);
    expect(proposed.body).toMatchObject({
      valid: false,
      policy: null,
      code: 'POLICY_PRESET_VIOLATION',
      details: [
        expect.objectContaining({
          field: 'policy.advance.percentBp',
          reason: 'advance_below_minimum_for_band',
          minPercentBp: 5000,
        }),
      ],
    });

    const lower = await request(app.getHttpServer())
      .patch(`/api/v1/contracts/${contractId}`)
      .set(WEB_HEADERS)
      .set('Cookie', admin.cookie)
      .send({ baselineContractSum: 100_000_000 });
    expect(lower.status).toBe(409);
    expect(lower.body.error.code).toBe('POLICY_PRESET_VIOLATION');

    // UMK > Rp200 juta–Rp2,5 miliar only sets a minimum, so 50% is valid at Rp300 juta.
    const highAdvance = await createDraftContract(admin.cookie, {
      baselineContractSum: 300_000_000,
      policy: {
        presetCode: 'GOVERNMENT_PERPRE46_2025',
        providerCategory: 'UMK',
        advance: { percentBp: 5000 },
      },
    });
    expect(highAdvance.status).toBe(201);
    const highAdvanceId = highAdvance.body.id as string;

    const raiseBand = await request(app.getHttpServer())
      .patch(`/api/v1/contracts/${highAdvanceId}`)
      .set(WEB_HEADERS)
      .set('Cookie', admin.cookie)
      .send({ baselineContractSum: 3_000_000_000 });
    expect(raiseBand.status).toBe(409);
    expect(raiseBand.body.error.details).toEqual([
      expect.objectContaining({ reason: 'advance_above_maximum_for_band', maxPercentBp: 3000 }),
    ]);

    const fixed = await request(app.getHttpServer())
      .patch(`/api/v1/contracts/${highAdvanceId}`)
      .set(WEB_HEADERS)
      .set('Cookie', admin.cookie)
      .send({ baselineContractSum: 3_000_000_000, policy: { advance: { percentBp: 2500 } } });
    expect(fixed.status).toBe(200);
    expect(fixed.body.baselineContractSum).toBe(3_000_000_000);
    expect(fixed.body.versions[0].policy.advance.percentBp).toBe(2500);
    expect(fixed.body.versions[0].policy.providerCategory).toBe('UMK');

    const crossTenant = await request(app.getHttpServer())
      .get(`/api/v1/contracts/${contractId}/draft/policy-validation`)
      .set('Cookie', (await registerAdmin('LainBatas')).cookie);
    expect(crossTenant.status).toBe(404);
  });

  it('keeps contract policy snapshot unchanged when the source custom preset is edited', async () => {
    const admin = await registerAdmin('Snapshot');
    const code = `PRIVATE_CUSTOM_${upperSuffix()}`;
    const preset = await request(app.getHttpServer())
      .post('/api/v1/policy-presets')
      .set(WEB_HEADERS)
      .set('Cookie', admin.cookie)
      .send({
        code,
        name: 'Swasta — termin 45',
        basePresetCode: 'PRIVATE_DEFAULT',
        policy: { advance: { percentBp: 1000 }, paymentTermsDays: 45 },
      });
    expect(preset.status).toBe(201);
    expect(preset.body.policy).toMatchObject({
      presetCode: 'PRIVATE_DEFAULT',
      advance: { percentBp: 1000 },
      paymentTermsDays: 45,
    });

    const contract = await createDraftContract(admin.cookie, {
      policy: preset.body.policy as Record<string, unknown>,
    });
    expect(contract.status).toBe(201);
    expect(contract.body.versions[0].policy).toMatchObject({
      advance: { percentBp: 1000 },
      paymentTermsDays: 45,
      retention: { percentBp: 500, phoReleaseBp: 5000, fhoReleaseBp: 5000 },
    });

    const edited = await request(app.getHttpServer())
      .patch(`/api/v1/policy-presets/${preset.body.id as string}`)
      .set(WEB_HEADERS)
      .set('Cookie', admin.cookie)
      .send({ policy: { advance: { percentBp: 2500 }, paymentTermsDays: 60 } });
    expect(edited.status).toBe(200);
    expect(edited.body.policy).toMatchObject({
      advance: { percentBp: 2500 },
      paymentTermsDays: 60,
    });

    const fetched = await request(app.getHttpServer())
      .get(`/api/v1/contracts/${contract.body.id as string}`)
      .set('Cookie', admin.cookie);
    expect(fetched.status).toBe(200);
    expect(fetched.body.versions[0].policy).toMatchObject({
      advance: { percentBp: 1000 },
      paymentTermsDays: 45,
    });
  });
});
