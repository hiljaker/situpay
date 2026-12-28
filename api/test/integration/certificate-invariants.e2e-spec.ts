import { randomUUID } from 'node:crypto';
import type { NestExpressApplication } from '@nestjs/platform-express';
import request from 'supertest';
import { RateLimitService } from '../../src/platform/http/rate-limit.service';
import { PrismaService } from '../../src/platform/prisma/prisma.service';
import { PasswordService } from '../../src/platform/security/password.service';
import { createTestApp, extractSessionCookie, resetDatabase, WEB_HEADERS } from '../test-app';

type MemberRole = 'QS_ENGINEER' | 'PROJECT_MANAGER' | 'FINANCE_AR';

describe('Certificate concurrency, idempotency & immutability invariants (e2e)', () => {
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

  async function createOwnerReviewer(ownerOrgId: string, projectId: string) {
    const email = `owner-reviewer-${suffix()}@situpay.test`;
    const user = await prisma.user.create({
      data: { email, name: 'Owner Reviewer', passwordHash: await passwords.hash('OwnerDemo123!') },
    });
    await prisma.membership.create({
      data: {
        userId: user.id,
        organizationId: ownerOrgId,
        roles: { create: [{ role: 'OWNER_REVIEWER' }] },
      },
    });
    await prisma.projectOwnerAccess.create({ data: { projectId, userId: user.id } });
    const login = await request(app.getHttpServer())
      .post('/api/v1/auth/login')
      .set(WEB_HEADERS)
      .send({ email, password: 'OwnerDemo123!' });
    expect(login.status).toBe(200);
    return { cookie: extractSessionCookie(login.headers['set-cookie']), userId: user.id };
  }

  async function setupFlow(
    options: { approve?: boolean; adjustments?: Record<string, unknown>[] } = {},
  ) {
    const admin = await registerAdmin('Invariant');
    const qs = await loginAs(admin.orgId, ['QS_ENGINEER']);
    const pm1 = await loginAs(admin.orgId, ['PROJECT_MANAGER']);
    const pm2 = await loginAs(admin.orgId, ['PROJECT_MANAGER']);
    const fin1 = await loginAs(admin.orgId, ['FINANCE_AR']);
    const fin2 = await loginAs(admin.orgId, ['FINANCE_AR']);
    const ownerOrg = await prisma.organization.create({
      data: { type: 'OWNER', name: `PT Owner ${suffix().slice(-4)}` },
    });
    const project = await request(app.getHttpServer())
      .post('/api/v1/projects')
      .set(WEB_HEADERS)
      .set('Cookie', admin.cookie)
      .send({
        code: `PRJ-${suffix().slice(-6)}`,
        name: 'Proyek Invariant',
        ownerOrgId: ownerOrg.id,
      });
    expect(project.status).toBe(201);
    const projectId = project.body.id as string;
    const ownerReviewer = await createOwnerReviewer(ownerOrg.id, projectId);
    const contractNumber = `KTR-INV-${suffix().slice(-6)}`;
    const contract = await request(app.getHttpServer())
      .post(`/api/v1/projects/${projectId}/contracts`)
      .set(WEB_HEADERS)
      .set('Cookie', admin.cookie)
      .send({
        number: contractNumber,
        title: 'Kontrak Invariant',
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
      .set('Cookie', fin1.cookie)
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
      .set('Cookie', pm1.cookie)
      .set('Idempotency-Key', `idem-conf-${randomUUID()}`)
      .send({});
    expect(confirmed.status).toBe(200);
    const draft = await request(app.getHttpServer())
      .post(`/api/v1/periods/${periodId}/payment-applications`)
      .set(WEB_HEADERS)
      .set('Cookie', qs.cookie)
      .send({});
    expect(draft.status).toBe(201);
    const applicationId = draft.body.id as string;
    if (options.adjustments && options.adjustments.length > 0) {
      const updated = await request(app.getHttpServer())
        .put(`/api/v1/payment-applications/${applicationId}/draft`)
        .set(WEB_HEADERS)
        .set('Cookie', qs.cookie)
        .send({ adjustments: options.adjustments });
      expect(updated.status).toBe(200);
    }
    const submitted = await request(app.getHttpServer())
      .post(`/api/v1/payment-applications/${applicationId}/submit`)
      .set(WEB_HEADERS)
      .set('Cookie', qs.cookie)
      .set('Idempotency-Key', `idem-sub-${randomUUID()}`)
      .send({});
    expect(submitted.status).toBe(201);
    const requestId = submitted.body.id as string;
    if (options.approve !== false) {
      const step1 = await decide(pm1.cookie, requestId, 1, { decision: 'APPROVE' });
      expect(step1.status).toBe(200);
      const step2 = await decide(fin1.cookie, requestId, 2, { decision: 'APPROVE' });
      expect(step2.status).toBe(200);
    }
    return {
      admin,
      qs,
      pm1,
      pm2,
      fin1,
      fin2,
      ownerReviewer,
      ownerOrgId: ownerOrg.id,
      projectId,
      contractId,
      contractNumber,
      periodId,
      applicationId,
      requestId,
      quantityItemId: quantityItem.body.id as string,
      weightItemId: weightItem.body.id as string,
    };
  }

  function decide(
    cookie: string,
    requestId: string,
    stepNo: number,
    body: Record<string, unknown>,
    key = `idem-step-${randomUUID()}`,
  ) {
    return request(app.getHttpServer())
      .post(`/api/v1/approvals/${requestId}/steps/${stepNo}/decision`)
      .set(WEB_HEADERS)
      .set('Cookie', cookie)
      .set('Idempotency-Key', key)
      .send(body);
  }

  function certify(
    ctx: {
      ownerReviewer: { cookie: string };
      applicationId: string;
      quantityItemId: string;
      weightItemId: string;
    },
    options: {
      qty?: string;
      bp?: number;
      key?: string;
      comment?: string;
    } = {},
  ) {
    const body: Record<string, unknown> = {
      decision: 'CERTIFY',
      certifiedLines: [
        { sovItemId: ctx.quantityItemId, certifiedCumQty: options.qty ?? '60' },
        { sovItemId: ctx.weightItemId, certifiedCumBp: options.bp ?? 3000 },
      ],
    };
    if (options.comment) {
      body.comment = options.comment;
    }
    return request(app.getHttpServer())
      .post(`/api/v1/payment-applications/${ctx.applicationId}/owner-decision`)
      .set(WEB_HEADERS)
      .set('Cookie', ctx.ownerReviewer.cookie)
      .set('Idempotency-Key', options.key ?? `idem-cert-${randomUUID()}`)
      .send(body);
  }

  it('I-01: parallel CERTIFY on the same application issues exactly one certificate and ledger set', async () => {
    const ctx = await setupFlow();
    const keyA = `idem-cert-${randomUUID()}`;
    const keyB = `idem-cert-${randomUUID()}`;
    const [resA, resB] = await Promise.all([
      certify(ctx, { key: keyA }),
      certify(ctx, { key: keyB }),
    ]);
    const statuses = [resA.status, resB.status].sort((a, b) => a - b);
    expect(statuses).toEqual([200, 409]);
    const winner = resA.status === 200 ? resA : resB;
    const loser = resA.status === 200 ? resB : resA;
    const winnerKey = resA.status === 200 ? keyA : keyB;
    expect(loser.body.error.code).toBe('APPLICATION_NOT_IN_OWNER_REVIEW');
    expect(winner.body).toMatchObject({
      status: 'CERTIFIED',
      certificate: {
        certificateNo: `PC-${ctx.contractNumber}-1`,
        invoiceNo: `INV-${ctx.contractNumber}-1`,
        netPayable: 463_196_250,
      },
    });
    const certificateId = winner.body.certificate.id as string;

    const [
      certificates,
      certificateLines,
      recoveredEntries,
      withheldEntries,
      pcSequence,
      invSequence,
      applicationAudits,
      certificateAudits,
    ] = await Promise.all([
      prisma.paymentCertificate.count({ where: { contractId: ctx.contractId } }),
      prisma.certificateLine.count({ where: { certificateId } }),
      prisma.advanceLedgerEntry.findMany({
        where: { contractId: ctx.contractId, entryType: 'RECOVERED' },
      }),
      prisma.retentionLedgerEntry.findMany({
        where: { contractId: ctx.contractId, entryType: 'WITHHELD' },
      }),
      prisma.numberSequence.findUnique({
        where: { contractId_series: { contractId: ctx.contractId, series: 'PC' } },
      }),
      prisma.numberSequence.findUnique({
        where: { contractId_series: { contractId: ctx.contractId, series: 'INV' } },
      }),
      prisma.auditEvent.count({
        where: {
          entityType: 'PaymentApplication',
          entityId: ctx.applicationId,
          action: 'payment_application.owner_certified',
        },
      }),
      prisma.auditEvent.count({
        where: {
          entityType: 'PaymentCertificate',
          entityId: certificateId,
          action: 'certificate.issued',
        },
      }),
    ]);
    expect(certificates).toBe(1);
    expect(certificateLines).toBe(2);
    expect(recoveredEntries).toHaveLength(1);
    expect(recoveredEntries[0]).toMatchObject({ amount: 114_000_000n, certificateId });
    expect(withheldEntries).toHaveLength(1);
    expect(withheldEntries[0]).toMatchObject({ amount: 28_500_000n, certificateId });
    expect(pcSequence?.nextValue).toBe(2);
    expect(invSequence?.nextValue).toBe(2);
    expect(applicationAudits).toBe(1);
    expect(certificateAudits).toBe(1);

    // Idempotent retry with the winner key returns the same certificate without new side effects.
    const replay = await certify(ctx, { key: winnerKey });
    expect(replay.status).toBe(200);
    expect(replay.body.certificate.id).toBe(certificateId);
    expect(await prisma.paymentCertificate.count({ where: { contractId: ctx.contractId } })).toBe(
      1,
    );
    expect(
      await prisma.advanceLedgerEntry.count({
        where: { contractId: ctx.contractId, entryType: 'RECOVERED' },
      }),
    ).toBe(1);
    expect(
      await prisma.retentionLedgerEntry.count({
        where: { contractId: ctx.contractId, entryType: 'WITHHELD' },
      }),
    ).toBe(1);
    expect(
      await prisma.auditEvent.count({
        where: {
          entityType: 'PaymentApplication',
          entityId: ctx.applicationId,
          action: 'payment_application.owner_certified',
        },
      }),
    ).toBe(1);
  });

  it('I-04: parallel approval decisions on the same step let exactly one actor win', async () => {
    const ctx = await setupFlow({ approve: false });
    const [step1A, step1B] = await Promise.all([
      decide(ctx.pm1.cookie, ctx.requestId, 1, { decision: 'APPROVE' }),
      decide(ctx.pm2.cookie, ctx.requestId, 1, { decision: 'APPROVE' }),
    ]);
    expect([step1A.status, step1B.status].sort((a, b) => a - b)).toEqual([200, 409]);
    const step1Winner = step1A.status === 200 ? step1A : step1B;
    const step1Loser = step1A.status === 200 ? step1B : step1A;
    expect(step1Winner.body).toMatchObject({ status: 'IN_PROGRESS', currentStepNo: 2 });
    expect(step1Loser.body.error.code).toBe('APPROVAL_STALE');

    const requestAfterStep1 = await prisma.approvalRequest.findUniqueOrThrow({
      where: { id: ctx.requestId },
      include: { steps: { orderBy: { stepNo: 'asc' } } },
    });
    expect(requestAfterStep1.steps[0]).toMatchObject({
      status: 'APPROVED',
      decidedByUserId: step1Winner.body.steps[0].decidedByUserId,
    });
    expect(requestAfterStep1.steps[1]).toMatchObject({
      status: 'PENDING',
      decidedByUserId: null,
    });
    expect(
      await prisma.auditEvent.count({
        where: {
          entityType: 'ApprovalRequest',
          entityId: ctx.requestId,
          action: 'approval.step_decided',
        },
      }),
    ).toBe(1);

    const [step2A, step2B] = await Promise.all([
      decide(ctx.fin1.cookie, ctx.requestId, 2, { decision: 'APPROVE' }),
      decide(ctx.fin2.cookie, ctx.requestId, 2, { decision: 'APPROVE' }),
    ]);
    expect([step2A.status, step2B.status].sort((a, b) => a - b)).toEqual([200, 409]);
    const step2Winner = step2A.status === 200 ? step2A : step2B;
    const step2Loser = step2A.status === 200 ? step2B : step2A;
    expect(step2Winner.body).toMatchObject({
      status: 'APPROVED',
      currentStepNo: 2,
      steps: [
        expect.objectContaining({ stepNo: 1, status: 'APPROVED' }),
        expect.objectContaining({ stepNo: 2, status: 'APPROVED' }),
      ],
    });
    expect(step2Loser.body.error.code).toBe('APPROVAL_STALE');
    expect(
      await prisma.auditEvent.count({
        where: {
          entityType: 'ApprovalRequest',
          entityId: ctx.requestId,
          action: 'approval.step_decided',
        },
      }),
    ).toBe(2);

    const application = await prisma.paymentApplication.findUniqueOrThrow({
      where: { id: ctx.applicationId },
    });
    expect(application.status).toBe('OWNER_REVIEW');
  });

  it('I-05: enforces four-eyes when one user holds both PM and Finance roles', async () => {
    const ctx = await setupFlow({ approve: false });
    const dual = await loginAs(ctx.admin.orgId, ['PROJECT_MANAGER', 'FINANCE_AR']);
    const step1 = await decide(dual.cookie, ctx.requestId, 1, { decision: 'APPROVE' });
    expect(step1.status).toBe(200);
    expect(step1.body.currentStepNo).toBe(2);

    const violation = await decide(dual.cookie, ctx.requestId, 2, { decision: 'APPROVE' });
    expect(violation.status).toBe(409);
    expect(violation.body.error.code).toBe('FOUR_EYES_VIOLATION');
    expect(violation.body.error.details).toEqual([
      expect.objectContaining({ reason: 'four_eyes_violation', previousStepNo: 1 }),
    ]);

    const request = await prisma.approvalRequest.findUniqueOrThrow({
      where: { id: ctx.requestId },
      include: { steps: { orderBy: { stepNo: 'asc' } } },
    });
    expect(request.status).toBe('IN_PROGRESS');
    expect(request.currentStepNo).toBe(2);
    expect(request.steps[1]?.status).toBe('PENDING');
    const application = await prisma.paymentApplication.findUniqueOrThrow({
      where: { id: ctx.applicationId },
    });
    expect(application.status).toBe('INTERNAL_REVIEW');
    expect(
      await prisma.auditEvent.count({
        where: {
          entityType: 'ApprovalRequest',
          entityId: ctx.requestId,
          action: 'approval.step_decided',
        },
      }),
    ).toBe(1);
  });

  it('I-09: database partial unique indexes reject duplicate OPEN period, active application and certificate keys', async () => {
    const ctx = await setupFlow();
    await expect(
      prisma.billingPeriod.create({
        data: {
          contractId: ctx.contractId,
          sequence: 99,
          label: 'Duplikat OPEN',
          startDate: new Date('2026-02-01T00:00:00.000Z'),
          endDate: new Date('2026-02-28T00:00:00.000Z'),
          cutoffDate: new Date('2026-02-28T00:00:00.000Z'),
          status: 'OPEN',
        },
      }),
    ).rejects.toMatchObject({ code: 'P2002' });

    await expect(
      prisma.paymentApplication.create({
        data: {
          contractId: ctx.contractId,
          periodId: ctx.periodId,
          number: `PA-DUP-${suffix().slice(-6)}`,
          status: 'DRAFT',
        },
      }),
    ).rejects.toMatchObject({ code: 'P2002' });

    const revision = await prisma.paymentApplicationRevision.findUniqueOrThrow({
      where: {
        id:
          (await prisma.paymentApplication.findUniqueOrThrow({ where: { id: ctx.applicationId } }))
            .currentRevisionId ?? '',
      },
    });
    await prisma.paymentCertificate.create({
      data: {
        contractId: ctx.contractId,
        applicationRevisionId: revision.id,
        certificateNo: 'PC-UNIQ-1',
        invoiceNo: 'INV-UNIQ-1',
        issueDate: new Date('2026-04-01T00:00:00.000Z'),
      },
    });
    await expect(
      prisma.paymentCertificate.create({
        data: {
          contractId: ctx.contractId,
          applicationRevisionId: revision.id,
          certificateNo: 'PC-UNIQ-2',
          invoiceNo: 'INV-UNIQ-2',
          issueDate: new Date('2026-04-01T00:00:00.000Z'),
        },
      }),
    ).rejects.toMatchObject({ code: 'P2002' });
    await expect(
      prisma.paymentCertificate.create({
        data: {
          contractId: ctx.contractId,
          certificateNo: 'PC-UNIQ-1',
          invoiceNo: 'INV-UNIQ-3',
          issueDate: new Date('2026-04-01T00:00:00.000Z'),
        },
      }),
    ).rejects.toMatchObject({ code: 'P2002' });
  });

  it('I-10: database triggers reject UPDATE and DELETE on certificates, certificate lines, ledger entries and audit events', async () => {
    const ctx = await setupFlow();
    const certified = await certify(ctx);
    expect(certified.status).toBe(200);
    const certificateId = certified.body.certificate.id as string;
    const stored = await prisma.paymentCertificate.findUniqueOrThrow({
      where: { id: certificateId },
      include: { lines: true },
    });
    const recovered = await prisma.advanceLedgerEntry.findFirstOrThrow({
      where: { contractId: ctx.contractId, entryType: 'RECOVERED' },
    });
    const withheld = await prisma.retentionLedgerEntry.findFirstOrThrow({
      where: { contractId: ctx.contractId, entryType: 'WITHHELD' },
    });
    const audit = await prisma.auditEvent.findFirstOrThrow({
      where: { entityType: 'PaymentCertificate', entityId: certificateId },
    });
    const lineId = stored.lines[0]?.id ?? '';

    const immutable = /immutable/;
    await expect(
      prisma.paymentCertificate.update({ where: { id: certificateId }, data: { netPayable: 1n } }),
    ).rejects.toThrow(immutable);
    await expect(
      prisma.paymentCertificate.delete({ where: { id: certificateId } }),
    ).rejects.toThrow(immutable);
    await expect(
      prisma.certificateLine.update({ where: { id: lineId }, data: { certifiedCumValue: 1n } }),
    ).rejects.toThrow(immutable);
    await expect(prisma.certificateLine.delete({ where: { id: lineId } })).rejects.toThrow(
      immutable,
    );
    await expect(
      prisma.advanceLedgerEntry.update({ where: { id: recovered.id }, data: { amount: 1n } }),
    ).rejects.toThrow(immutable);
    await expect(prisma.advanceLedgerEntry.delete({ where: { id: recovered.id } })).rejects.toThrow(
      immutable,
    );
    await expect(
      prisma.retentionLedgerEntry.update({ where: { id: withheld.id }, data: { amount: 1n } }),
    ).rejects.toThrow(immutable);
    await expect(
      prisma.retentionLedgerEntry.delete({ where: { id: withheld.id } }),
    ).rejects.toThrow(immutable);

    const appendOnly = /append-only/;
    await expect(
      prisma.auditEvent.update({ where: { id: audit.id }, data: { summary: 'diubah' } }),
    ).rejects.toThrow(appendOnly);
    await expect(prisma.auditEvent.delete({ where: { id: audit.id } })).rejects.toThrow(appendOnly);
  });

  it('rolls back certification when engine guards reject zero or negative net payable', async () => {
    const zeroCtx = await setupFlow({
      adjustments: [
        {
          category: 'PENALTY',
          description: 'Denda membuat net payable nol',
          amount: -463_196_250,
          affectsInvoiceDpp: false,
        },
      ],
    });
    const zeroResult = await certify(zeroCtx);
    expect(zeroResult.status).toBe(409);
    expect(zeroResult.body.error.code).toBe('NET_PAYABLE_ZERO');
    const zeroApplication = await prisma.paymentApplication.findUniqueOrThrow({
      where: { id: zeroCtx.applicationId },
    });
    expect(zeroApplication.status).toBe('OWNER_REVIEW');
    expect(
      await prisma.paymentCertificate.count({ where: { contractId: zeroCtx.contractId } }),
    ).toBe(0);
    expect(
      await prisma.advanceLedgerEntry.count({
        where: { contractId: zeroCtx.contractId, entryType: 'RECOVERED' },
      }),
    ).toBe(0);
    expect(
      await prisma.retentionLedgerEntry.count({ where: { contractId: zeroCtx.contractId } }),
    ).toBe(0);
    expect(
      await prisma.numberSequence.count({
        where: { contractId: zeroCtx.contractId, series: { in: ['PC', 'INV'] } },
      }),
    ).toBe(0);
    expect(
      await prisma.auditEvent.count({
        where: {
          entityType: 'PaymentApplication',
          entityId: zeroCtx.applicationId,
          action: 'payment_application.owner_certified',
        },
      }),
    ).toBe(0);

    const negativeCtx = await setupFlow({
      adjustments: [
        {
          category: 'PENALTY',
          description: 'Denda membuat net payable negatif',
          amount: -463_196_251,
          affectsInvoiceDpp: false,
        },
      ],
    });
    const negativeResult = await certify(negativeCtx);
    expect(negativeResult.status).toBe(409);
    expect(negativeResult.body.error.code).toBe('NET_PAYABLE_NEGATIVE');
    expect(
      await prisma.paymentCertificate.count({ where: { contractId: negativeCtx.contractId } }),
    ).toBe(0);
    expect(
      await prisma.advanceLedgerEntry.count({
        where: { contractId: negativeCtx.contractId, entryType: 'RECOVERED' },
      }),
    ).toBe(0);
    expect(
      await prisma.retentionLedgerEntry.count({ where: { contractId: negativeCtx.contractId } }),
    ).toBe(0);
    expect(
      await prisma.numberSequence.count({
        where: { contractId: negativeCtx.contractId, series: { in: ['PC', 'INV'] } },
      }),
    ).toBe(0);
    const negativeApplication = await prisma.paymentApplication.findUniqueOrThrow({
      where: { id: negativeCtx.applicationId },
    });
    expect(negativeApplication.status).toBe('OWNER_REVIEW');
  });
});
