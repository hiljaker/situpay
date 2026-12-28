import { randomUUID } from 'node:crypto';
import type { NestExpressApplication } from '@nestjs/platform-express';
import request from 'supertest';
import { RateLimitService } from '../../src/platform/http/rate-limit.service';
import { PrismaService } from '../../src/platform/prisma/prisma.service';
import { PasswordService } from '../../src/platform/security/password.service';
import { createTestApp, extractSessionCookie, resetDatabase, WEB_HEADERS } from '../test-app';

type MemberRole = 'QS_ENGINEER' | 'PROJECT_MANAGER' | 'FINANCE_AR';
type OwnerRole = 'OWNER_REVIEWER' | 'OWNER_VIEWER';

describe('Contract & version viewer with owner read access (e2e)', () => {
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

  async function setup() {
    const admin = await registerAdmin('Viewer');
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
        name: 'Proyek Viewer',
        ownerOrgId: ownerOrg.id,
      });
    expect(project.status).toBe(201);
    const projectId = project.body.id as string;
    const contractNumber = `KTR-VW-${suffix().slice(-6)}`;
    const contract = await request(app.getHttpServer())
      .post(`/api/v1/projects/${projectId}/contracts`)
      .set(WEB_HEADERS)
      .set('Cookie', admin.cookie)
      .send({
        number: contractNumber,
        title: 'Kontrak Viewer',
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

    const ownerReviewer = await createOwnerUser(ownerOrg.id, 'OWNER_REVIEWER', projectId);
    const ownerViewer = await createOwnerUser(ownerOrg.id, 'OWNER_VIEWER', projectId);
    const ownerNoAccess = await createOwnerUser(ownerOrg.id, 'OWNER_REVIEWER');
    const otherOwnerOrg = await prisma.organization.create({
      data: { type: 'OWNER', name: `PT Owner Lain ${suffix().slice(-4)}` },
    });
    const ownerOtherOrg = await createOwnerUser(otherOwnerOrg.id, 'OWNER_REVIEWER', projectId);
    return {
      admin,
      qs,
      pm,
      fin,
      ownerOrgId: ownerOrg.id,
      ownerReviewer,
      ownerViewer,
      ownerNoAccess,
      ownerOtherOrg,
      projectId,
      contractId,
      contractNumber,
    };
  }

  async function createAddendum(
    cookie: string,
    contractId: string,
    lines: Record<string, unknown>[],
  ) {
    const response = await request(app.getHttpServer())
      .post(`/api/v1/contracts/${contractId}/change-orders`)
      .set(WEB_HEADERS)
      .set('Cookie', cookie)
      .send({
        title: 'Addendum viewer',
        reason: 'Kebutuhan lapangan',
        effectiveDate: '2026-08-01',
        lines,
      });
    expect(response.status).toBe(201);
    return response.body as { id: string; number: string };
  }

  async function internalApprove(ctx: Awaited<ReturnType<typeof setup>>, changeOrderId: string) {
    const submit = await request(app.getHttpServer())
      .post(`/api/v1/change-orders/${changeOrderId}/submit`)
      .set(WEB_HEADERS)
      .set('Cookie', ctx.qs.cookie)
      .set('Idempotency-Key', `idem-submit-${randomUUID()}`);
    expect(submit.status).toBe(201);
    const requestId = submit.body.id as string;
    const step1 = await request(app.getHttpServer())
      .post(`/api/v1/approvals/${requestId}/steps/1/decision`)
      .set(WEB_HEADERS)
      .set('Cookie', ctx.pm.cookie)
      .set('Idempotency-Key', `idem-appr1-${randomUUID()}`)
      .send({ decision: 'APPROVE' });
    expect(step1.status).toBe(200);
    const step2 = await request(app.getHttpServer())
      .post(`/api/v1/approvals/${requestId}/steps/2/decision`)
      .set(WEB_HEADERS)
      .set('Cookie', ctx.fin.cookie)
      .set('Idempotency-Key', `idem-appr2-${randomUUID()}`)
      .send({ decision: 'APPROVE' });
    expect(step2.status).toBe(200);
  }

  function ownerDecision(cookie: string, changeOrderId: string, body: Record<string, unknown>) {
    return request(app.getHttpServer())
      .post(`/api/v1/change-orders/${changeOrderId}/owner-decision`)
      .set(WEB_HEADERS)
      .set('Cookie', cookie)
      .set('Idempotency-Key', `idem-owner-${randomUUID()}`)
      .send(body);
  }

  it('serves version history with policy snapshot and SOV per version', async () => {
    const ctx = await setup();
    const addendum = await createAddendum(ctx.qs.cookie, ctx.contractId, [
      {
        sovCode: '2.1',
        description: 'Beton tambahan',
        measurementMode: 'QUANTITY',
        unit: 'm3',
        quantity: '10',
        unitRate: '1000000',
        sortOrder: 0,
      },
      {
        sovCode: '2.2',
        description: 'Mobilisasi tambahan',
        measurementMode: 'WEIGHT',
        unit: 'ls',
        amount: 120_000_000,
        sortOrder: 1,
      },
    ]);
    await internalApprove(ctx, addendum.id);
    const approved = await ownerDecision(ctx.ownerReviewer.cookie, addendum.id, {
      decision: 'APPROVE',
    });
    expect(approved.status).toBe(200);

    const contract = await request(app.getHttpServer())
      .get(`/api/v1/contracts/${ctx.contractId}`)
      .set('Cookie', ctx.admin.cookie);
    expect(contract.body.currentVersionNo).toBe(1);
    expect(contract.body.versions).toHaveLength(2);

    const versions = await request(app.getHttpServer())
      .get(`/api/v1/contracts/${ctx.contractId}/versions`)
      .set('Cookie', ctx.admin.cookie);
    expect(versions.status).toBe(200);
    expect(versions.body).toHaveLength(2);
    const [version0, version1] = versions.body as {
      versionNo: number;
      contractSum: number;
      effectiveDate: string;
      sourceChangeOrderId: string | null;
      policy: unknown;
    }[];
    expect(version0).toMatchObject({
      versionNo: 0,
      contractSum: 1_000_000_000,
      sourceChangeOrderId: null,
    });
    expect(version1).toMatchObject({
      versionNo: 1,
      contractSum: 1_130_000_000,
      effectiveDate: '2026-08-01',
      sourceChangeOrderId: addendum.id,
    });
    expect(version1?.policy).toEqual(version0?.policy);

    const detailV0 = await request(app.getHttpServer())
      .get(`/api/v1/contracts/${ctx.contractId}/versions/0`)
      .set('Cookie', ctx.admin.cookie);
    expect(detailV0.status).toBe(200);
    expect(detailV0.body.policy.presetCode).toBe('PRIVATE_DEFAULT');
    expect(detailV0.body.policy.advance.percentBp).toBe(2000);

    const sov0 = await request(app.getHttpServer())
      .get(`/api/v1/contracts/${ctx.contractId}/versions/0/sov`)
      .set('Cookie', ctx.admin.cookie);
    expect(sov0.status).toBe(200);
    expect(sov0.body).toMatchObject({
      contractId: ctx.contractId,
      versionNo: 0,
      contractSum: 1_000_000_000,
      totalAmount: 1_000_000_000,
      itemCount: 1,
    });
    expect(sov0.body.items).toEqual([
      expect.objectContaining({
        code: '1.1',
        measurementMode: 'QUANTITY',
        amount: 1_000_000_000,
        weightBp: 10_000,
        addedInVersionNo: 0,
        sourceChangeOrderId: null,
      }),
    ]);

    const sov1 = await request(app.getHttpServer())
      .get(`/api/v1/contracts/${ctx.contractId}/versions/1/sov`)
      .set('Cookie', ctx.qs.cookie);
    expect(sov1.status).toBe(200);
    expect(sov1.body).toMatchObject({
      versionNo: 1,
      contractSum: 1_130_000_000,
      totalAmount: 1_130_000_000,
      itemCount: 3,
    });
    const items = sov1.body.items as {
      code: string;
      amount: number;
      weightBp: number;
      addedInVersionNo: number;
      sourceChangeOrderId: string | null;
    }[];
    expect(items.map((item) => item.code)).toEqual(['1.1', '2.1', '2.2']);
    expect(items[0]).toMatchObject({
      amount: 1_000_000_000,
      weightBp: 8850,
      addedInVersionNo: 0,
      sourceChangeOrderId: null,
    });
    expect(items[1]).toMatchObject({
      amount: 10_000_000,
      weightBp: 88,
      addedInVersionNo: 1,
      sourceChangeOrderId: addendum.id,
    });
    expect(items[2]).toMatchObject({
      amount: 120_000_000,
      weightBp: 1062,
      addedInVersionNo: 1,
      sourceChangeOrderId: addendum.id,
    });
    expect(items.reduce((sum, item) => sum + item.weightBp, 0)).toBe(10_000);

    const missingVersion = await request(app.getHttpServer())
      .get(`/api/v1/contracts/${ctx.contractId}/versions/99/sov`)
      .set('Cookie', ctx.admin.cookie);
    expect(missingVersion.status).toBe(404);
    const invalidVersion = await request(app.getHttpServer())
      .get(`/api/v1/contracts/${ctx.contractId}/versions/-1/sov`)
      .set('Cookie', ctx.admin.cookie);
    expect(invalidVersion.status).toBe(400);

    const otherAdmin = await registerAdmin('OtherViewer');
    const otherQs = await loginAs(otherAdmin.orgId, ['QS_ENGINEER']);
    for (const path of [
      `/api/v1/contracts/${ctx.contractId}/versions/1/sov`,
      `/api/v1/contracts/${ctx.contractId}/versions/1`,
      `/api/v1/contracts/${ctx.contractId}`,
    ]) {
      const crossTenant = await request(app.getHttpServer())
        .get(path)
        .set('Cookie', otherQs.cookie);
      expect(crossTenant.status).toBe(404);
    }
  });

  it('gives owners scoped read access to active contracts, versions and non-draft addenda only', async () => {
    const ctx = await setup();

    const projectList = await request(app.getHttpServer())
      .get('/api/v1/projects')
      .set('Cookie', ctx.ownerReviewer.cookie);
    expect(projectList.status).toBe(200);
    expect(projectList.body).toHaveLength(1);
    expect(projectList.body[0]).toMatchObject({
      id: ctx.projectId,
      name: 'Proyek Viewer',
      contracts: [
        expect.objectContaining({
          id: ctx.contractId,
          number: ctx.contractNumber,
          title: 'Kontrak Viewer',
          status: 'ACTIVE',
          currentVersionNo: 0,
          baselineContractSum: 1_000_000_000,
        }),
      ],
    });

    const projectDetail = await request(app.getHttpServer())
      .get(`/api/v1/projects/${ctx.projectId}`)
      .set('Cookie', ctx.ownerViewer.cookie);
    expect(projectDetail.status).toBe(200);
    expect(projectDetail.body.contracts).toHaveLength(1);

    const contractAsOwner = await request(app.getHttpServer())
      .get(`/api/v1/contracts/${ctx.contractId}`)
      .set('Cookie', ctx.ownerViewer.cookie);
    expect(contractAsOwner.status).toBe(200);
    expect(contractAsOwner.body.versions).toHaveLength(1);
    const versionsAsOwner = await request(app.getHttpServer())
      .get(`/api/v1/contracts/${ctx.contractId}/versions`)
      .set('Cookie', ctx.ownerReviewer.cookie);
    expect(versionsAsOwner.status).toBe(200);
    expect(versionsAsOwner.body).toHaveLength(1);
    const versionSovAsOwner = await request(app.getHttpServer())
      .get(`/api/v1/contracts/${ctx.contractId}/versions/0/sov`)
      .set('Cookie', ctx.ownerViewer.cookie);
    expect(versionSovAsOwner.status).toBe(200);
    expect(versionSovAsOwner.body.items).toHaveLength(1);

    // Draft contract on a second project is hidden from the owner entirely.
    const draftProject = await request(app.getHttpServer())
      .post('/api/v1/projects')
      .set(WEB_HEADERS)
      .set('Cookie', ctx.admin.cookie)
      .send({
        code: `PRJ-DRAFT-${suffix().slice(-6)}`,
        name: 'Proyek Draft',
        ownerOrgId: ctx.ownerOrgId,
      });
    expect(draftProject.status).toBe(201);
    await prisma.projectOwnerAccess.create({
      data: { projectId: draftProject.body.id as string, userId: ctx.ownerReviewer.userId },
    });
    const draftContract = await request(app.getHttpServer())
      .post(`/api/v1/projects/${draftProject.body.id as string}/contracts`)
      .set(WEB_HEADERS)
      .set('Cookie', ctx.admin.cookie)
      .send({
        number: `KTR-DRAFT-${suffix().slice(-6)}`,
        title: 'Kontrak Draft',
        startDate: '2026-01-01',
        plannedCompletionDate: '2026-12-31',
        baselineContractSum: 500_000_000,
        policy: {},
      });
    expect(draftContract.status).toBe(201);
    const draftContractId = draftContract.body.id as string;
    const draftItem = await request(app.getHttpServer())
      .post(`/api/v1/contracts/${draftContractId}/draft/sov-items`)
      .set(WEB_HEADERS)
      .set('Cookie', ctx.admin.cookie)
      .send({
        code: '1.1',
        description: 'Item draft',
        measurementMode: 'WEIGHT',
        amount: 500_000_000,
      });
    expect(draftItem.status).toBe(201);

    const projectsWithDraft = await request(app.getHttpServer())
      .get('/api/v1/projects')
      .set('Cookie', ctx.ownerReviewer.cookie);
    expect(projectsWithDraft.status).toBe(200);
    expect(projectsWithDraft.body).toHaveLength(2);
    const draftProjectView = (
      projectsWithDraft.body as { id: string; contracts: unknown[] }[]
    ).find((project) => project.id === draftProject.body.id);
    expect(draftProjectView?.contracts).toEqual([]);
    for (const path of [
      `/api/v1/contracts/${draftContractId}`,
      `/api/v1/contracts/${draftContractId}/versions`,
      `/api/v1/contracts/${draftContractId}/versions/0/sov`,
      `/api/v1/contracts/${draftContractId}/change-orders`,
    ]) {
      const response = await request(app.getHttpServer())
        .get(path)
        .set('Cookie', ctx.ownerReviewer.cookie);
      expect(response.status).toBe(404);
    }

    // Addendum visibility: DRAFT & INTERNAL_REVIEW hidden; OWNER_REVIEW and later statuses visible.
    const addendum = await createAddendum(ctx.qs.cookie, ctx.contractId, [
      {
        sovCode: '2.1',
        description: 'Tambahan owner',
        measurementMode: 'WEIGHT',
        unit: 'ls',
        amount: 20_000_000,
      },
    ]);
    const ownerListWithDraft = await request(app.getHttpServer())
      .get(`/api/v1/contracts/${ctx.contractId}/change-orders`)
      .set('Cookie', ctx.ownerReviewer.cookie);
    expect(ownerListWithDraft.status).toBe(200);
    expect(ownerListWithDraft.body).toEqual([]);
    const ownerGetDraft = await request(app.getHttpServer())
      .get(`/api/v1/change-orders/${addendum.id}`)
      .set('Cookie', ctx.ownerReviewer.cookie);
    expect(ownerGetDraft.status).toBe(404);

    const submit = await request(app.getHttpServer())
      .post(`/api/v1/change-orders/${addendum.id}/submit`)
      .set(WEB_HEADERS)
      .set('Cookie', ctx.qs.cookie)
      .set('Idempotency-Key', `idem-submit-${randomUUID()}`);
    expect(submit.status).toBe(201);
    const requestId = submit.body.id as string;
    const ownerGetInternal = await request(app.getHttpServer())
      .get(`/api/v1/change-orders/${addendum.id}`)
      .set('Cookie', ctx.ownerReviewer.cookie);
    expect(ownerGetInternal.status).toBe(404);

    const step1 = await request(app.getHttpServer())
      .post(`/api/v1/approvals/${requestId}/steps/1/decision`)
      .set(WEB_HEADERS)
      .set('Cookie', ctx.pm.cookie)
      .set('Idempotency-Key', `idem-appr1-${randomUUID()}`)
      .send({ decision: 'APPROVE' });
    expect(step1.status).toBe(200);
    const ownerGetStillInternal = await request(app.getHttpServer())
      .get(`/api/v1/change-orders/${addendum.id}`)
      .set('Cookie', ctx.ownerReviewer.cookie);
    expect(ownerGetStillInternal.status).toBe(404);

    const step2 = await request(app.getHttpServer())
      .post(`/api/v1/approvals/${requestId}/steps/2/decision`)
      .set(WEB_HEADERS)
      .set('Cookie', ctx.fin.cookie)
      .set('Idempotency-Key', `idem-appr2-${randomUUID()}`)
      .send({ decision: 'APPROVE' });
    expect(step2.status).toBe(200);

    const ownerListReview = await request(app.getHttpServer())
      .get(`/api/v1/contracts/${ctx.contractId}/change-orders`)
      .set('Cookie', ctx.ownerReviewer.cookie);
    expect(
      (ownerListReview.body as { id: string; status: string }[]).map((order) => order.id),
    ).toEqual([addendum.id]);
    const ownerGetReview = await request(app.getHttpServer())
      .get(`/api/v1/change-orders/${addendum.id}`)
      .set('Cookie', ctx.ownerViewer.cookie);
    expect(ownerGetReview.status).toBe(200);
    expect(ownerGetReview.body.status).toBe('OWNER_REVIEW');
    expect(ownerGetReview.body.lines).toHaveLength(1);

    const changes = await ownerDecision(ctx.ownerReviewer.cookie, addendum.id, {
      decision: 'REQUEST_CHANGES',
      comment: 'Sesuaikan uraian',
    });
    expect(changes.status).toBe(200);
    const ownerListChanges = await request(app.getHttpServer())
      .get(`/api/v1/contracts/${ctx.contractId}/change-orders`)
      .set('Cookie', ctx.ownerViewer.cookie);
    expect(ownerListChanges.body[0].status).toBe('CHANGES_REQUESTED');

    const patched = await request(app.getHttpServer())
      .patch(`/api/v1/change-orders/${addendum.id}`)
      .set(WEB_HEADERS)
      .set('Cookie', ctx.qs.cookie)
      .send({ reason: 'Uraian disesuaikan' });
    expect(patched.status).toBe(200);
    await internalApprove(ctx, addendum.id);
    const approved = await ownerDecision(ctx.ownerReviewer.cookie, addendum.id, {
      decision: 'APPROVE',
    });
    expect(approved.status).toBe(200);

    const ownerContractAfter = await request(app.getHttpServer())
      .get(`/api/v1/contracts/${ctx.contractId}`)
      .set('Cookie', ctx.ownerViewer.cookie);
    expect(ownerContractAfter.body.currentVersionNo).toBe(1);
    const ownerSovV1 = await request(app.getHttpServer())
      .get(`/api/v1/contracts/${ctx.contractId}/versions/1/sov`)
      .set('Cookie', ctx.ownerViewer.cookie);
    expect(ownerSovV1.status).toBe(200);
    expect(ownerSovV1.body.items).toHaveLength(2);
    expect(ownerSovV1.body.items[1]).toMatchObject({
      code: '2.1',
      addedInVersionNo: 1,
      sourceChangeOrderId: addendum.id,
    });

    // Owner without project_owner_access for the project sees nothing.
    const noAccessProjects = await request(app.getHttpServer())
      .get('/api/v1/projects')
      .set('Cookie', ctx.ownerNoAccess.cookie);
    expect(noAccessProjects.status).toBe(200);
    expect(noAccessProjects.body).toEqual([]);
    for (const path of [
      `/api/v1/projects/${ctx.projectId}`,
      `/api/v1/contracts/${ctx.contractId}`,
      `/api/v1/contracts/${ctx.contractId}/versions`,
      `/api/v1/contracts/${ctx.contractId}/versions/1/sov`,
      `/api/v1/contracts/${ctx.contractId}/change-orders`,
      `/api/v1/change-orders/${addendum.id}`,
    ]) {
      const response = await request(app.getHttpServer())
        .get(path)
        .set('Cookie', ctx.ownerNoAccess.cookie);
      expect(response.status).toBe(404);
    }
    const otherOrgContract = await request(app.getHttpServer())
      .get(`/api/v1/contracts/${ctx.contractId}`)
      .set('Cookie', ctx.ownerOtherOrg.cookie);
    expect(otherOrgContract.status).toBe(404);
  });
});
