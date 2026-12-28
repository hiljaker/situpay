import { randomUUID } from 'node:crypto';
import type { NestExpressApplication } from '@nestjs/platform-express';
import request from 'supertest';
import { RateLimitService } from '../../src/platform/http/rate-limit.service';
import { PrismaService } from '../../src/platform/prisma/prisma.service';
import { PasswordService } from '../../src/platform/security/password.service';
import { createTestApp, extractSessionCookie, resetDatabase, WEB_HEADERS } from '../test-app';

type MemberRole = 'QS_ENGINEER' | 'PROJECT_MANAGER' | 'FINANCE_AR';
type OwnerRole = 'OWNER_REVIEWER' | 'OWNER_VIEWER';

describe('Addendum owner decision, contract versioning & stale drafts (e2e)', () => {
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

  async function setup(options: { government?: boolean } = {}) {
    const admin = await registerAdmin('OwnerDecide');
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
        name: 'Proyek Owner Decision',
        ownerOrgId: ownerOrg.id,
      });
    expect(project.status).toBe(201);
    const projectId = project.body.id as string;
    const contractNumber = `KTR-OWN-${suffix().slice(-6)}`;
    const contract = await request(app.getHttpServer())
      .post(`/api/v1/projects/${projectId}/contracts`)
      .set(WEB_HEADERS)
      .set('Cookie', admin.cookie)
      .send({
        number: contractNumber,
        title: 'Kontrak Owner Decision',
        startDate: '2026-01-01',
        plannedCompletionDate: '2026-12-31',
        baselineContractSum: 1_000_000_000,
        policy: options.government
          ? {
              presetCode: 'GOVERNMENT_PERPRE46_2025',
              providerCategory: 'NON_UMK',
              advance: { percentBp: 2000 },
            }
          : { advance: { percentBp: 2000, recoveryMethod: 'PROPORTIONAL' } },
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
    const version0 = activate.body.versions[0] as { id: string };

    const reviewer = await createOwnerUser(ownerOrg.id, 'OWNER_REVIEWER', projectId);
    const viewer = await createOwnerUser(ownerOrg.id, 'OWNER_VIEWER', projectId);
    const reviewerNoAccess = await createOwnerUser(ownerOrg.id, 'OWNER_REVIEWER');
    const otherOwnerOrg = await prisma.organization.create({
      data: { type: 'OWNER', name: `PT Owner Lain ${suffix().slice(-4)}` },
    });
    const reviewerOtherOrg = await createOwnerUser(otherOwnerOrg.id, 'OWNER_REVIEWER', projectId);
    return {
      admin,
      qs,
      pm,
      fin,
      ownerOrgId: ownerOrg.id,
      projectId,
      contractId,
      contractNumber,
      version0Id: version0.id,
      reviewer,
      viewer,
      reviewerNoAccess,
      reviewerOtherOrg,
    };
  }

  async function createAddendum(
    cookie: string,
    contractId: string,
    lines: Record<string, unknown>[],
    overrides: Record<string, unknown> = {},
  ) {
    const response = await request(app.getHttpServer())
      .post(`/api/v1/contracts/${contractId}/change-orders`)
      .set(WEB_HEADERS)
      .set('Cookie', cookie)
      .send({
        title: 'Addendum perubahan pekerjaan',
        reason: 'Kebutuhan lapangan',
        effectiveDate: '2026-08-01',
        lines,
        ...overrides,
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
    expect(step2.body.status).toBe('APPROVED');
    return requestId;
  }

  function ownerDecision(
    cookie: string,
    changeOrderId: string,
    body: Record<string, unknown>,
    key = `idem-owner-${randomUUID()}`,
  ) {
    return request(app.getHttpServer())
      .post(`/api/v1/change-orders/${changeOrderId}/owner-decision`)
      .set(WEB_HEADERS)
      .set('Cookie', cookie)
      .set('Idempotency-Key', key)
      .send(body);
  }

  async function seedPaymentApplication(
    contractId: string,
    contractVersionId: string,
    status: 'DRAFT' | 'OWNER_REVIEW',
    number: string,
  ) {
    const periodCount = await prisma.billingPeriod.count({ where: { contractId } });
    const period = await prisma.billingPeriod.create({
      data: {
        contractId,
        sequence: periodCount + 1,
        label: `Periode seed ${periodCount + 1}`,
        startDate: new Date('2026-01-01T00:00:00.000Z'),
        endDate: new Date('2026-01-31T00:00:00.000Z'),
        cutoffDate: new Date('2026-01-31T00:00:00.000Z'),
        status: 'CLOSED',
      },
    });
    const measurement = await prisma.progressMeasurement.create({
      data: {
        contractId,
        periodId: period.id,
        revisionNo: 1,
        contractVersionId,
        status: 'CONFIRMED',
        confirmedAt: new Date('2026-01-31T00:00:00.000Z'),
      },
    });
    const application = await prisma.paymentApplication.create({
      data: {
        contractId,
        periodId: period.id,
        number,
        kind: 'PROGRESS',
        status,
        currentRevisionNo: 1,
      },
    });
    const revision = await prisma.paymentApplicationRevision.create({
      data: {
        applicationId: application.id,
        revisionNo: 1,
        contractVersionId,
        measurementId: measurement.id,
        staleFlags: [],
      },
    });
    await prisma.paymentApplication.update({
      where: { id: application.id },
      data: { currentRevisionId: revision.id },
    });
    return { application, revision };
  }

  it('owner APPROVE creates a new contract version, SOV items, stale draft flags and WARN audit', async () => {
    const ctx = await setup();
    const draft = await seedPaymentApplication(
      ctx.contractId,
      ctx.version0Id,
      'DRAFT',
      `PA-${ctx.contractNumber}-1`,
    );
    const inReview = await seedPaymentApplication(
      ctx.contractId,
      ctx.version0Id,
      'OWNER_REVIEW',
      `PA-${ctx.contractNumber}-2`,
    );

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

    const decisionKey = `idem-owner-${randomUUID()}`;
    const approved = await ownerDecision(
      ctx.reviewer.cookie,
      addendum.id,
      { decision: 'APPROVE', comment: 'Disetujui sesuai rapat' },
      decisionKey,
    );
    expect(approved.status).toBe(200);
    expect(approved.body).toMatchObject({
      id: addendum.id,
      status: 'APPROVED',
      ownerDecidedByUserId: ctx.reviewer.userId,
      ownerDecisionComment: 'Disetujui sesuai rapat',
    });
    expect(approved.body.approvedAt).not.toBeNull();
    expect(approved.body.ownerDecidedAt).not.toBeNull();

    const replay = await ownerDecision(
      ctx.reviewer.cookie,
      addendum.id,
      { decision: 'APPROVE', comment: 'Disetujui sesuai rapat' },
      decisionKey,
    );
    expect(replay.status).toBe(200);
    expect(replay.body.status).toBe('APPROVED');

    const duplicateDecision = await ownerDecision(ctx.reviewer.cookie, addendum.id, {
      decision: 'APPROVE',
    });
    expect(duplicateDecision.status).toBe(409);
    expect(duplicateDecision.body.error.code).toBe('CHANGE_ORDER_NOT_IN_OWNER_REVIEW');

    const contract = await request(app.getHttpServer())
      .get(`/api/v1/contracts/${ctx.contractId}`)
      .set('Cookie', ctx.admin.cookie);
    expect(contract.status).toBe(200);
    expect(contract.body.currentVersionNo).toBe(1);
    expect(contract.body.baselineContractSum).toBe(1_000_000_000);
    expect(contract.body.versions).toHaveLength(2);
    const [version0, version1] = contract.body.versions as {
      id: string;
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
    expect(contract.body.currentVersionId).toBe(version1?.id);

    const oldVersion = await request(app.getHttpServer())
      .get(`/api/v1/contracts/${ctx.contractId}/versions/0`)
      .set('Cookie', ctx.admin.cookie);
    expect(oldVersion.status).toBe(200);
    expect(oldVersion.body.contractSum).toBe(1_000_000_000);

    const items = await prisma.sovItem.findMany({
      where: { contractId: ctx.contractId },
      orderBy: { code: 'asc' },
    });
    expect(items).toHaveLength(3);
    expect(items[0]).toMatchObject({
      code: '1.1',
      amount: 1_000_000_000n,
      addedInVersionNo: 0,
      sourceChangeOrderId: null,
    });
    expect(items[1]).toMatchObject({
      code: '2.1',
      measurementMode: 'QUANTITY',
      amount: 10_000_000n,
      addedInVersionNo: 1,
      sourceChangeOrderId: addendum.id,
    });
    expect(items[2]).toMatchObject({
      code: '2.2',
      measurementMode: 'WEIGHT',
      amount: 120_000_000n,
      addedInVersionNo: 1,
      sourceChangeOrderId: addendum.id,
    });

    const staleRevision = await prisma.paymentApplicationRevision.findUniqueOrThrow({
      where: { id: draft.revision.id },
    });
    expect(staleRevision.staleFlags).toEqual(['SOV_VERSION_STALE']);
    const reviewRevision = await prisma.paymentApplicationRevision.findUniqueOrThrow({
      where: { id: inReview.revision.id },
    });
    expect(reviewRevision.staleFlags).toEqual([]);

    const approvedAudit = await prisma.auditEvent.findFirst({
      where: { entityType: 'ChangeOrder', entityId: addendum.id, action: 'change_order.approved' },
    });
    expect(approvedAudit).toMatchObject({
      organizationId: ctx.admin.orgId,
      actorUserId: ctx.reviewer.userId,
      actorOrgId: ctx.ownerOrgId,
    });
    expect(approvedAudit?.actorRoles).toContain('OWNER_REVIEWER');
    expect(approvedAudit?.metadata).toMatchObject({
      contractId: ctx.contractId,
      versionNo: 1,
      previousVersionNo: 0,
      contractSum: '1130000000',
      addendumAmount: '130000000',
      variationRatioBp: 1300,
      variationCapWarning: true,
      staleApplicationRevisionIds: [draft.revision.id],
    });
    const warningAudit = await prisma.auditEvent.findFirst({
      where: {
        entityType: 'ChangeOrder',
        entityId: addendum.id,
        action: 'change_order.variation_cap_warning',
      },
    });
    expect(warningAudit).not.toBeNull();
    expect(warningAudit?.organizationId).toBe(ctx.admin.orgId);

    const auditApi = await request(app.getHttpServer())
      .get(`/api/v1/audit-events?entityType=ChangeOrder&entityId=${addendum.id}`)
      .set('Cookie', ctx.admin.cookie);
    expect(auditApi.status).toBe(200);
    expect((auditApi.body.items as { action: string }[]).map((event) => event.action)).toEqual(
      expect.arrayContaining(['change_order.approved', 'change_order.variation_cap_warning']),
    );

    // Second addendum reduces scope; version 2 builds on version 1 and defaults effectiveDate.
    const reduction = await createAddendum(
      ctx.qs.cookie,
      ctx.contractId,
      [
        {
          sovCode: '3.1',
          description: 'Pengurangan lingkup',
          measurementMode: 'WEIGHT',
          unit: 'ls',
          amount: -200_000_000,
        },
      ],
      { effectiveDate: undefined },
    );
    await internalApprove(ctx, reduction.id);
    const approvedReduction = await ownerDecision(ctx.reviewer.cookie, reduction.id, {
      decision: 'APPROVE',
    });
    expect(approvedReduction.status).toBe(200);
    expect(approvedReduction.body.status).toBe('APPROVED');

    const contractAfter = await request(app.getHttpServer())
      .get(`/api/v1/contracts/${ctx.contractId}`)
      .set('Cookie', ctx.admin.cookie);
    expect(contractAfter.body.currentVersionNo).toBe(2);
    expect(contractAfter.body.versions).toHaveLength(3);
    const version2 = contractAfter.body.versions[2] as {
      versionNo: number;
      contractSum: number;
      sourceChangeOrderId: string;
      effectiveDate: string;
    };
    expect(version2).toMatchObject({
      versionNo: 2,
      contractSum: 930_000_000,
      sourceChangeOrderId: reduction.id,
    });
    expect(version2.effectiveDate).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    expect(contractAfter.body.versions[1].contractSum).toBe(1_130_000_000);

    const approvedReductionAudit = await prisma.auditEvent.findFirstOrThrow({
      where: { entityType: 'ChangeOrder', entityId: reduction.id, action: 'change_order.approved' },
    });
    expect(approvedReductionAudit.metadata).toMatchObject({
      versionNo: 2,
      variationCapWarning: false,
      variationRatioBp: 0,
      contractSum: '930000000',
    });
    const warningCount = await prisma.auditEvent.count({
      where: {
        entityType: 'ChangeOrder',
        entityId: reduction.id,
        action: 'change_order.variation_cap_warning',
      },
    });
    expect(warningCount).toBe(0);
    const staleAfterSecond = await prisma.paymentApplicationRevision.findUniqueOrThrow({
      where: { id: draft.revision.id },
    });
    expect(staleAfterSecond.staleFlags).toEqual(['SOV_VERSION_STALE']);
  });

  it('rejects BLOCK cap, supports REQUEST_CHANGES revise resubmit, and REJECT', async () => {
    const ctx = await setup({ government: true });
    const overCap = await createAddendum(ctx.qs.cookie, ctx.contractId, [
      {
        sovCode: '4.1',
        description: 'Tambahan 15 persen',
        measurementMode: 'WEIGHT',
        unit: 'ls',
        amount: 150_000_000,
      },
    ]);
    await internalApprove(ctx, overCap.id);

    const blocked = await ownerDecision(ctx.reviewer.cookie, overCap.id, { decision: 'APPROVE' });
    expect(blocked.status).toBe(409);
    expect(blocked.body.error.code).toBe('VARIATION_CAP_EXCEEDED');
    expect(blocked.body.error.details).toEqual([
      expect.objectContaining({
        reason: 'variation_cap_exceeded',
        capPercentBp: 1000,
        variationRatioBp: 1500,
        enforcement: 'BLOCK',
      }),
    ]);

    const orderAfterBlock = await request(app.getHttpServer())
      .get(`/api/v1/change-orders/${overCap.id}`)
      .set('Cookie', ctx.qs.cookie);
    expect(orderAfterBlock.body.status).toBe('OWNER_REVIEW');
    expect(orderAfterBlock.body.ownerDecidedAt).toBeNull();
    const contractAfterBlock = await request(app.getHttpServer())
      .get(`/api/v1/contracts/${ctx.contractId}`)
      .set('Cookie', ctx.admin.cookie);
    expect(contractAfterBlock.body.currentVersionNo).toBe(0);
    expect(contractAfterBlock.body.versions).toHaveLength(1);
    expect(await prisma.sovItem.count({ where: { contractId: ctx.contractId } })).toBe(1);
    expect(
      await prisma.auditEvent.count({
        where: { entityType: 'ChangeOrder', entityId: overCap.id, action: 'change_order.approved' },
      }),
    ).toBe(0);

    const missingComment = await ownerDecision(ctx.reviewer.cookie, overCap.id, {
      decision: 'REQUEST_CHANGES',
    });
    expect(missingComment.status).toBe(400);

    const changes = await ownerDecision(ctx.reviewer.cookie, overCap.id, {
      decision: 'REQUEST_CHANGES',
      comment: 'Turunkan tambahan ke 10%',
    });
    expect(changes.status).toBe(200);
    expect(changes.body).toMatchObject({
      status: 'CHANGES_REQUESTED',
      ownerDecisionComment: 'Turunkan tambahan ke 10%',
      ownerDecidedByUserId: ctx.reviewer.userId,
    });
    expect(changes.body.ownerDecidedAt).not.toBeNull();
    const changesAudit = await prisma.auditEvent.findFirstOrThrow({
      where: {
        entityType: 'ChangeOrder',
        entityId: overCap.id,
        action: 'change_order.owner_changes_requested',
      },
    });
    expect(changesAudit.organizationId).toBe(ctx.admin.orgId);
    expect(changesAudit.metadata).toMatchObject({ comment: 'Turunkan tambahan ke 10%' });

    const patched = await request(app.getHttpServer())
      .patch(`/api/v1/change-orders/${overCap.id}`)
      .set(WEB_HEADERS)
      .set('Cookie', ctx.qs.cookie)
      .send({
        lines: [
          {
            sovCode: '4.1',
            description: 'Tambahan 10 persen',
            measurementMode: 'WEIGHT',
            unit: 'ls',
            amount: 100_000_000,
          },
        ],
      });
    expect(patched.status).toBe(200);
    expect(patched.body.status).toBe('DRAFT');

    const resubmit = await request(app.getHttpServer())
      .post(`/api/v1/change-orders/${overCap.id}/submit`)
      .set(WEB_HEADERS)
      .set('Cookie', ctx.qs.cookie)
      .set('Idempotency-Key', `idem-submit-${randomUUID()}`);
    expect(resubmit.status).toBe(201);
    expect(resubmit.body.revisionNo).toBe(2);
    const request2 = resubmit.body.id as string;
    const pmApprove = await request(app.getHttpServer())
      .post(`/api/v1/approvals/${request2}/steps/1/decision`)
      .set(WEB_HEADERS)
      .set('Cookie', ctx.pm.cookie)
      .set('Idempotency-Key', `idem-appr1-${randomUUID()}`)
      .send({ decision: 'APPROVE' });
    expect(pmApprove.status).toBe(200);
    const finApprove = await request(app.getHttpServer())
      .post(`/api/v1/approvals/${request2}/steps/2/decision`)
      .set(WEB_HEADERS)
      .set('Cookie', ctx.fin.cookie)
      .set('Idempotency-Key', `idem-appr2-${randomUUID()}`)
      .send({ decision: 'APPROVE' });
    expect(finApprove.status).toBe(200);

    const approvedAtCap = await ownerDecision(ctx.reviewer.cookie, overCap.id, {
      decision: 'APPROVE',
    });
    expect(approvedAtCap.status).toBe(200);
    expect(approvedAtCap.body.status).toBe('APPROVED');

    const contract = await request(app.getHttpServer())
      .get(`/api/v1/contracts/${ctx.contractId}`)
      .set('Cookie', ctx.admin.cookie);
    expect(contract.body.currentVersionNo).toBe(1);
    expect(contract.body.versions).toHaveLength(2);
    expect(contract.body.versions[1].contractSum).toBe(1_100_000_000);
    expect(
      await prisma.auditEvent.count({
        where: {
          entityType: 'ChangeOrder',
          entityId: overCap.id,
          action: 'change_order.variation_cap_warning',
        },
      }),
    ).toBe(0);
    const atCapAudit = await prisma.auditEvent.findFirstOrThrow({
      where: {
        entityType: 'ChangeOrder',
        entityId: overCap.id,
        action: 'change_order.approved',
      },
    });
    expect(atCapAudit.metadata).toMatchObject({
      variationCapWarning: false,
      variationRatioBp: 1000,
    });
    const newItem = await prisma.sovItem.findFirstOrThrow({
      where: { contractId: ctx.contractId, code: '4.1' },
    });
    expect(newItem).toMatchObject({
      amount: 100_000_000n,
      addedInVersionNo: 1,
      sourceChangeOrderId: overCap.id,
      measurementMode: 'WEIGHT',
    });

    const toReject = await createAddendum(ctx.qs.cookie, ctx.contractId, [
      {
        sovCode: '5.1',
        description: 'Tambahan tidak prioritas',
        measurementMode: 'WEIGHT',
        unit: 'ls',
        amount: 50_000_000,
      },
    ]);
    await internalApprove(ctx, toReject.id);
    const rejectNoComment = await ownerDecision(ctx.reviewer.cookie, toReject.id, {
      decision: 'REJECT',
    });
    expect(rejectNoComment.status).toBe(400);
    const rejected = await ownerDecision(ctx.reviewer.cookie, toReject.id, {
      decision: 'REJECT',
      comment: 'Tidak prioritas tahun ini',
    });
    expect(rejected.status).toBe(200);
    expect(rejected.body).toMatchObject({
      status: 'REJECTED',
      ownerDecisionComment: 'Tidak prioritas tahun ini',
    });
    expect(rejected.body.rejectedAt).not.toBeNull();
    const contractAfterReject = await request(app.getHttpServer())
      .get(`/api/v1/contracts/${ctx.contractId}`)
      .set('Cookie', ctx.admin.cookie);
    expect(contractAfterReject.body.versions).toHaveLength(2);
    const submitRejected = await request(app.getHttpServer())
      .post(`/api/v1/change-orders/${toReject.id}/submit`)
      .set(WEB_HEADERS)
      .set('Cookie', ctx.qs.cookie)
      .set('Idempotency-Key', `idem-submit-${randomUUID()}`);
    expect(submitRejected.status).toBe(409);
    expect(submitRejected.body.error.code).toBe('CHANGE_ORDER_NOT_SUBMITTABLE');
  });

  it('enforces owner role, project access, and hides draft/internal addenda from owner', async () => {
    const ctx = await setup();
    const addendum = await createAddendum(ctx.qs.cookie, ctx.contractId, [
      {
        sovCode: '6.1',
        description: 'Tambahan',
        measurementMode: 'WEIGHT',
        unit: 'ls',
        amount: 10_000_000,
      },
    ]);

    const onDraft = await ownerDecision(ctx.reviewer.cookie, addendum.id, { decision: 'APPROVE' });
    expect(onDraft.status).toBe(404);

    const submit = await request(app.getHttpServer())
      .post(`/api/v1/change-orders/${addendum.id}/submit`)
      .set(WEB_HEADERS)
      .set('Cookie', ctx.qs.cookie)
      .set('Idempotency-Key', `idem-submit-${randomUUID()}`);
    expect(submit.status).toBe(201);
    const requestId = submit.body.id as string;
    const onInternalReview = await ownerDecision(ctx.reviewer.cookie, addendum.id, {
      decision: 'APPROVE',
    });
    expect(onInternalReview.status).toBe(404);

    const step1 = await request(app.getHttpServer())
      .post(`/api/v1/approvals/${requestId}/steps/1/decision`)
      .set(WEB_HEADERS)
      .set('Cookie', ctx.pm.cookie)
      .set('Idempotency-Key', `idem-appr1-${randomUUID()}`)
      .send({ decision: 'APPROVE' });
    expect(step1.status).toBe(200);
    const stillInternal = await ownerDecision(ctx.reviewer.cookie, addendum.id, {
      decision: 'APPROVE',
    });
    expect(stillInternal.status).toBe(404);
    const step2 = await request(app.getHttpServer())
      .post(`/api/v1/approvals/${requestId}/steps/2/decision`)
      .set(WEB_HEADERS)
      .set('Cookie', ctx.fin.cookie)
      .set('Idempotency-Key', `idem-appr2-${randomUUID()}`)
      .send({ decision: 'APPROVE' });
    expect(step2.status).toBe(200);

    const contractor = await ownerDecision(ctx.admin.cookie, addendum.id, { decision: 'APPROVE' });
    expect(contractor.status).toBe(403);
    const ownerViewer = await ownerDecision(ctx.viewer.cookie, addendum.id, {
      decision: 'APPROVE',
    });
    expect(ownerViewer.status).toBe(403);
    const noAccess = await ownerDecision(ctx.reviewerNoAccess.cookie, addendum.id, {
      decision: 'APPROVE',
    });
    expect(noAccess.status).toBe(404);
    const otherOrg = await ownerDecision(ctx.reviewerOtherOrg.cookie, addendum.id, {
      decision: 'APPROVE',
    });
    expect(otherOrg.status).toBe(404);

    const ownerReadContractorApi = await request(app.getHttpServer())
      .get(`/api/v1/change-orders/${addendum.id}`)
      .set('Cookie', ctx.reviewer.cookie);
    expect(ownerReadContractorApi.status).toBe(200);
    expect(ownerReadContractorApi.body.status).toBe('OWNER_REVIEW');

    const invalidBody = await ownerDecision(ctx.reviewer.cookie, addendum.id, {
      decision: 'CERTIFY',
    });
    expect(invalidBody.status).toBe(400);

    const stillWaiting = await request(app.getHttpServer())
      .get(`/api/v1/change-orders/${addendum.id}`)
      .set('Cookie', ctx.qs.cookie);
    expect(stillWaiting.body.status).toBe('OWNER_REVIEW');
    expect(stillWaiting.body.ownerDecidedAt).toBeNull();
  });

  it('serializes concurrent owner decisions and re-checks SOV code conflicts at approval', async () => {
    const ctx = await setup();
    const first = await createAddendum(ctx.qs.cookie, ctx.contractId, [
      {
        sovCode: '6.1',
        description: 'Tambahan pertama',
        measurementMode: 'WEIGHT',
        unit: 'ls',
        amount: 10_000_000,
      },
    ]);
    await internalApprove(ctx, first.id);

    const [decisionA, decisionB] = await Promise.all([
      ownerDecision(ctx.reviewer.cookie, first.id, { decision: 'APPROVE' }),
      ownerDecision(ctx.reviewer.cookie, first.id, { decision: 'APPROVE' }),
    ]);
    expect([decisionA.status, decisionB.status].sort((a, b) => a - b)).toEqual([200, 409]);
    const conflict = decisionA.status === 409 ? decisionA : decisionB;
    expect(conflict.body.error.code).toBe('CHANGE_ORDER_NOT_IN_OWNER_REVIEW');

    const contractAfterFirst = await request(app.getHttpServer())
      .get(`/api/v1/contracts/${ctx.contractId}`)
      .set('Cookie', ctx.admin.cookie);
    expect(contractAfterFirst.body.currentVersionNo).toBe(1);
    expect(contractAfterFirst.body.versions).toHaveLength(2);

    const second = await createAddendum(ctx.qs.cookie, ctx.contractId, [
      {
        sovCode: '6.2',
        description: 'Tambahan kedua',
        measurementMode: 'WEIGHT',
        unit: 'ls',
        amount: 10_000_000,
      },
    ]);
    const third = await createAddendum(ctx.qs.cookie, ctx.contractId, [
      {
        sovCode: '6.2',
        description: 'Tambahan ketiga kode bentrok',
        measurementMode: 'WEIGHT',
        unit: 'ls',
        amount: 20_000_000,
      },
    ]);
    await internalApprove(ctx, second.id);
    await internalApprove(ctx, third.id);

    const approveSecond = await ownerDecision(ctx.reviewer.cookie, second.id, {
      decision: 'APPROVE',
    });
    expect(approveSecond.status).toBe(200);

    const approveThird = await ownerDecision(ctx.reviewer.cookie, third.id, {
      decision: 'APPROVE',
    });
    expect(approveThird.status).toBe(409);
    expect(approveThird.body.error.code).toBe('SOV_CODE_CONFLICT');
    expect(approveThird.body.error.details).toEqual([
      expect.objectContaining({ reason: 'already_used_in_contract', code: '6.2' }),
    ]);

    const contractAfterConflict = await request(app.getHttpServer())
      .get(`/api/v1/contracts/${ctx.contractId}`)
      .set('Cookie', ctx.admin.cookie);
    expect(contractAfterConflict.body.currentVersionNo).toBe(2);
    expect(contractAfterConflict.body.versions).toHaveLength(3);
    expect(await prisma.sovItem.count({ where: { contractId: ctx.contractId, code: '6.2' } })).toBe(
      1,
    );
    const thirdOrder = await request(app.getHttpServer())
      .get(`/api/v1/change-orders/${third.id}`)
      .set('Cookie', ctx.qs.cookie);
    expect(thirdOrder.body.status).toBe('OWNER_REVIEW');
    expect(thirdOrder.body.ownerDecidedAt).toBeNull();
  });
});
