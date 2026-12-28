import { randomUUID } from 'node:crypto';
import type { NestExpressApplication } from '@nestjs/platform-express';
import request from 'supertest';
import { NumberSequenceService } from '../../src/modules/contracts/number-sequence.service';
import { RateLimitService } from '../../src/platform/http/rate-limit.service';
import { PrismaService } from '../../src/platform/prisma/prisma.service';
import { PasswordService } from '../../src/platform/security/password.service';
import { createTestApp, extractSessionCookie, resetDatabase, WEB_HEADERS } from '../test-app';

describe('Projects, contracts & number sequences (e2e)', () => {
  let app: NestExpressApplication;
  let prisma: PrismaService;
  let rateLimit: RateLimitService;
  let passwords: PasswordService;
  let sequences: NumberSequenceService;

  beforeAll(async () => {
    const created = await createTestApp();
    app = created.app;
    prisma = created.prisma;
    rateLimit = app.get(RateLimitService);
    passwords = app.get(PasswordService);
    sequences = app.get(NumberSequenceService);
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
    return { email, cookie, orgId: me.body.activeOrganization.id as string };
  }

  async function createOwnerOrg(name = 'PT Owner Proyek') {
    return prisma.organization.create({ data: { type: 'OWNER', name } });
  }

  async function createProject(
    cookie: string,
    orgId: string,
    overrides: Record<string, unknown> = {},
  ) {
    const owner = await createOwnerOrg();
    const response = await request(app.getHttpServer())
      .post('/api/v1/projects')
      .set(WEB_HEADERS)
      .set('Cookie', cookie)
      .send({
        code: `PRJ-${suffix().slice(-6)}`,
        name: 'Proyek Tol Cisumdawu',
        location: 'Sumedang',
        ownerOrgId: owner.id,
        ...overrides,
      });
    expect(response.status).toBe(201);
    return {
      project: response.body as {
        id: string;
        code: string;
        ownerOrg: { id: string; name: string };
      },
      owner,
      orgId,
    };
  }

  function contractPayload(overrides: Record<string, unknown> = {}) {
    return {
      number: `KTR-${suffix().slice(-6)}`,
      title: 'Pekerjaan Jalan Tol Seksi 1',
      startDate: '2026-01-01',
      plannedCompletionDate: '2026-12-31',
      defectLiabilityMonths: 6,
      baselineContractSum: 1_000_000_000,
      policy: { advance: { percentBp: 2000, recoveryMethod: 'PROPORTIONAL' } },
      ...overrides,
    };
  }

  async function createContract(
    cookie: string,
    projectId: string,
    overrides: Record<string, unknown> = {},
  ) {
    const response = await request(app.getHttpServer())
      .post(`/api/v1/projects/${projectId}/contracts`)
      .set(WEB_HEADERS)
      .set('Cookie', cookie)
      .send(contractPayload(overrides));
    return response;
  }

  it('creates, lists, updates projects and enforces tenant scope & role', async () => {
    const admin = await registerAdmin('Proyek');
    const otherAdmin = await registerAdmin('LainProyek');
    const { project } = await createProject(admin.cookie, admin.orgId);

    const duplicate = await request(app.getHttpServer())
      .post('/api/v1/projects')
      .set(WEB_HEADERS)
      .set('Cookie', admin.cookie)
      .send({ code: project.code, name: 'Duplikat' });
    expect(duplicate.status).toBe(409);
    expect(duplicate.body.error.code).toBe('PROJECT_CODE_CONFLICT');

    const invalidOwner = await request(app.getHttpServer())
      .post('/api/v1/projects')
      .set(WEB_HEADERS)
      .set('Cookie', admin.cookie)
      .send({ code: `BAD-${suffix().slice(-6)}`, name: 'Owner salah', ownerOrgId: admin.orgId });
    expect(invalidOwner.status).toBe(409);
    expect(invalidOwner.body.error.code).toBe('INVALID_OWNER_ORG');

    const list = await request(app.getHttpServer())
      .get('/api/v1/projects')
      .set('Cookie', admin.cookie);
    expect(list.status).toBe(200);
    expect(list.body).toHaveLength(1);
    expect(list.body[0].ownerOrg.name).toBe('PT Owner Proyek');

    const detail = await request(app.getHttpServer())
      .get(`/api/v1/projects/${project.id}`)
      .set('Cookie', admin.cookie);
    expect(detail.status).toBe(200);
    expect(detail.body.code).toBe(project.code);

    const updated = await request(app.getHttpServer())
      .patch(`/api/v1/projects/${project.id}`)
      .set(WEB_HEADERS)
      .set('Cookie', admin.cookie)
      .send({ name: 'Proyek Tol Baru', location: 'Bandung' });
    expect(updated.status).toBe(200);
    expect(updated.body.name).toBe('Proyek Tol Baru');

    const crossTenant = await request(app.getHttpServer())
      .get(`/api/v1/projects/${project.id}`)
      .set('Cookie', otherAdmin.cookie);
    expect(crossTenant.status).toBe(404);

    const qsEmail = `qs-${suffix()}@situpay.test`;
    const qs = await prisma.user.create({
      data: { email: qsEmail, name: 'QS', passwordHash: await passwords.hash('QsDemo12345!') },
    });
    await prisma.membership.create({
      data: {
        userId: qs.id,
        organizationId: admin.orgId,
        roles: { create: [{ role: 'QS_ENGINEER' }] },
      },
    });
    const qsLogin = await request(app.getHttpServer())
      .post('/api/v1/auth/login')
      .set(WEB_HEADERS)
      .send({ email: qsEmail, password: 'QsDemo12345!' });
    const qsCookie = extractSessionCookie(qsLogin.headers['set-cookie']);
    const forbidden = await request(app.getHttpServer())
      .post('/api/v1/projects')
      .set(WEB_HEADERS)
      .set('Cookie', qsCookie)
      .send({ code: `QS-${suffix().slice(-6)}`, name: 'Tidak boleh' });
    expect(forbidden.status).toBe(403);
  });

  it('creates and updates a draft contract with baseline version 0 and validates policy', async () => {
    const admin = await registerAdmin('Kontrak');
    const { project } = await createProject(admin.cookie, admin.orgId);

    const created = await createContract(admin.cookie, project.id);
    expect(created.status).toBe(201);
    expect(created.body.status).toBe('DRAFT');
    expect(created.body.baselineContractSum).toBe(1_000_000_000);
    expect(created.body.currentVersionNo).toBe(0);
    expect(created.body.versions).toHaveLength(1);
    expect(created.body.versions[0]).toMatchObject({
      versionNo: 0,
      contractSum: 1_000_000_000,
      approvedAt: null,
      effectiveDate: '2026-01-01',
    });
    expect(created.body.versions[0].policy.advance.percentBp).toBe(2000);

    const second = await createContract(admin.cookie, project.id);
    expect(second.status).toBe(409);
    expect(second.body.error.code).toBe('PROJECT_ALREADY_HAS_CONTRACT');

    const { project: otherProject } = await createProject(admin.cookie, admin.orgId);
    const duplicateNumber = await createContract(admin.cookie, otherProject.id, {
      number: created.body.number,
    });
    expect(duplicateNumber.status).toBe(409);
    expect(duplicateNumber.body.error.code).toBe('CONTRACT_NUMBER_CONFLICT');

    const { project: thirdProject } = await createProject(admin.cookie, admin.orgId);
    const invalidPolicy = await createContract(admin.cookie, thirdProject.id, {
      policy: { advance: { percentBp: 20000 } },
    });
    expect(invalidPolicy.status).toBe(409);
    expect(invalidPolicy.body.error.code).toBe('POLICY_INVALID');

    const updated = await request(app.getHttpServer())
      .patch(`/api/v1/contracts/${created.body.id}`)
      .set(WEB_HEADERS)
      .set('Cookie', admin.cookie)
      .send({ title: 'Judul Baru', baselineContractSum: 1_100_000_000 });
    expect(updated.status).toBe(200);
    expect(updated.body.title).toBe('Judul Baru');
    expect(updated.body.versions[0].contractSum).toBe(1_100_000_000);

    const invalidDates = await request(app.getHttpServer())
      .patch(`/api/v1/contracts/${created.body.id}`)
      .set(WEB_HEADERS)
      .set('Cookie', admin.cookie)
      .send({ startDate: '2026-12-31', plannedCompletionDate: '2026-01-01' });
    expect(invalidDates.status).toBe(400);

    const versions = await request(app.getHttpServer())
      .get(`/api/v1/contracts/${created.body.id}/versions`)
      .set('Cookie', admin.cookie);
    expect(versions.status).toBe(200);
    expect(versions.body).toHaveLength(1);
    const versionZero = await request(app.getHttpServer())
      .get(`/api/v1/contracts/${created.body.id}/versions/0`)
      .set('Cookie', admin.cookie);
    expect(versionZero.status).toBe(200);
    expect(versionZero.body.versionNo).toBe(0);
  });

  it('activates a contract atomically after validating owner org, SOV sum, policy, and creates advance ledger', async () => {
    const admin = await registerAdmin('Aktivasi');
    const owner = await createOwnerOrg();
    const projectResponse = await request(app.getHttpServer())
      .post('/api/v1/projects')
      .set(WEB_HEADERS)
      .set('Cookie', admin.cookie)
      .send({ code: `ACT-${suffix().slice(-6)}`, name: 'Proyek Aktivasi' });
    expect(projectResponse.status).toBe(201);
    const projectId = projectResponse.body.id as string;
    const contract = await createContract(admin.cookie, projectId);
    expect(contract.status).toBe(201);
    const contractId = contract.body.id as string;

    const activate = (key: string, expected = 1_000_000_000) =>
      request(app.getHttpServer())
        .post(`/api/v1/contracts/${contractId}/activate`)
        .set(WEB_HEADERS)
        .set('Cookie', admin.cookie)
        .set('Idempotency-Key', key)
        .send({ expectedContractSum: expected });

    const noOwner = await activate('idem-activate-noowner-0001');
    expect(noOwner.status).toBe(409);
    expect(noOwner.body.error.code).toBe('OWNER_ORG_REQUIRED');

    const ownerSet = await request(app.getHttpServer())
      .patch(`/api/v1/projects/${projectId}`)
      .set(WEB_HEADERS)
      .set('Cookie', admin.cookie)
      .send({ ownerOrgId: owner.id });
    expect(ownerSet.status).toBe(200);

    const noSov = await activate('idem-activate-nosov-00001');
    expect(noSov.status).toBe(409);
    expect(noSov.body.error.code).toBe('SOV_REQUIRED');

    const addSov = (code: string, amount: bigint) =>
      prisma.sovItem.create({
        data: {
          contractId,
          code,
          description: `Item ${code}`,
          measurementMode: 'WEIGHT',
          amount,
          addedInVersionNo: 0,
          sortOrder: 0,
        },
      });
    await addSov('1.1', 400_000_000n);
    await addSov('1.2', 500_000_000n);

    const wrongSov = await activate('idem-activate-sov-000001');
    expect(wrongSov.status).toBe(409);
    expect(wrongSov.body.error.code).toBe('SOV_TOTAL_MISMATCH');

    await addSov('1.3', 100_000_000n);
    const wrongSum = await activate('idem-activate-sum-000001', 999_000_000);
    expect(wrongSum.status).toBe(409);
    expect(wrongSum.body.error.code).toBe('CONTRACT_SUM_MISMATCH');

    const successKey = `idem-activate-ok-${randomUUID()}`;
    const activated = await activate(successKey);
    expect(activated.status).toBe(201);
    expect(activated.body.status).toBe('ACTIVE');
    expect(activated.body.activatedAt).toBeTruthy();
    expect(activated.body.versions[0].approvedAt).toBeTruthy();

    const ledger = await prisma.advanceLedgerEntry.findMany({ where: { contractId } });
    expect(ledger).toHaveLength(1);
    expect(ledger[0]?.entryType).toBe('ESTABLISHED');
    expect(ledger[0]?.amount).toBe(200_000_000n);

    const audit = await prisma.auditEvent.count({
      where: { entityType: 'Contract', entityId: contractId, action: 'contract.activated' },
    });
    expect(audit).toBe(1);

    const replay = await activate(successKey);
    expect(replay.status).toBe(201);
    expect(replay.body.status).toBe('ACTIVE');
    expect(await prisma.advanceLedgerEntry.count({ where: { contractId } })).toBe(1);

    const patchActive = await request(app.getHttpServer())
      .patch(`/api/v1/contracts/${contractId}`)
      .set(WEB_HEADERS)
      .set('Cookie', admin.cookie)
      .send({ title: 'Tidak boleh' });
    expect(patchActive.status).toBe(409);
    expect(patchActive.body.error.code).toBe('CONTRACT_NOT_DRAFT');

    const reactivate = await activate(`idem-activate-again-${randomUUID()}`);
    expect(reactivate.status).toBe(409);
    expect(reactivate.body.error.code).toBe('CONTRACT_NOT_DRAFT');
  });

  it('allocates unique document numbers under parallel requests', async () => {
    const contractId = randomUUID();
    const values = await Promise.all(
      Array.from({ length: 20 }, () => sequences.next(contractId, 'PA')),
    );
    expect([...values].sort((a, b) => a - b)).toEqual(Array.from({ length: 20 }, (_, i) => i + 1));
    expect(await sequences.next(contractId, 'PA')).toBe(21);
    expect(await sequences.next(contractId, 'PC')).toBe(1);
  });
});
