import { randomUUID } from 'node:crypto';
import type { NestExpressApplication } from '@nestjs/platform-express';
import request from 'supertest';
import { RateLimitService } from '../../src/platform/http/rate-limit.service';
import { PrismaService } from '../../src/platform/prisma/prisma.service';
import { PasswordService } from '../../src/platform/security/password.service';
import { createTestApp, extractSessionCookie, resetDatabase, WEB_HEADERS } from '../test-app';

type MemberRole = 'QS_ENGINEER' | 'PROJECT_MANAGER' | 'FINANCE_AR';

describe('Certificate atomic issuance, API & immutability (e2e)', () => {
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
  const todayGmt7 = () => new Date(Date.now() + 7 * 3600 * 1000).toISOString().slice(0, 10);
  const addDays = (dateOnly: string, days: number) =>
    new Date(new Date(`${dateOnly}T00:00:00.000Z`).getTime() + days * 86400000)
      .toISOString()
      .slice(0, 10);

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

  async function setup() {
    const admin = await registerAdmin('Sertifikat');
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
        name: 'Proyek Sertifikat',
        ownerOrgId: ownerOrg.id,
      });
    expect(project.status).toBe(201);
    const projectId = project.body.id as string;
    const contractNumber = `KTR-CRT-${suffix().slice(-6)}`;
    const contract = await request(app.getHttpServer())
      .post(`/api/v1/projects/${projectId}/contracts`)
      .set(WEB_HEADERS)
      .set('Cookie', admin.cookie)
      .send({
        number: contractNumber,
        title: 'Kontrak Sertifikat',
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
      contractNumber,
      quantityItemId: quantityItem.body.id as string,
      weightItemId: weightItem.body.id as string,
      ownerReviewer,
      ownerViewer,
      ownerNoAccess,
      ownerOtherOrg,
      projectId,
      ownerOrgId: ownerOrg.id,
    };
  }

  async function createPeriod(
    cookie: string,
    contractId: string,
    label: string,
    startDate: string,
    endDate: string,
  ) {
    const response = await request(app.getHttpServer())
      .post(`/api/v1/contracts/${contractId}/periods`)
      .set(WEB_HEADERS)
      .set('Cookie', cookie)
      .send({ label, startDate, endDate });
    expect(response.status).toBe(201);
    return response.body.id as string;
  }

  async function createConfirmedMeasurement(
    ctx: Awaited<ReturnType<typeof setup>>,
    periodId: string,
    cumQty: string,
    cumBp: number,
  ) {
    const measurement = await request(app.getHttpServer())
      .post(`/api/v1/periods/${periodId}/measurements`)
      .set(WEB_HEADERS)
      .set('Cookie', ctx.qs.cookie)
      .send({});
    expect(measurement.status).toBe(201);
    const measurementId = measurement.body.id as string;
    const saved = await request(app.getHttpServer())
      .put(`/api/v1/measurements/${measurementId}/lines`)
      .set(WEB_HEADERS)
      .set('Cookie', ctx.qs.cookie)
      .send({
        lines: [
          { sovItemId: ctx.quantityItemId, cumQty },
          { sovItemId: ctx.weightItemId, cumPercentBp: cumBp },
        ],
      });
    expect(saved.status).toBe(200);
    const confirmed = await request(app.getHttpServer())
      .post(`/api/v1/measurements/${measurementId}/confirm`)
      .set(WEB_HEADERS)
      .set('Cookie', ctx.pm.cookie)
      .set('Idempotency-Key', `idem-conf-${randomUUID()}`)
      .send({});
    expect(confirmed.status).toBe(200);
    return measurementId;
  }

  async function createOwnerReviewApplication(
    ctx: Awaited<ReturnType<typeof setup>>,
    periodId: string,
    adjustments: Record<string, unknown>[] = [],
    claimedQty?: string,
    claimedBp?: number,
  ) {
    const draft = await request(app.getHttpServer())
      .post(`/api/v1/periods/${periodId}/payment-applications`)
      .set(WEB_HEADERS)
      .set('Cookie', ctx.qs.cookie)
      .send({});
    expect(draft.status).toBe(201);
    const applicationId = draft.body.id as string;
    const lines: Record<string, unknown>[] = [];
    if (claimedQty !== undefined) {
      lines.push({ sovItemId: ctx.quantityItemId, claimedCumQty: claimedQty });
    }
    if (claimedBp !== undefined) {
      lines.push({ sovItemId: ctx.weightItemId, claimedCumBp: claimedBp });
    }
    if (lines.length > 0 || adjustments.length > 0) {
      const updated = await request(app.getHttpServer())
        .put(`/api/v1/payment-applications/${applicationId}/draft`)
        .set(WEB_HEADERS)
        .set('Cookie', ctx.qs.cookie)
        .send({
          ...(lines.length > 0 ? { lines } : {}),
          ...(adjustments.length > 0 ? { adjustments } : {}),
        });
      expect(updated.status).toBe(200);
    }
    const submitted = await request(app.getHttpServer())
      .post(`/api/v1/payment-applications/${applicationId}/submit`)
      .set(WEB_HEADERS)
      .set('Cookie', ctx.qs.cookie)
      .set('Idempotency-Key', `idem-sub-${randomUUID()}`)
      .send({});
    expect(submitted.status).toBe(201);
    const requestId = submitted.body.id as string;
    const step1 = await request(app.getHttpServer())
      .post(`/api/v1/approvals/${requestId}/steps/1/decision`)
      .set(WEB_HEADERS)
      .set('Cookie', ctx.pm.cookie)
      .set('Idempotency-Key', `idem-step1-${randomUUID()}`)
      .send({ decision: 'APPROVE' });
    expect(step1.status).toBe(200);
    const step2 = await request(app.getHttpServer())
      .post(`/api/v1/approvals/${requestId}/steps/2/decision`)
      .set(WEB_HEADERS)
      .set('Cookie', ctx.fin.cookie)
      .set('Idempotency-Key', `idem-step2-${randomUUID()}`)
      .send({ decision: 'APPROVE' });
    expect(step2.status).toBe(200);
    return applicationId;
  }

  function certify(
    cookie: string,
    applicationId: string,
    ctx: Awaited<ReturnType<typeof setup>>,
    qty: string,
    bp: number,
    key = `idem-cert-${randomUUID()}`,
    extra: Record<string, unknown> = {},
  ) {
    return request(app.getHttpServer())
      .post(`/api/v1/payment-applications/${applicationId}/owner-decision`)
      .set(WEB_HEADERS)
      .set('Cookie', cookie)
      .set('Idempotency-Key', key)
      .send({
        decision: 'CERTIFY',
        certifiedLines: [
          { sovItemId: ctx.quantityItemId, certifiedCumQty: qty },
          { sovItemId: ctx.weightItemId, certifiedCumBp: bp },
        ],
        ...extra,
      });
  }

  it('issues certificate, lines, ledger postings, audit and exposes read APIs atomically', async () => {
    const ctx = await setup();
    const periodId = await createPeriod(
      ctx.fin.cookie,
      ctx.contractId,
      'Termin 1 — Januari 2026',
      '2026-01-01',
      '2026-01-31',
    );
    await createConfirmedMeasurement(ctx, periodId, '60', 3000);
    const applicationId = await createOwnerReviewApplication(ctx, periodId, [
      {
        category: 'CORRECTION',
        description: 'Koreksi volume opname periode lalu',
        amount: 10_000_000,
        affectsInvoiceDpp: true,
      },
      {
        category: 'PENALTY',
        description: 'Denda keterlambatan lima hari',
        amount: -5_000_000,
        affectsInvoiceDpp: false,
      },
    ]);

    const certifyKey = `idem-cert-${randomUUID()}`;
    const certified = await certify(
      ctx.ownerReviewer.cookie,
      applicationId,
      ctx,
      '60',
      3000,
      certifyKey,
      { comment: 'Disertifikasi sesuai opname bersama' },
    );
    expect(certified.status).toBe(200);
    const issueDate = todayGmt7();
    const dueDate = addDays(issueDate, 30);
    expect(certified.body.certificate).toEqual({
      id: expect.any(String),
      certificateNo: `PC-${ctx.contractNumber}-1`,
      invoiceNo: `INV-${ctx.contractNumber}-1`,
      issueDate,
      dueDate,
      netPayable: 469_031_250,
    });
    const certificateId = certified.body.certificate.id as string;

    const storedCert = await prisma.paymentCertificate.findUniqueOrThrow({
      where: { id: certificateId },
      include: { lines: { include: { sovItem: true } } },
    });
    expect(storedCert).toMatchObject({
      contractId: ctx.contractId,
      applicationId,
      kind: 'PROGRESS',
      certificateNo: `PC-${ctx.contractNumber}-1`,
      invoiceNo: `INV-${ctx.contractNumber}-1`,
      currentWorkValue: 570_000_000n,
      advanceRecovery: 114_000_000n,
      retentionWithheld: 28_500_000n,
      retentionCapBasisContractSum: 900_000_000n,
      retentionCapAmount: 45_000_000n,
      adjustmentsInDpp: 10_000_000n,
      invoiceDpp: 437_500_000n,
      ppnBase: 437_500_000n,
      ppnRateBp: 1200,
      ppnDppFactorNum: 11,
      ppnDppFactorDen: 12,
      ppnAmount: 48_125_000n,
      pphCategory: 'OTHER_SBU',
      pphRateBp: 265,
      pphBase: 437_500_000n,
      pphAmount: 11_593_750n,
      ppnChargedToOwner: 48_125_000n,
      pphDeducted: 11_593_750n,
      adjustmentsPostTax: -5_000_000n,
      netPayable: 469_031_250n,
    });
    expect(storedCert.lines).toHaveLength(2);
    const qtyLine = storedCert.lines.find((line) => line.sovItem.code === '1.1');
    const weightLine = storedCert.lines.find((line) => line.sovItem.code === '2.1');
    expect(qtyLine).toMatchObject({
      prevCertifiedCumQty: expect.anything(),
      prevCertifiedCumValue: 0n,
      certifiedCumQty: expect.anything(),
      certifiedCumValue: 600_000_000n,
      currentValue: 600_000_000n,
    });
    expect(qtyLine?.certifiedCumQty?.toString()).toBe('60');
    expect(weightLine).toMatchObject({
      certifiedCumBp: 3000,
      certifiedCumValue: -30_000_000n,
      currentValue: -30_000_000n,
    });

    const advanceEntries = await prisma.advanceLedgerEntry.findMany({
      where: { contractId: ctx.contractId },
      orderBy: { occurredAt: 'asc' },
    });
    expect(advanceEntries).toHaveLength(2);
    expect(advanceEntries[0]).toMatchObject({ entryType: 'ESTABLISHED', amount: 180_000_000n });
    const recovery = advanceEntries.find((entry) => entry.entryType === 'RECOVERED');
    expect(recovery).toMatchObject({
      amount: 114_000_000n,
      certificateId,
      createdByUserId: ctx.ownerReviewer.userId,
    });
    const retentionEntries = await prisma.retentionLedgerEntry.findMany({
      where: { contractId: ctx.contractId },
    });
    expect(retentionEntries).toHaveLength(1);
    expect(retentionEntries[0]).toMatchObject({
      entryType: 'WITHHELD',
      amount: 28_500_000n,
      certificateId,
    });

    const certificateAudit = await prisma.auditEvent.findFirstOrThrow({
      where: {
        entityType: 'PaymentCertificate',
        entityId: certificateId,
        action: 'certificate.issued',
      },
    });
    expect(certificateAudit.organizationId).toBe(ctx.admin.orgId);
    expect(certificateAudit.actorUserId).toBe(ctx.ownerReviewer.userId);
    expect(certificateAudit.metadata).toMatchObject({
      certificateNo: `PC-${ctx.contractNumber}-1`,
      invoiceNo: `INV-${ctx.contractNumber}-1`,
      netPayable: '469031250',
      ppnRateBp: 1200,
    });

    const replay = await certify(
      ctx.ownerReviewer.cookie,
      applicationId,
      ctx,
      '60',
      3000,
      certifyKey,
      { comment: 'Disertifikasi sesuai opname bersama' },
    );
    expect(replay.status).toBe(200);
    expect(replay.body.certificate.id).toBe(certificateId);
    expect(await prisma.paymentCertificate.count({ where: { contractId: ctx.contractId } })).toBe(
      1,
    );

    const list = await request(app.getHttpServer())
      .get(`/api/v1/contracts/${ctx.contractId}/certificates`)
      .set('Cookie', ctx.fin.cookie);
    expect(list.status).toBe(200);
    expect(list.body).toHaveLength(1);
    expect(list.body[0]).toMatchObject({
      id: certificateId,
      certificateNo: `PC-${ctx.contractNumber}-1`,
      invoiceNo: `INV-${ctx.contractNumber}-1`,
      contractVersionNo: 0,
      kind: 'PROGRESS',
      issueDate,
      dueDate,
      paymentStatus: 'UNPAID',
      paidAmount: 0,
      outstanding: 469_031_250,
      netPayable: 469_031_250,
      ppnRateBp: 1200,
      taxRuleSet: expect.objectContaining({ code: 'ID_2026_V1' }),
      documents: [
        expect.objectContaining({
          documentType: 'PAYMENT_CERTIFICATE',
          documentNumber: `PC-${ctx.contractNumber}-1`,
          revision: 1,
          status: 'PENDING',
          downloadUrl: expect.stringMatching(/^\/api\/v1\/documents\/.+\/download$/),
        }),
        expect.objectContaining({
          documentType: 'INVOICE',
          documentNumber: `INV-${ctx.contractNumber}-1`,
          revision: 1,
          status: 'PENDING',
        }),
      ],
    });
    expect(list.body[0].adjustments).toEqual([
      expect.objectContaining({
        category: 'CORRECTION',
        description: 'Koreksi volume opname periode lalu',
        amount: 10_000_000,
        affectsInvoiceDpp: true,
      }),
      expect.objectContaining({
        category: 'PENALTY',
        description: 'Denda keterlambatan lima hari',
        amount: -5_000_000,
        affectsInvoiceDpp: false,
      }),
    ]);
    expect(list.body[0].lines).toEqual([
      expect.objectContaining({
        code: '1.1',
        prevCertifiedCumQty: '0',
        certifiedCumQty: '60',
        certifiedCumValue: 600_000_000,
        currentValue: 600_000_000,
        note: null,
      }),
      expect.objectContaining({
        code: '2.1',
        prevCertifiedCumBp: 0,
        certifiedCumBp: 3000,
        certifiedCumValue: -30_000_000,
        currentValue: -30_000_000,
      }),
    ]);

    const ownerDetail = await request(app.getHttpServer())
      .get(`/api/v1/certificates/${certificateId}`)
      .set('Cookie', ctx.ownerViewer.cookie);
    expect(ownerDetail.status).toBe(200);
    expect(ownerDetail.body.certificateNo).toBe(`PC-${ctx.contractNumber}-1`);
    for (const cookie of [ctx.ownerNoAccess.cookie, ctx.ownerOtherOrg.cookie]) {
      const hidden = await request(app.getHttpServer())
        .get(`/api/v1/certificates/${certificateId}`)
        .set('Cookie', cookie);
      expect(hidden.status).toBe(404);
    }
    const other = await registerAdmin('SertifikatLain');
    const otherQs = await loginAs(other.orgId, ['QS_ENGINEER']);
    const crossTenant = await request(app.getHttpServer())
      .get(`/api/v1/contracts/${ctx.contractId}/certificates`)
      .set('Cookie', otherQs.cookie);
    expect(crossTenant.status).toBe(404);

    // Immutability triggers (BL-16 / STP-39 I-10).
    await expect(
      prisma.paymentCertificate.update({
        where: { id: certificateId },
        data: { netPayable: 1n },
      }),
    ).rejects.toThrow(/immutable/);
    await expect(
      prisma.paymentCertificate.delete({ where: { id: certificateId } }),
    ).rejects.toThrow(/immutable/);
    await expect(
      prisma.certificateLine.update({
        where: { id: qtyLine?.id ?? '' },
        data: { certifiedCumValue: 1n },
      }),
    ).rejects.toThrow(/immutable/);
    await expect(
      prisma.advanceLedgerEntry.update({
        where: { id: recovery?.id ?? '' },
        data: { amount: 1n },
      }),
    ).rejects.toThrow(/immutable/);
    await expect(
      prisma.retentionLedgerEntry.update({
        where: { id: retentionEntries[0]?.id ?? '' },
        data: { amount: 1n },
      }),
    ).rejects.toThrow(/immutable/);
  });

  it('issues sequential certificates across periods, accumulates ledger caps and updates position', async () => {
    const ctx = await setup();
    const period1 = await createPeriod(
      ctx.fin.cookie,
      ctx.contractId,
      'Termin 1',
      '2026-01-01',
      '2026-01-31',
    );
    await createConfirmedMeasurement(ctx, period1, '60', 3000);
    const app1 = await createOwnerReviewApplication(ctx, period1);
    const cert1 = await certify(ctx.ownerReviewer.cookie, app1, ctx, '60', 3000);
    expect(cert1.status).toBe(200);
    const cert1Id = cert1.body.certificate.id as string;

    const close1 = await request(app.getHttpServer())
      .post(`/api/v1/periods/${period1}/close`)
      .set(WEB_HEADERS)
      .set('Cookie', ctx.fin.cookie)
      .set('Idempotency-Key', `idem-close-${randomUUID()}`)
      .send({ confirm: true });
    expect(close1.status).toBe(200);

    const period2 = await createPeriod(
      ctx.fin.cookie,
      ctx.contractId,
      'Termin 2',
      '2026-02-01',
      '2026-02-28',
    );
    await createConfirmedMeasurement(ctx, period2, '100', 5000);
    const app2 = await createOwnerReviewApplication(ctx, period2);
    const cert2 = await certify(ctx.ownerReviewer.cookie, app2, ctx, '100', 5000);
    expect(cert2.status).toBe(200);
    expect(cert2.body.certificate).toMatchObject({
      certificateNo: `PC-${ctx.contractNumber}-2`,
      invoiceNo: `INV-${ctx.contractNumber}-2`,
      netPayable: 322_341_250,
    });

    const stored2 = await prisma.paymentCertificate.findUniqueOrThrow({
      where: { id: cert2.body.certificate.id as string },
    });
    expect(stored2).toMatchObject({
      previousCertificateId: cert1Id,
      currentWorkValue: 380_000_000n,
      advanceRecovery: 66_000_000n,
      retentionWithheld: 16_500_000n,
      retentionCapAmount: 45_000_000n,
      invoiceDpp: 297_500_000n,
      ppnAmount: 32_725_000n,
      pphAmount: 7_883_750n,
      netPayable: 322_341_250n,
    });
    const entries = await prisma.advanceLedgerEntry.findMany({
      where: { contractId: ctx.contractId },
    });
    expect(
      entries
        .filter((entry) => entry.entryType === 'RECOVERED')
        .reduce((sum, entry) => sum + entry.amount, 0n),
    ).toBe(180_000_000n);
    const withheld = await prisma.retentionLedgerEntry.findMany({
      where: { contractId: ctx.contractId, entryType: 'WITHHELD' },
    });
    expect(withheld.reduce((sum, entry) => sum + entry.amount, 0n)).toBe(45_000_000n);

    const position = await request(app.getHttpServer())
      .get(`/api/v1/contracts/${ctx.contractId}/position`)
      .set('Cookie', ctx.qs.cookie);
    expect(position.status).toBe(200);
    expect(position.body).toMatchObject({
      earnedCum: 950_000_000,
      certifiedCum: 950_000_000,
      unbilledWorkTotal: 0,
      unbilledDeductionTotal: 0,
      overbillingTotal: 0,
      dpRemaining: 0,
      retentionHeld: 45_000_000,
      arOutstanding: 463_196_250 + 322_341_250,
    });
    expect(position.body.items).toEqual([]);

    const certificates = await request(app.getHttpServer())
      .get(`/api/v1/contracts/${ctx.contractId}/certificates`)
      .set('Cookie', ctx.ownerViewer.cookie);
    expect(certificates.status).toBe(200);
    expect(certificates.body).toHaveLength(2);
    expect(certificates.body[0].paymentStatus).toBe('UNPAID');
  });

  it('rolls back the entire certification transaction when an engine guard fails', async () => {
    const ctx = await setup();
    const periodId = await createPeriod(
      ctx.fin.cookie,
      ctx.contractId,
      'Termin 1',
      '2026-01-01',
      '2026-01-31',
    );
    await createConfirmedMeasurement(ctx, periodId, '60', 3000);
    const applicationId = await createOwnerReviewApplication(ctx, periodId, [
      {
        category: 'CORRECTION',
        description: 'Koreksi negatif berlebihan',
        amount: -600_000_000,
        affectsInvoiceDpp: true,
      },
    ]);

    const failed = await certify(ctx.ownerReviewer.cookie, applicationId, ctx, '60', 3000);
    expect(failed.status).toBe(409);
    expect(failed.body.error.code).toBe('INVOICE_DPP_NEGATIVE');

    const application = await prisma.paymentApplication.findUniqueOrThrow({
      where: { id: applicationId },
    });
    expect(application.status).toBe('OWNER_REVIEW');
    expect(await prisma.paymentCertificate.count({ where: { contractId: ctx.contractId } })).toBe(
      0,
    );
    expect(
      await prisma.advanceLedgerEntry.count({
        where: { contractId: ctx.contractId, entryType: 'RECOVERED' },
      }),
    ).toBe(0);
    expect(await prisma.retentionLedgerEntry.count({ where: { contractId: ctx.contractId } })).toBe(
      0,
    );
    expect(
      await prisma.numberSequence.count({ where: { contractId: ctx.contractId, series: 'PC' } }),
    ).toBe(0);
    expect(
      await prisma.numberSequence.count({ where: { contractId: ctx.contractId, series: 'INV' } }),
    ).toBe(0);
  });
  it('exposes the advance ledger with per-certificate recovery history and contractor-only access', async () => {
    const ctx = await setup();
    const ledgerBefore = await request(app.getHttpServer())
      .get(`/api/v1/contracts/${ctx.contractId}/advance-ledger`)
      .set('Cookie', ctx.fin.cookie);
    expect(ledgerBefore.status).toBe(200);
    expect(ledgerBefore.body).toMatchObject({
      contractId: ctx.contractId,
      advanceAmount: 180_000_000,
      advanceRecovered: 0,
      balance: 180_000_000,
      entryCount: 1,
      entries: [
        {
          entryType: 'ESTABLISHED',
          amount: 180_000_000,
          certificateId: null,
          certificateNo: null,
          invoiceNo: null,
          runningBalance: 180_000_000,
        },
      ],
    });
    expect(typeof ledgerBefore.body.entries[0].occurredAt).toBe('string');

    const period1 = await createPeriod(
      ctx.fin.cookie,
      ctx.contractId,
      'Termin 1',
      '2026-01-01',
      '2026-01-31',
    );
    await createConfirmedMeasurement(ctx, period1, '60', 3000);
    const app1 = await createOwnerReviewApplication(ctx, period1);
    const cert1 = await certify(ctx.ownerReviewer.cookie, app1, ctx, '60', 3000);
    expect(cert1.status).toBe(200);
    const cert1Id = cert1.body.certificate.id as string;
    const cert1No = cert1.body.certificate.certificateNo as string;
    const cert1Invoice = cert1.body.certificate.invoiceNo as string;
    const issueDate = todayGmt7();

    const close1 = await request(app.getHttpServer())
      .post(`/api/v1/periods/${period1}/close`)
      .set(WEB_HEADERS)
      .set('Cookie', ctx.fin.cookie)
      .set('Idempotency-Key', `idem-close-${randomUUID()}`)
      .send({ confirm: true });
    expect(close1.status).toBe(200);

    const period2 = await createPeriod(
      ctx.fin.cookie,
      ctx.contractId,
      'Termin 2',
      '2026-02-01',
      '2026-02-28',
    );
    await createConfirmedMeasurement(ctx, period2, '100', 5000);
    const app2 = await createOwnerReviewApplication(ctx, period2);
    const cert2 = await certify(ctx.ownerReviewer.cookie, app2, ctx, '100', 5000);
    expect(cert2.status).toBe(200);

    const ledger = await request(app.getHttpServer())
      .get(`/api/v1/contracts/${ctx.contractId}/advance-ledger`)
      .set('Cookie', ctx.qs.cookie);
    expect(ledger.status).toBe(200);
    expect(ledger.body).toMatchObject({
      contractId: ctx.contractId,
      advanceAmount: 180_000_000,
      advanceRecovered: 180_000_000,
      balance: 0,
      entryCount: 3,
    });
    const entries = ledger.body.entries as {
      entryType: string;
      amount: number;
      runningBalance: number;
    }[];
    expect(entries.map((entry) => [entry.entryType, entry.amount, entry.runningBalance])).toEqual([
      ['ESTABLISHED', 180_000_000, 180_000_000],
      ['RECOVERED', 114_000_000, 66_000_000],
      ['RECOVERED', 66_000_000, 0],
    ]);
    expect(entries[1]).toMatchObject({
      certificateId: cert1Id,
      certificateNo: cert1No,
      invoiceNo: cert1Invoice,
      certificateIssueDate: issueDate,
    });
    expect(entries[2]).toMatchObject({
      certificateId: cert2.body.certificate.id,
      certificateNo: cert2.body.certificate.certificateNo,
      invoiceNo: cert2.body.certificate.invoiceNo,
      certificateIssueDate: issueDate,
    });
    const establishedSum = entries
      .filter((entry) => entry.entryType === 'ESTABLISHED')
      .reduce((sum, entry) => sum + entry.amount, 0);
    const recoveredSum = entries
      .filter((entry) => entry.entryType === 'RECOVERED')
      .reduce((sum, entry) => sum + entry.amount, 0);
    expect(ledger.body.balance).toBe(establishedSum - recoveredSum);
    expect(ledger.body.balance).toBeGreaterThanOrEqual(0);

    const ownerAttempt = await request(app.getHttpServer())
      .get(`/api/v1/contracts/${ctx.contractId}/advance-ledger`)
      .set('Cookie', ctx.ownerViewer.cookie);
    expect(ownerAttempt.status).toBe(403);
    const other = await registerAdmin('LedgerLain');
    const crossTenant = await request(app.getHttpServer())
      .get(`/api/v1/contracts/${ctx.contractId}/advance-ledger`)
      .set('Cookie', other.cookie);
    expect(crossTenant.status).toBe(404);
    const missing = await request(app.getHttpServer())
      .get(`/api/v1/contracts/${randomUUID()}/advance-ledger`)
      .set('Cookie', ctx.qs.cookie);
    expect(missing.status).toBe(404);
  });
  it('issues PHO/FHO retention release certificates with tax, ledger posting, idempotency and access control', async () => {
    const ctx = await setup();
    const periodId = await createPeriod(
      ctx.fin.cookie,
      ctx.contractId,
      'Termin 1',
      '2026-01-01',
      '2026-01-31',
    );
    await createConfirmedMeasurement(ctx, periodId, '60', 3000);
    const applicationId = await createOwnerReviewApplication(ctx, periodId);
    const certified = await certify(ctx.ownerReviewer.cookie, applicationId, ctx, '60', 3000);
    expect(certified.status).toBe(200);
    const progressCertificateId = certified.body.certificate.id as string;
    const progressCertificateNo = certified.body.certificate.certificateNo as string;
    const issueDate = todayGmt7();

    const release = (
      cookie: string,
      body: Record<string, unknown>,
      key: string | null = `idem-rel-${randomUUID()}`,
    ) => {
      const requestBuilder = request(app.getHttpServer())
        .post(`/api/v1/contracts/${ctx.contractId}/retention-releases`)
        .set(WEB_HEADERS)
        .set('Cookie', cookie);
      if (key !== null) {
        requestBuilder.set('Idempotency-Key', key);
      }
      return requestBuilder.send(body);
    };
    const createHandover = (cookie: string, kind: 'PHO' | 'FHO', eventDate: string) =>
      request(app.getHttpServer())
        .post(`/api/v1/contracts/${ctx.contractId}/handover-events`)
        .set(WEB_HEADERS)
        .set('Cookie', cookie)
        .set('Idempotency-Key', `idem-ho-${randomUUID()}`)
        .send({ kind, eventDate });
    const confirmHandover = (eventId: string) =>
      request(app.getHttpServer())
        .post(`/api/v1/handover-events/${eventId}/owner-decision`)
        .set(WEB_HEADERS)
        .set('Cookie', ctx.ownerReviewer.cookie)
        .set('Idempotency-Key', `idem-hod-${randomUUID()}`)
        .send({ decision: 'APPROVE' });

    const beforeEvent = await release(ctx.fin.cookie, { milestone: 'PHO' });
    expect(beforeEvent.status).toBe(409);
    expect(beforeEvent.body.error.code).toBe('RELEASE_NOT_ELIGIBLE');

    const pmAttempt = await release(ctx.pm.cookie, { milestone: 'PHO' });
    expect(pmAttempt.status).toBe(403);
    const ownerAttempt = await release(ctx.ownerReviewer.cookie, { milestone: 'PHO' });
    expect(ownerAttempt.status).toBe(403);
    const missingKey = await release(ctx.fin.cookie, { milestone: 'PHO' }, null);
    expect(missingKey.status).toBe(400);
    expect(missingKey.body.error.code).toBe('IDEMPOTENCY_KEY_REQUIRED');
    const invalidMilestone = await release(ctx.fin.cookie, { milestone: 'FHO' });
    expect(invalidMilestone.status).toBe(409);
    expect(invalidMilestone.body.error.code).toBe('RELEASE_NOT_ELIGIBLE');

    const ledgerBefore = await request(app.getHttpServer())
      .get(`/api/v1/contracts/${ctx.contractId}/retention-ledger`)
      .set('Cookie', ctx.qs.cookie);
    expect(ledgerBefore.status).toBe(200);
    expect(ledgerBefore.body).toMatchObject({
      contractId: ctx.contractId,
      retentionRateBp: 500,
      capPercentBp: 500,
      capBasisContractSum: 900_000_000,
      capAmount: 45_000_000,
      withheldTotal: 28_500_000,
      releasedTotal: 0,
      heldBalance: 28_500_000,
      remainingCap: 16_500_000,
      entryCount: 1,
      entries: [
        {
          entryType: 'WITHHELD',
          amount: 28_500_000,
          certificateId: progressCertificateId,
          certificateNo: progressCertificateNo,
          certificateKind: 'PROGRESS',
          releaseMilestone: null,
          runningBalance: 28_500_000,
        },
      ],
    });

    const phoEvent = await createHandover(ctx.pm.cookie, 'PHO', '2026-12-01');
    expect(phoEvent.status).toBe(201);
    const pendingRelease = await release(ctx.fin.cookie, { milestone: 'PHO' });
    expect(pendingRelease.status).toBe(409);
    expect(pendingRelease.body.error.code).toBe('RELEASE_NOT_ELIGIBLE');
    const confirmedPho = await confirmHandover(phoEvent.body.id as string);
    expect(confirmedPho.status).toBe(200);
    expect(confirmedPho.body.status).toBe('CONFIRMED');

    const phoKey = `idem-rel-${randomUUID()}`;
    const phoRelease = await release(ctx.fin.cookie, { milestone: 'PHO' }, phoKey);
    expect(phoRelease.status).toBe(201);
    expect(phoRelease.body).toMatchObject({
      kind: 'RETENTION_RELEASE',
      releaseMilestone: 'PHO',
      releaseAmount: 14_250_000,
      certificateNo: `PC-${ctx.contractNumber}-2`,
      invoiceNo: `INV-${ctx.contractNumber}-2`,
      previousCertificateId: progressCertificateId,
      issueDate,
      dueDate: addDays(issueDate, 30),
      currentWorkValue: 0,
      advanceRecovery: 0,
      retentionWithheld: 0,
      adjustmentsInDpp: 0,
      invoiceDpp: 14_250_000,
      ppnBase: 14_250_000,
      ppnAmount: 1_567_500,
      ppnChargedToOwner: 1_567_500,
      pphBase: 14_250_000,
      pphAmount: 377_625,
      pphDeducted: 377_625,
      adjustmentsPostTax: 0,
      netPayable: 15_439_875,
      retentionCapBasisContractSum: 900_000_000,
      retentionCapAmount: 45_000_000,
      certifiedByUserId: null,
      issuedByUserId: ctx.fin.userId,
      lines: [],
      documents: [
        expect.objectContaining({
          documentType: 'RETENTION_RELEASE_CERTIFICATE',
          documentNumber: `PC-${ctx.contractNumber}-2`,
          revision: 1,
          status: 'PENDING',
        }),
        expect.objectContaining({
          documentType: 'RETENTION_RELEASE_INVOICE',
          documentNumber: `INV-${ctx.contractNumber}-2`,
          revision: 1,
          status: 'PENDING',
        }),
      ],
      taxRuleSet: expect.objectContaining({ code: 'ID_2026_V1' }),
    });
    const phoCertificateId = phoRelease.body.id as string;
    const storedPho = await prisma.paymentCertificate.findUniqueOrThrow({
      where: { id: phoCertificateId },
    });
    expect(storedPho).toMatchObject({
      kind: 'RETENTION_RELEASE',
      releaseMilestone: 'PHO',
      releaseAmount: 14_250_000n,
      invoiceDpp: 14_250_000n,
      netPayable: 15_439_875n,
      previousCertificateId: progressCertificateId,
    });

    const replayPho = await release(ctx.fin.cookie, { milestone: 'PHO' }, phoKey);
    expect(replayPho.status).toBe(201);
    expect(replayPho.body.id).toBe(phoCertificateId);
    const duplicatePho = await release(ctx.fin.cookie, { milestone: 'PHO' });
    expect(duplicatePho.status).toBe(409);
    expect(duplicatePho.body.error.code).toBe('RELEASE_ALREADY_ISSUED');
    expect(
      await prisma.paymentCertificate.count({
        where: { contractId: ctx.contractId, kind: 'RETENTION_RELEASE' },
      }),
    ).toBe(1);

    const releaseAudit = await prisma.auditEvent.findFirstOrThrow({
      where: {
        entityType: 'PaymentCertificate',
        entityId: phoCertificateId,
        action: 'certificate.issued',
      },
    });
    expect(releaseAudit.actorUserId).toBe(ctx.fin.userId);
    expect(releaseAudit.metadata).toMatchObject({
      kind: 'RETENTION_RELEASE',
      milestone: 'PHO',
      releaseAmount: '14250000',
      netPayable: '15439875',
    });

    const certificatesList = await request(app.getHttpServer())
      .get(`/api/v1/contracts/${ctx.contractId}/certificates`)
      .set('Cookie', ctx.qs.cookie);
    expect(certificatesList.status).toBe(200);
    expect(certificatesList.body).toHaveLength(2);
    expect(certificatesList.body[1]).toMatchObject({
      id: phoCertificateId,
      kind: 'RETENTION_RELEASE',
      releaseMilestone: 'PHO',
      releaseAmount: 14_250_000,
      paymentStatus: 'UNPAID',
    });
    const ownerCertificates = await request(app.getHttpServer())
      .get(`/api/v1/contracts/${ctx.contractId}/certificates`)
      .set('Cookie', ctx.ownerViewer.cookie);
    expect(ownerCertificates.status).toBe(200);
    expect(ownerCertificates.body).toHaveLength(2);

    const ledgerAfterPho = await request(app.getHttpServer())
      .get(`/api/v1/contracts/${ctx.contractId}/retention-ledger`)
      .set('Cookie', ctx.qs.cookie);
    expect(ledgerAfterPho.status).toBe(200);
    expect(ledgerAfterPho.body).toMatchObject({
      withheldTotal: 28_500_000,
      releasedTotal: 14_250_000,
      heldBalance: 14_250_000,
      entryCount: 2,
    });
    expect(ledgerAfterPho.body.entries[1]).toMatchObject({
      entryType: 'RELEASED',
      amount: 14_250_000,
      certificateId: phoCertificateId,
      certificateNo: `PC-${ctx.contractNumber}-2`,
      certificateKind: 'RETENTION_RELEASE',
      releaseMilestone: 'PHO',
      runningBalance: 14_250_000,
    });

    const fhoEvent = await createHandover(ctx.fin.cookie, 'FHO', '2026-12-10');
    expect(fhoEvent.status).toBe(201);
    const confirmedFho = await confirmHandover(fhoEvent.body.id as string);
    expect(confirmedFho.status).toBe(200);
    expect(confirmedFho.body.status).toBe('CONFIRMED');

    const fhoKey = `idem-rel-${randomUUID()}`;
    const fhoRelease = await release(ctx.fin.cookie, { milestone: 'FHO' }, fhoKey);
    expect(fhoRelease.status).toBe(201);
    expect(fhoRelease.body).toMatchObject({
      kind: 'RETENTION_RELEASE',
      releaseMilestone: 'FHO',
      releaseAmount: 14_250_000,
      certificateNo: `PC-${ctx.contractNumber}-3`,
      invoiceNo: `INV-${ctx.contractNumber}-3`,
      previousCertificateId: phoCertificateId,
      invoiceDpp: 14_250_000,
      ppnAmount: 1_567_500,
      pphAmount: 377_625,
      netPayable: 15_439_875,
    });
    const replayFho = await release(ctx.fin.cookie, { milestone: 'FHO' }, fhoKey);
    expect(replayFho.status).toBe(201);
    expect(replayFho.body.id).toBe(fhoRelease.body.id);
    const duplicateFho = await release(ctx.fin.cookie, { milestone: 'FHO' });
    expect(duplicateFho.status).toBe(409);
    expect(duplicateFho.body.error.code).toBe('RELEASE_ALREADY_ISSUED');

    const ledgerFinal = await request(app.getHttpServer())
      .get(`/api/v1/contracts/${ctx.contractId}/retention-ledger`)
      .set('Cookie', ctx.fin.cookie);
    expect(ledgerFinal.status).toBe(200);
    expect(ledgerFinal.body).toMatchObject({
      withheldTotal: 28_500_000,
      releasedTotal: 28_500_000,
      heldBalance: 0,
      remainingCap: 16_500_000,
      entryCount: 3,
    });
    expect(ledgerFinal.body.entries[2]).toMatchObject({
      entryType: 'RELEASED',
      amount: 14_250_000,
      certificateId: fhoRelease.body.id,
      certificateKind: 'RETENTION_RELEASE',
      releaseMilestone: 'FHO',
      runningBalance: 0,
    });

    const ownerLedger = await request(app.getHttpServer())
      .get(`/api/v1/contracts/${ctx.contractId}/retention-ledger`)
      .set('Cookie', ctx.ownerViewer.cookie);
    expect(ownerLedger.status).toBe(403);
    const other = await registerAdmin('RetensiLain');
    const crossTenant = await request(app.getHttpServer())
      .get(`/api/v1/contracts/${ctx.contractId}/retention-ledger`)
      .set('Cookie', other.cookie);
    expect(crossTenant.status).toBe(404);
  });

  it('supports FHO-first release, rejects PHO afterward with NOTHING_TO_RELEASE and enforces DB unique per milestone', async () => {
    const ctx = await setup();
    const periodId = await createPeriod(
      ctx.fin.cookie,
      ctx.contractId,
      'Termin 1',
      '2026-01-01',
      '2026-01-31',
    );
    await createConfirmedMeasurement(ctx, periodId, '60', 3000);
    const applicationId = await createOwnerReviewApplication(ctx, periodId);
    const certified = await certify(ctx.ownerReviewer.cookie, applicationId, ctx, '60', 3000);
    expect(certified.status).toBe(200);
    const issueDate = todayGmt7();

    const createHandover = (kind: 'PHO' | 'FHO', eventDate: string) =>
      request(app.getHttpServer())
        .post(`/api/v1/contracts/${ctx.contractId}/handover-events`)
        .set(WEB_HEADERS)
        .set('Cookie', ctx.pm.cookie)
        .set('Idempotency-Key', `idem-ho-${randomUUID()}`)
        .send({ kind, eventDate });
    const decideHandover = (eventId: string, body: Record<string, unknown>) =>
      request(app.getHttpServer())
        .post(`/api/v1/handover-events/${eventId}/owner-decision`)
        .set(WEB_HEADERS)
        .set('Cookie', ctx.ownerReviewer.cookie)
        .set('Idempotency-Key', `idem-hod-${randomUUID()}`)
        .send(body);
    const release = (milestone: 'PHO' | 'FHO') =>
      request(app.getHttpServer())
        .post(`/api/v1/contracts/${ctx.contractId}/retention-releases`)
        .set(WEB_HEADERS)
        .set('Cookie', ctx.fin.cookie)
        .set('Idempotency-Key', `idem-rel-${randomUUID()}`)
        .send({ milestone });

    const rejectedEvent = await createHandover('PHO', '2026-12-01');
    expect(rejectedEvent.status).toBe(201);
    const rejected = await decideHandover(rejectedEvent.body.id as string, {
      decision: 'REJECT',
      comment: 'Belum sesuai BA',
    });
    expect(rejected.status).toBe(200);
    const rejectedRelease = await release('PHO');
    expect(rejectedRelease.status).toBe(409);
    expect(rejectedRelease.body.error.code).toBe('RELEASE_NOT_ELIGIBLE');

    const phoEvent = await createHandover('PHO', '2026-12-05');
    expect(phoEvent.status).toBe(201);
    const fhoEvent = await createHandover('FHO', '2026-12-10');
    expect(fhoEvent.status).toBe(201);
    expect((await decideHandover(phoEvent.body.id as string, { decision: 'APPROVE' })).status).toBe(
      200,
    );
    expect((await decideHandover(fhoEvent.body.id as string, { decision: 'APPROVE' })).status).toBe(
      200,
    );

    const fhoRelease = await release('FHO');
    expect(fhoRelease.status).toBe(201);
    expect(fhoRelease.body).toMatchObject({
      kind: 'RETENTION_RELEASE',
      releaseMilestone: 'FHO',
      releaseAmount: 28_500_000,
      invoiceDpp: 28_500_000,
      ppnBase: 28_500_000,
      ppnAmount: 3_135_000,
      pphAmount: 755_250,
      netPayable: 30_879_750,
      certificateNo: `PC-${ctx.contractNumber}-2`,
      issueDate,
    });
    const phoAfterFho = await release('PHO');
    expect(phoAfterFho.status).toBe(409);
    expect(phoAfterFho.body.error.code).toBe('NOTHING_TO_RELEASE');

    const ledger = await request(app.getHttpServer())
      .get(`/api/v1/contracts/${ctx.contractId}/retention-ledger`)
      .set('Cookie', ctx.qs.cookie);
    expect(ledger.status).toBe(200);
    expect(ledger.body).toMatchObject({
      withheldTotal: 28_500_000,
      releasedTotal: 28_500_000,
      heldBalance: 0,
      entryCount: 2,
    });
    expect(ledger.body.entries[1]).toMatchObject({
      entryType: 'RELEASED',
      amount: 28_500_000,
      releaseMilestone: 'FHO',
      runningBalance: 0,
    });

    await expect(
      prisma.paymentCertificate.create({
        data: {
          contractId: ctx.contractId,
          kind: 'RETENTION_RELEASE',
          releaseMilestone: 'FHO',
          releaseAmount: 1n,
          certificateNo: 'PC-DUP-RELEASE',
          invoiceNo: 'INV-DUP-RELEASE',
          issueDate: new Date('2026-04-01T00:00:00.000Z'),
        },
      }),
    ).rejects.toMatchObject({ code: 'P2002' });
  });
});
