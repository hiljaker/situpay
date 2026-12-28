import { randomUUID } from 'node:crypto';
import { Prisma } from '@prisma/client';
import type { NestExpressApplication } from '@nestjs/platform-express';
import request from 'supertest';
import { RateLimitService } from '../../src/platform/http/rate-limit.service';
import { PrismaService } from '../../src/platform/prisma/prisma.service';
import { PasswordService } from '../../src/platform/security/password.service';
import { createTestApp, extractSessionCookie, resetDatabase, WEB_HEADERS } from '../test-app';

type MemberRole = 'QS_ENGINEER' | 'PROJECT_MANAGER' | 'FINANCE_AR';

describe('Payment application owner review & certification (e2e)', () => {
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
    projectId?: string,
  ) {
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

  async function setupSubmittedApplication() {
    const admin = await registerAdmin('PAOwner');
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
        name: 'Proyek PA Owner',
        ownerOrgId: ownerOrg.id,
      });
    expect(project.status).toBe(201);
    const projectId = project.body.id as string;
    const contract = await request(app.getHttpServer())
      .post(`/api/v1/projects/${projectId}/contracts`)
      .set(WEB_HEADERS)
      .set('Cookie', admin.cookie)
      .send({
        number: `KTR-PAO-${suffix().slice(-6)}`,
        title: 'Kontrak PA Owner',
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
    const saved = await request(app.getHttpServer())
      .put(`/api/v1/measurements/${measurement.body.id as string}/lines`)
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
      .post(`/api/v1/measurements/${measurement.body.id as string}/confirm`)
      .set(WEB_HEADERS)
      .set('Cookie', pm.cookie)
      .set('Idempotency-Key', `idem-conf-${randomUUID()}`)
      .send({});
    expect(confirmed.status).toBe(200);

    await prisma.paymentCertificate.create({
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

    const draft = await request(app.getHttpServer())
      .post(`/api/v1/periods/${periodId}/payment-applications`)
      .set(WEB_HEADERS)
      .set('Cookie', qs.cookie)
      .send({});
    expect(draft.status).toBe(201);
    const applicationId = draft.body.id as string;
    const submitted = await request(app.getHttpServer())
      .post(`/api/v1/payment-applications/${applicationId}/submit`)
      .set(WEB_HEADERS)
      .set('Cookie', qs.cookie)
      .set('Idempotency-Key', `idem-sub-${randomUUID()}`)
      .send({});
    expect(submitted.status).toBe(201);
    const requestId = submitted.body.id as string;
    const step1 = await request(app.getHttpServer())
      .post(`/api/v1/approvals/${requestId}/steps/1/decision`)
      .set(WEB_HEADERS)
      .set('Cookie', pm.cookie)
      .set('Idempotency-Key', `idem-step1-${randomUUID()}`)
      .send({ decision: 'APPROVE' });
    expect(step1.status).toBe(200);
    const step2 = await request(app.getHttpServer())
      .post(`/api/v1/approvals/${requestId}/steps/2/decision`)
      .set(WEB_HEADERS)
      .set('Cookie', fin.cookie)
      .set('Idempotency-Key', `idem-step2-${randomUUID()}`)
      .send({ decision: 'APPROVE' });
    expect(step2.status).toBe(200);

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
      contractId,
      periodId,
      applicationId,
      quantityItemId: quantityItem.body.id as string,
      weightItemId: weightItem.body.id as string,
      ownerReviewer,
      ownerViewer,
      ownerNoAccess,
      ownerOtherOrg,
    };
  }

  function ownerDecision(
    cookie: string,
    applicationId: string,
    body: Record<string, unknown>,
    key = `idem-own-${randomUUID()}`,
  ) {
    return request(app.getHttpServer())
      .post(`/api/v1/payment-applications/${applicationId}/owner-decision`)
      .set(WEB_HEADERS)
      .set('Cookie', cookie)
      .set('Idempotency-Key', key)
      .send(body);
  }

  it('validates CERTIFY per item, stores notes, and records the certification idempotently', async () => {
    const ctx = await setupSubmittedApplication();
    const fullLines = (qty: string, qtyNote?: string, weightBp = 3000) => [
      {
        sovItemId: ctx.quantityItemId,
        certifiedCumQty: qty,
        ...(qtyNote ? { note: qtyNote } : {}),
      },
      { sovItemId: ctx.weightItemId, certifiedCumBp: weightBp },
    ];

    const viewer = await ownerDecision(ctx.ownerViewer.cookie, ctx.applicationId, {
      decision: 'CERTIFY',
      certifiedLines: fullLines('60'),
    });
    expect(viewer.status).toBe(403);
    const noAccess = await ownerDecision(ctx.ownerNoAccess.cookie, ctx.applicationId, {
      decision: 'CERTIFY',
      certifiedLines: fullLines('60'),
    });
    expect(noAccess.status).toBe(404);
    const otherOrg = await ownerDecision(ctx.ownerOtherOrg.cookie, ctx.applicationId, {
      decision: 'CERTIFY',
      certifiedLines: fullLines('60'),
    });
    expect(otherOrg.status).toBe(404);
    const contractor = await ownerDecision(ctx.admin.cookie, ctx.applicationId, {
      decision: 'CERTIFY',
      certifiedLines: fullLines('60'),
    });
    expect(contractor.status).toBe(403);

    const missingKey = await request(app.getHttpServer())
      .post(`/api/v1/payment-applications/${ctx.applicationId}/owner-decision`)
      .set(WEB_HEADERS)
      .set('Cookie', ctx.ownerReviewer.cookie)
      .send({ decision: 'CERTIFY', certifiedLines: fullLines('60') });
    expect(missingKey.status).toBe(400);
    expect(missingKey.body.error.code).toBe('IDEMPOTENCY_KEY_REQUIRED');

    const missingLines = await ownerDecision(ctx.ownerReviewer.cookie, ctx.applicationId, {
      decision: 'CERTIFY',
    });
    expect(missingLines.status).toBe(400);

    const missingItem = await ownerDecision(ctx.ownerReviewer.cookie, ctx.applicationId, {
      decision: 'CERTIFY',
      certifiedLines: [{ sovItemId: ctx.quantityItemId, certifiedCumQty: '60' }],
    });
    expect(missingItem.status).toBe(400);
    expect(missingItem.body.error.details).toEqual([
      expect.objectContaining({ reason: 'missing_revision_lines' }),
    ]);

    const aboveQty = await ownerDecision(ctx.ownerReviewer.cookie, ctx.applicationId, {
      decision: 'CERTIFY',
      certifiedLines: fullLines('60.0001'),
    });
    expect(aboveQty.status).toBe(409);
    expect(aboveQty.body.error.code).toBe('CERTIFIED_ABOVE_CLAIM');
    expect(aboveQty.body.error.details).toEqual([
      expect.objectContaining({
        field: 'certifiedLines.0.certifiedCumQty',
        reason: 'above_claim',
        code: '1.1',
        claimedProgress: '60',
      }),
    ]);

    const aboveWeight = await ownerDecision(ctx.ownerReviewer.cookie, ctx.applicationId, {
      decision: 'CERTIFY',
      certifiedLines: fullLines('60', undefined, 3001),
    });
    expect(aboveWeight.status).toBe(409);
    expect(aboveWeight.body.error.code).toBe('CERTIFIED_ABOVE_CLAIM');

    const belowPreviousQty = await ownerDecision(ctx.ownerReviewer.cookie, ctx.applicationId, {
      decision: 'CERTIFY',
      certifiedLines: fullLines('19.9999'),
    });
    expect(belowPreviousQty.status).toBe(409);
    expect(belowPreviousQty.body.error.code).toBe('CERTIFIED_BELOW_PREVIOUS');
    expect(belowPreviousQty.body.error.details).toEqual([
      expect.objectContaining({
        field: 'certifiedLines.0.certifiedCumQty',
        reason: 'below_previous',
        code: '1.1',
        previousProgress: '20',
      }),
    ]);

    const belowPreviousWeight = await ownerDecision(ctx.ownerReviewer.cookie, ctx.applicationId, {
      decision: 'CERTIFY',
      certifiedLines: fullLines('60', undefined, 999),
    });
    expect(belowPreviousWeight.status).toBe(409);
    expect(belowPreviousWeight.body.error.code).toBe('CERTIFIED_BELOW_PREVIOUS');

    const missingNote = await ownerDecision(ctx.ownerReviewer.cookie, ctx.applicationId, {
      decision: 'CERTIFY',
      certifiedLines: fullLines('50'),
    });
    expect(missingNote.status).toBe(409);
    expect(missingNote.body.error.code).toBe('CERTIFIED_NOTE_REQUIRED');
    expect(missingNote.body.error.details).toEqual([
      expect.objectContaining({
        field: 'certifiedLines.0.note',
        reason: 'required_when_lower_than_claim',
        code: '1.1',
      }),
    ]);

    const stillOwnerReview = await request(app.getHttpServer())
      .get(`/api/v1/payment-applications/${ctx.applicationId}`)
      .set('Cookie', ctx.ownerReviewer.cookie);
    expect(stillOwnerReview.body.status).toBe('OWNER_REVIEW');

    const certifyKey = `idem-own-${randomUUID()}`;
    const certifyBody = {
      decision: 'CERTIFY',
      comment: 'Disertifikasi sesuai opname bersama',
      certifiedLines: [
        {
          sovItemId: ctx.quantityItemId,
          certifiedCumQty: '50',
          note: 'Volume disesuaikan hasil opname bersama',
        },
        { sovItemId: ctx.weightItemId, certifiedCumBp: 3000 },
      ],
    };
    const certified = await ownerDecision(
      ctx.ownerReviewer.cookie,
      ctx.applicationId,
      certifyBody,
      certifyKey,
    );
    expect(certified.status).toBe(200);
    expect(certified.body).toMatchObject({
      status: 'CERTIFIED',
      ownerDecision: 'CERTIFY',
      ownerDecisionComment: 'Disertifikasi sesuai opname bersama',
      ownerDecidedByUserId: ctx.ownerReviewer.userId,
      certifiedByUserId: ctx.ownerReviewer.userId,
      certifiedLines: [
        {
          sovItemId: ctx.quantityItemId,
          certifiedCumQty: '50',
          certifiedCumBp: null,
          certifiedCumValue: 500_000_000,
          note: 'Volume disesuaikan hasil opname bersama',
        },
        {
          sovItemId: ctx.weightItemId,
          certifiedCumQty: null,
          certifiedCumBp: 3000,
          certifiedCumValue: -30_000_000,
          note: null,
        },
      ],
    });
    expect(certified.body.certifiedAt).not.toBeNull();
    expect(certified.body.ownerDecidedAt).not.toBeNull();

    const replay = await ownerDecision(
      ctx.ownerReviewer.cookie,
      ctx.applicationId,
      certifyBody,
      certifyKey,
    );
    expect(replay.status).toBe(200);
    expect(replay.body.status).toBe('CERTIFIED');
    const duplicate = await ownerDecision(ctx.ownerReviewer.cookie, ctx.applicationId, {
      decision: 'CERTIFY',
      certifiedLines: fullLines('60'),
    });
    expect(duplicate.status).toBe(409);
    expect(duplicate.body.error.code).toBe('APPLICATION_NOT_IN_OWNER_REVIEW');

    const certifyAudit = await prisma.auditEvent.findFirstOrThrow({
      where: {
        entityType: 'PaymentApplication',
        entityId: ctx.applicationId,
        action: 'payment_application.owner_certified',
      },
    });
    expect(certifyAudit.organizationId).toBe(ctx.admin.orgId);
    expect(certifyAudit.actorUserId).toBe(ctx.ownerReviewer.userId);
    expect(certifyAudit.actorRoles).toContain('OWNER_REVIEWER');
    expect(certifyAudit.metadata).toMatchObject({
      revisionNo: 1,
      lineCount: 2,
      certifiedCumValue: '470000000',
    });

    const contractorView = await request(app.getHttpServer())
      .get(`/api/v1/payment-applications/${ctx.applicationId}`)
      .set('Cookie', ctx.qs.cookie);
    expect(contractorView.status).toBe(200);
    expect(contractorView.body).toMatchObject({
      status: 'CERTIFIED',
      ownerDecision: 'CERTIFY',
      certifiedLines: expect.arrayContaining([
        expect.objectContaining({ note: 'Volume disesuaikan hasil opname bersama' }),
      ]),
    });
    const entryCountsBefore = await Promise.all([
      prisma.paymentCertificate.count(),
      prisma.advanceLedgerEntry.count(),
      prisma.retentionLedgerEntry.count(),
    ]);
    expect(entryCountsBefore).toEqual([2, 2, 1]);
  });

  it('handles owner REQUEST_CHANGES with revision & re-approval, and REJECT with saved reason', async () => {
    const ctx = await setupSubmittedApplication();
    const missingComment = await ownerDecision(ctx.ownerReviewer.cookie, ctx.applicationId, {
      decision: 'REQUEST_CHANGES',
    });
    expect(missingComment.status).toBe(400);

    const changes = await ownerDecision(ctx.ownerReviewer.cookie, ctx.applicationId, {
      decision: 'REQUEST_CHANGES',
      comment: 'Lengkapi justifikasi volume',
    });
    expect(changes.status).toBe(200);
    expect(changes.body).toMatchObject({
      status: 'CHANGES_REQUESTED',
      ownerDecision: 'REQUEST_CHANGES',
      ownerDecisionComment: 'Lengkapi justifikasi volume',
      ownerDecidedByUserId: ctx.ownerReviewer.userId,
      latestDecision: {
        status: 'CHANGES_REQUESTED',
        comment: 'Lengkapi justifikasi volume',
      },
    });
    const changesAudit = await prisma.auditEvent.findFirstOrThrow({
      where: {
        entityType: 'PaymentApplication',
        entityId: ctx.applicationId,
        action: 'payment_application.owner_changes_requested',
      },
    });
    expect(changesAudit.organizationId).toBe(ctx.admin.orgId);
    expect(changesAudit.metadata).toMatchObject({ comment: 'Lengkapi justifikasi volume' });

    const ownerStillVisible = await request(app.getHttpServer())
      .get(`/api/v1/payment-applications/${ctx.applicationId}`)
      .set('Cookie', ctx.ownerReviewer.cookie);
    expect(ownerStillVisible.status).toBe(200);
    expect(ownerStillVisible.body.ownerDecisionComment).toBe('Lengkapi justifikasi volume');

    const ownerDecisionWhenChanges = await ownerDecision(
      ctx.ownerReviewer.cookie,
      ctx.applicationId,
      { decision: 'REJECT', comment: 'Tidak boleh' },
    );
    expect(ownerDecisionWhenChanges.status).toBe(409);
    expect(ownerDecisionWhenChanges.body.error.code).toBe('APPLICATION_NOT_IN_OWNER_REVIEW');

    const revised = await request(app.getHttpServer())
      .post(`/api/v1/payment-applications/${ctx.applicationId}/revisions`)
      .set(WEB_HEADERS)
      .set('Cookie', ctx.qs.cookie)
      .set('Idempotency-Key', `idem-rev-${randomUUID()}`)
      .send({ reason: 'Lengkapi justifikasi volume' });
    expect(revised.status).toBe(201);
    expect(revised.body).toMatchObject({ status: 'DRAFT', currentRevisionNo: 2 });

    const resubmitted = await request(app.getHttpServer())
      .post(`/api/v1/payment-applications/${ctx.applicationId}/submit`)
      .set(WEB_HEADERS)
      .set('Cookie', ctx.qs.cookie)
      .set('Idempotency-Key', `idem-sub-${randomUUID()}`)
      .send({});
    expect(resubmitted.status).toBe(201);
    const request2 = resubmitted.body.id as string;
    const internalOwnerDecision = await ownerDecision(ctx.ownerReviewer.cookie, ctx.applicationId, {
      decision: 'REJECT',
      comment: 'Belum lolos internal',
    });
    expect(internalOwnerDecision.status).toBe(404);

    const step1 = await request(app.getHttpServer())
      .post(`/api/v1/approvals/${request2}/steps/1/decision`)
      .set(WEB_HEADERS)
      .set('Cookie', ctx.pm.cookie)
      .set('Idempotency-Key', `idem-step1-${randomUUID()}`)
      .send({ decision: 'APPROVE' });
    expect(step1.status).toBe(200);
    const step2 = await request(app.getHttpServer())
      .post(`/api/v1/approvals/${request2}/steps/2/decision`)
      .set(WEB_HEADERS)
      .set('Cookie', ctx.fin.cookie)
      .set('Idempotency-Key', `idem-step2-${randomUUID()}`)
      .send({ decision: 'APPROVE' });
    expect(step2.status).toBe(200);

    const rejectMissingComment = await ownerDecision(ctx.ownerReviewer.cookie, ctx.applicationId, {
      decision: 'REJECT',
    });
    expect(rejectMissingComment.status).toBe(400);
    const rejected = await ownerDecision(ctx.ownerReviewer.cookie, ctx.applicationId, {
      decision: 'REJECT',
      comment: 'Harga tidak sesuai kontrak',
    });
    expect(rejected.status).toBe(200);
    expect(rejected.body).toMatchObject({
      status: 'REJECTED',
      ownerDecision: 'REJECT',
      ownerDecisionComment: 'Harga tidak sesuai kontrak',
      latestDecision: {
        status: 'REJECTED',
        comment: 'Harga tidak sesuai kontrak',
      },
    });
    const rejectAudit = await prisma.auditEvent.findFirstOrThrow({
      where: {
        entityType: 'PaymentApplication',
        entityId: ctx.applicationId,
        action: 'payment_application.owner_rejected',
      },
    });
    expect(rejectAudit.organizationId).toBe(ctx.admin.orgId);
    expect(rejectAudit.metadata).toMatchObject({ comment: 'Harga tidak sesuai kontrak' });

    const duplicateReject = await ownerDecision(ctx.ownerReviewer.cookie, ctx.applicationId, {
      decision: 'REJECT',
      comment: 'Tidak boleh lagi',
    });
    expect(duplicateReject.status).toBe(409);
    expect(duplicateReject.body.error.code).toBe('APPLICATION_NOT_IN_OWNER_REVIEW');

    const replacement = await request(app.getHttpServer())
      .post(`/api/v1/periods/${ctx.periodId}/payment-applications`)
      .set(WEB_HEADERS)
      .set('Cookie', ctx.qs.cookie)
      .send({});
    expect(replacement.status).toBe(201);
  });

  it('hides draft/internal applications from owner decisions', async () => {
    const ctx = await setupSubmittedApplication();
    const cancelled = await request(app.getHttpServer())
      .post(`/api/v1/payment-applications/${ctx.applicationId}/cancel`)
      .set(WEB_HEADERS)
      .set('Cookie', ctx.qs.cookie)
      .set('Idempotency-Key', `idem-cancel-${randomUUID()}`)
      .send({});
    expect(cancelled.status).toBe(200);

    const draft = await request(app.getHttpServer())
      .post(`/api/v1/periods/${ctx.periodId}/payment-applications`)
      .set(WEB_HEADERS)
      .set('Cookie', ctx.qs.cookie)
      .send({});
    expect(draft.status).toBe(201);
    const draftId = draft.body.id as string;
    const onDraft = await ownerDecision(ctx.ownerReviewer.cookie, draftId, {
      decision: 'REJECT',
      comment: 'Draft internal',
    });
    expect(onDraft.status).toBe(404);
    const draftPreview = await request(app.getHttpServer())
      .get(`/api/v1/payment-applications/${draftId}/preview`)
      .set('Cookie', ctx.ownerReviewer.cookie);
    expect(draftPreview.status).toBe(404);
    const submitted = await request(app.getHttpServer())
      .post(`/api/v1/payment-applications/${draftId}/submit`)
      .set(WEB_HEADERS)
      .set('Cookie', ctx.qs.cookie)
      .set('Idempotency-Key', `idem-sub-${randomUUID()}`)
      .send({});
    expect(submitted.status).toBe(201);
    const onInternal = await ownerDecision(ctx.ownerReviewer.cookie, draftId, {
      decision: 'REJECT',
      comment: 'Masih internal review',
    });
    expect(onInternal.status).toBe(404);
    const internalPreview = await request(app.getHttpServer())
      .get(`/api/v1/payment-applications/${draftId}/preview`)
      .set('Cookie', ctx.ownerReviewer.cookie);
    expect(internalPreview.status).toBe(404);
  });

  it('exposes earned progress on application lines and a server-computed preview to owners', async () => {
    const ctx = await setupSubmittedApplication();

    const ownerView = await request(app.getHttpServer())
      .get(`/api/v1/payment-applications/${ctx.applicationId}`)
      .set('Cookie', ctx.ownerReviewer.cookie);
    expect(ownerView.status).toBe(200);
    expect(ownerView.body.currentRevision.lines).toEqual([
      expect.objectContaining({
        code: '1.1',
        prevCertifiedCumQty: '20',
        claimedCumQty: '60',
        earnedCumQty: '60',
        earnedCumBp: null,
        earnedCumValue: 600_000_000,
      }),
      expect.objectContaining({
        code: '2.1',
        prevCertifiedCumBp: 1000,
        claimedCumBp: 3000,
        earnedCumQty: null,
        earnedCumBp: 3000,
        earnedCumValue: -30_000_000,
      }),
    ]);

    const preview = await request(app.getHttpServer())
      .get(`/api/v1/payment-applications/${ctx.applicationId}/preview`)
      .set('Cookie', ctx.ownerViewer.cookie);
    expect(preview.status).toBe(200);
    expect(preview.body).toMatchObject({
      applicationId: ctx.applicationId,
      status: 'OWNER_REVIEW',
      isEstimate: true,
      isStale: false,
      staleFlags: [],
      currentWorkValue: 380_000_000,
      advanceRecovery: 76_000_000,
      retentionWithheld: 19_000_000,
      invoiceDpp: 285_000_000,
      ppnAmount: 31_350_000,
      pphAmount: 7_552_500,
      netPayable: 308_797_500,
    });
    expect(preview.body.lines).toHaveLength(2);
    expect(preview.body.lines).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          sovItemId: ctx.quantityItemId,
          code: '1.1',
          previousCertifiedCumValue: 200_000_000,
          claimedCumValue: 600_000_000,
          currentValue: 400_000_000,
        }),
        expect.objectContaining({
          sovItemId: ctx.weightItemId,
          code: '2.1',
          previousCertifiedCumValue: -10_000_000,
          claimedCumValue: -30_000_000,
          currentValue: -20_000_000,
        }),
      ]),
    );

    const reviewerPreview = await request(app.getHttpServer())
      .get(`/api/v1/payment-applications/${ctx.applicationId}/preview`)
      .set('Cookie', ctx.ownerReviewer.cookie);
    expect(reviewerPreview.status).toBe(200);
    for (const cookie of [ctx.ownerNoAccess.cookie, ctx.ownerOtherOrg.cookie]) {
      const hidden = await request(app.getHttpServer())
        .get(`/api/v1/payment-applications/${ctx.applicationId}/preview`)
        .set('Cookie', cookie);
      expect(hidden.status).toBe(404);
    }
    const contractorPreview = await request(app.getHttpServer())
      .get(`/api/v1/payment-applications/${ctx.applicationId}/preview`)
      .set('Cookie', ctx.qs.cookie);
    expect(contractorPreview.status).toBe(200);
    expect(contractorPreview.body.netPayable).toBe(308_797_500);
  });
});
