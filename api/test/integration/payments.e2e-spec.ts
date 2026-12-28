import { randomUUID } from 'node:crypto';
import type { NestExpressApplication } from '@nestjs/platform-express';
import request from 'supertest';
import { RateLimitService } from '../../src/platform/http/rate-limit.service';
import { PrismaService } from '../../src/platform/prisma/prisma.service';
import { PasswordService } from '../../src/platform/security/password.service';
import { createTestApp, extractSessionCookie, resetDatabase, WEB_HEADERS } from '../test-app';

type MemberRole = 'QS_ENGINEER' | 'PROJECT_MANAGER' | 'FINANCE_AR';

describe('Payments, allocations, reversals & void (e2e)', () => {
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

  async function setupWithCertificates() {
    const admin = await registerAdmin('Pembayaran');
    const qs = await loginAs(admin.orgId, ['QS_ENGINEER']);
    const pm = await loginAs(admin.orgId, ['PROJECT_MANAGER']);
    const fin = await loginAs(admin.orgId, ['FINANCE_AR']);
    const ownerOrg = await prisma.organization.create({
      data: { type: 'OWNER', name: `PT Owner Bayar ${suffix().slice(-4)}` },
    });
    const project = await request(app.getHttpServer())
      .post('/api/v1/projects')
      .set(WEB_HEADERS)
      .set('Cookie', admin.cookie)
      .send({
        code: `PRJ-${suffix().slice(-6)}`,
        name: 'Proyek Pembayaran',
        ownerOrgId: ownerOrg.id,
      });
    expect(project.status).toBe(201);
    const projectId = project.body.id as string;
    const ownerReviewer = await createOwnerReviewer(ownerOrg.id, projectId);
    const contractNumber = `KTR-PAY-${suffix().slice(-6)}`;
    const contract = await request(app.getHttpServer())
      .post(`/api/v1/projects/${projectId}/contracts`)
      .set(WEB_HEADERS)
      .set('Cookie', admin.cookie)
      .send({
        number: contractNumber,
        title: 'Kontrak Pembayaran',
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

    const certifyPeriod = async (
      label: string,
      startDate: string,
      endDate: string,
      cumQty: string,
      cumBp: number,
    ) => {
      const period = await request(app.getHttpServer())
        .post(`/api/v1/contracts/${contractId}/periods`)
        .set(WEB_HEADERS)
        .set('Cookie', fin.cookie)
        .send({ label, startDate, endDate });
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
            { sovItemId: quantityItem.body.id as string, cumQty },
            { sovItemId: weightItem.body.id as string, cumPercentBp: cumBp },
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
      const draft = await request(app.getHttpServer())
        .post(`/api/v1/periods/${periodId}/payment-applications`)
        .set(WEB_HEADERS)
        .set('Cookie', qs.cookie)
        .send({});
      expect(draft.status).toBe(201);
      const submitted = await request(app.getHttpServer())
        .post(`/api/v1/payment-applications/${draft.body.id as string}/submit`)
        .set(WEB_HEADERS)
        .set('Cookie', qs.cookie)
        .set('Idempotency-Key', `idem-sub-${randomUUID()}`)
        .send({});
      expect(submitted.status).toBe(201);
      const step1 = await request(app.getHttpServer())
        .post(`/api/v1/approvals/${submitted.body.id as string}/steps/1/decision`)
        .set(WEB_HEADERS)
        .set('Cookie', pm.cookie)
        .set('Idempotency-Key', `idem-step1-${randomUUID()}`)
        .send({ decision: 'APPROVE' });
      expect(step1.status).toBe(200);
      const step2 = await request(app.getHttpServer())
        .post(`/api/v1/approvals/${submitted.body.id as string}/steps/2/decision`)
        .set(WEB_HEADERS)
        .set('Cookie', fin.cookie)
        .set('Idempotency-Key', `idem-step2-${randomUUID()}`)
        .send({ decision: 'APPROVE' });
      expect(step2.status).toBe(200);
      const certified = await request(app.getHttpServer())
        .post(`/api/v1/payment-applications/${draft.body.id as string}/owner-decision`)
        .set(WEB_HEADERS)
        .set('Cookie', ownerReviewer.cookie)
        .set('Idempotency-Key', `idem-cert-${randomUUID()}`)
        .send({
          decision: 'CERTIFY',
          certifiedLines: [
            { sovItemId: quantityItem.body.id as string, certifiedCumQty: cumQty },
            { sovItemId: weightItem.body.id as string, certifiedCumBp: cumBp },
          ],
        });
      expect(certified.status).toBe(200);
      return {
        periodId,
        certificate: certified.body.certificate as {
          id: string;
          certificateNo: string;
          invoiceNo: string;
          netPayable: number;
        },
      };
    };

    const first = await certifyPeriod('Termin 1', '2026-01-01', '2026-01-31', '60', 3000);
    const close1 = await request(app.getHttpServer())
      .post(`/api/v1/periods/${first.periodId}/close`)
      .set(WEB_HEADERS)
      .set('Cookie', fin.cookie)
      .set('Idempotency-Key', `idem-close-${randomUUID()}`)
      .send({ confirm: true });
    expect(close1.status).toBe(200);
    const second = await certifyPeriod('Termin 2', '2026-02-01', '2026-02-28', '100', 5000);

    return {
      admin,
      qs,
      pm,
      fin,
      ownerReviewer,
      projectId,
      contractId,
      contractNumber,
      certificate1: first.certificate,
      certificate2: second.certificate,
    };
  }

  function createPayment(
    ctx: { contractId: string; fin: { cookie: string } },
    body: Record<string, unknown>,
    key = `idem-pay-${randomUUID()}`,
  ) {
    return request(app.getHttpServer())
      .post(`/api/v1/contracts/${ctx.contractId}/payments`)
      .set(WEB_HEADERS)
      .set('Cookie', ctx.fin.cookie)
      .set('Idempotency-Key', key)
      .send(body);
  }

  const paymentBody = (overrides: Record<string, unknown> = {}) => ({
    amount: 500_000_000,
    paidAt: '2026-12-20',
    reference: 'TRF-001',
    method: 'BANK_TRANSFER',
    note: 'Transfer bank',
    ...overrides,
  });

  function allocate(
    cookie: string,
    paymentId: string,
    allocations: Record<string, unknown>[],
    key = `idem-alloc-${randomUUID()}`,
  ) {
    return request(app.getHttpServer())
      .post(`/api/v1/payments/${paymentId}/allocations`)
      .set(WEB_HEADERS)
      .set('Cookie', cookie)
      .set('Idempotency-Key', key)
      .send({ allocations });
  }

  function reverse(
    cookie: string,
    allocationId: string,
    body: Record<string, unknown>,
    key = `idem-rev-${randomUUID()}`,
  ) {
    return request(app.getHttpServer())
      .post(`/api/v1/payment-allocations/${allocationId}/reverse`)
      .set(WEB_HEADERS)
      .set('Cookie', cookie)
      .set('Idempotency-Key', key)
      .send(body);
  }

  function voidPayment(cookie: string, paymentId: string, key = `idem-void-${randomUUID()}`) {
    return request(app.getHttpServer())
      .post(`/api/v1/payments/${paymentId}/void`)
      .set(WEB_HEADERS)
      .set('Cookie', cookie)
      .set('Idempotency-Key', key)
      .send({});
  }

  function getCertificate(cookie: string, certificateId: string) {
    return request(app.getHttpServer())
      .get(`/api/v1/certificates/${certificateId}`)
      .set('Cookie', cookie);
  }

  it('records payments with validation, idempotency, listing and contractor-only access', async () => {
    const ctx = await setupWithCertificates();
    const forbidden = await request(app.getHttpServer())
      .post(`/api/v1/contracts/${ctx.contractId}/payments`)
      .set(WEB_HEADERS)
      .set('Cookie', ctx.qs.cookie)
      .set('Idempotency-Key', `idem-pay-${randomUUID()}`)
      .send(paymentBody());
    expect(forbidden.status).toBe(403);
    const ownerForbidden = await request(app.getHttpServer())
      .post(`/api/v1/contracts/${ctx.contractId}/payments`)
      .set(WEB_HEADERS)
      .set('Cookie', ctx.ownerReviewer.cookie)
      .set('Idempotency-Key', `idem-pay-${randomUUID()}`)
      .send(paymentBody());
    expect(ownerForbidden.status).toBe(403);
    const missingKey = await request(app.getHttpServer())
      .post(`/api/v1/contracts/${ctx.contractId}/payments`)
      .set(WEB_HEADERS)
      .set('Cookie', ctx.fin.cookie)
      .send(paymentBody());
    expect(missingKey.status).toBe(400);
    expect(missingKey.body.error.code).toBe('IDEMPOTENCY_KEY_REQUIRED');

    const zeroAmount = await createPayment(ctx, paymentBody({ amount: 0 }));
    expect(zeroAmount.status).toBe(400);
    const invalidDate = await createPayment(ctx, paymentBody({ paidAt: '2026-02-30' }));
    expect(invalidDate.status).toBe(400);
    const blankReference = await createPayment(ctx, paymentBody({ reference: '   ' }));
    expect(blankReference.status).toBe(400);
    expect(blankReference.body.error.details).toEqual([
      expect.objectContaining({ field: 'reference', reason: 'required' }),
    ]);
    const invalidMethod = await createPayment(ctx, paymentBody({ method: 'CRYPTO' }));
    expect(invalidMethod.status).toBe(400);
    const longNote = await createPayment(ctx, paymentBody({ note: 'x'.repeat(501) }));
    expect(longNote.status).toBe(400);

    const key = `idem-pay-${randomUUID()}`;
    const created = await createPayment(ctx, paymentBody(), key);
    expect(created.status).toBe(201);
    expect(created.body).toMatchObject({
      contractId: ctx.contractId,
      amount: 500_000_000,
      paidAt: '2026-12-20',
      reference: 'TRF-001',
      method: 'BANK_TRANSFER',
      note: 'Transfer bank',
      status: 'ACTIVE',
      recordedByUserId: ctx.fin.userId,
      allocatedAmount: 0,
      unallocatedCredit: 500_000_000,
      allocations: [],
    });
    const paymentId = created.body.id as string;
    const replay = await createPayment(ctx, paymentBody(), key);
    expect(replay.status).toBe(201);
    expect(replay.body.id).toBe(paymentId);
    expect(await prisma.payment.count({ where: { contractId: ctx.contractId } })).toBe(1);

    const recordAudit = await prisma.auditEvent.findFirstOrThrow({
      where: { entityType: 'Payment', entityId: paymentId, action: 'payment.recorded' },
    });
    expect(recordAudit.organizationId).toBe(ctx.admin.orgId);
    expect(recordAudit.actorUserId).toBe(ctx.fin.userId);
    expect(recordAudit.metadata).toMatchObject({
      contractId: ctx.contractId,
      amount: '500000000',
      reference: 'TRF-001',
    });

    const list = await request(app.getHttpServer())
      .get(`/api/v1/contracts/${ctx.contractId}/payments`)
      .set('Cookie', ctx.qs.cookie);
    expect(list.status).toBe(200);
    expect(list.body).toHaveLength(1);
    expect(list.body[0].id).toBe(paymentId);
    const detail = await request(app.getHttpServer())
      .get(`/api/v1/payments/${paymentId}`)
      .set('Cookie', ctx.qs.cookie);
    expect(detail.status).toBe(200);
    expect(detail.body.reference).toBe('TRF-001');

    const other = await registerAdmin('PembayaranLain');
    const hiddenList = await request(app.getHttpServer())
      .get(`/api/v1/contracts/${ctx.contractId}/payments`)
      .set('Cookie', other.cookie);
    expect(hiddenList.status).toBe(404);
    const hiddenDetail = await request(app.getHttpServer())
      .get(`/api/v1/payments/${paymentId}`)
      .set('Cookie', other.cookie);
    expect(hiddenDetail.status).toBe(404);
    const ownerList = await request(app.getHttpServer())
      .get(`/api/v1/contracts/${ctx.contractId}/payments`)
      .set('Cookie', ctx.ownerReviewer.cookie);
    expect(ownerList.status).toBe(403);
  });

  it('allocates payments partially across certificates, enforces OVER_ALLOCATION and derives certificate payment status', async () => {
    const ctx = await setupWithCertificates();
    const cert1 = ctx.certificate1;
    const cert2 = ctx.certificate2;
    expect(cert1.netPayable).toBe(463_196_250);
    expect(cert2.netPayable).toBe(322_341_250);

    const payment1 = (await createPayment(ctx, paymentBody())).body as { id: string };
    const payment2 = (
      await createPayment(ctx, paymentBody({ amount: 200_000_000, reference: 'TRF-002' }))
    ).body as { id: string };

    const pmForbidden = await allocate(ctx.pm.cookie, payment1.id, [
      { certificateId: cert1.id, amount: 1_000_000 },
    ]);
    expect(pmForbidden.status).toBe(403);
    const missingKey = await request(app.getHttpServer())
      .post(`/api/v1/payments/${payment1.id}/allocations`)
      .set(WEB_HEADERS)
      .set('Cookie', ctx.fin.cookie)
      .send({ allocations: [{ certificateId: cert1.id, amount: 1_000_000 }] });
    expect(missingKey.status).toBe(400);
    const duplicate = await allocate(ctx.fin.cookie, payment1.id, [
      { certificateId: cert1.id, amount: 1_000_000 },
      { certificateId: cert1.id, amount: 2_000_000 },
    ]);
    expect(duplicate.status).toBe(400);
    expect(duplicate.body.error.details).toEqual([
      expect.objectContaining({ field: 'allocations', reason: 'duplicate_certificate' }),
    ]);
    const unknownCertificate = await allocate(ctx.fin.cookie, payment1.id, [
      { certificateId: randomUUID(), amount: 1_000_000 },
    ]);
    expect(unknownCertificate.status).toBe(404);
    const zeroAllocation = await allocate(ctx.fin.cookie, payment1.id, [
      { certificateId: cert1.id, amount: 0 },
    ]);
    expect(zeroAllocation.status).toBe(400);

    const allocKey = `idem-alloc-${randomUUID()}`;
    const firstAlloc = await allocate(
      ctx.fin.cookie,
      payment1.id,
      [
        { certificateId: cert1.id, amount: 300_000_000 },
        { certificateId: cert2.id, amount: 150_000_000 },
      ],
      allocKey,
    );
    expect(firstAlloc.status).toBe(201);
    expect(firstAlloc.body).toMatchObject({
      allocatedAmount: 450_000_000,
      unallocatedCredit: 50_000_000,
    });
    expect(firstAlloc.body.allocations).toHaveLength(2);
    expect(firstAlloc.body.allocations).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          certificateId: cert1.id,
          certificateNo: cert1.certificateNo,
          direction: 'ALLOCATE',
          amount: 300_000_000,
          reversesAllocationId: null,
        }),
        expect.objectContaining({
          certificateId: cert2.id,
          certificateNo: cert2.certificateNo,
          direction: 'ALLOCATE',
          amount: 150_000_000,
        }),
      ]),
    );
    const replay = await allocate(
      ctx.fin.cookie,
      payment1.id,
      [
        { certificateId: cert1.id, amount: 300_000_000 },
        { certificateId: cert2.id, amount: 150_000_000 },
      ],
      allocKey,
    );
    expect(replay.status).toBe(201);
    expect(replay.body.allocatedAmount).toBe(450_000_000);
    expect(await prisma.paymentAllocation.count({ where: { paymentId: payment1.id } })).toBe(2);

    const cert1AfterFirst = await getCertificate(ctx.qs.cookie, cert1.id);
    expect(cert1AfterFirst.body).toMatchObject({
      paymentStatus: 'PARTIALLY_PAID',
      paidAmount: 300_000_000,
      outstanding: 163_196_250,
    });
    const cert2AfterFirst = await getCertificate(ctx.qs.cookie, cert2.id);
    expect(cert2AfterFirst.body).toMatchObject({
      paymentStatus: 'PARTIALLY_PAID',
      paidAmount: 150_000_000,
      outstanding: 172_341_250,
    });
    const position = await request(app.getHttpServer())
      .get(`/api/v1/contracts/${ctx.contractId}/position`)
      .set('Cookie', ctx.qs.cookie);
    expect(position.status).toBe(200);
    expect(position.body.paidCum).toBe(450_000_000);
    expect(position.body.arOutstanding).toBe(163_196_250 + 172_341_250);

    const exhaust = await allocate(ctx.fin.cookie, payment1.id, [
      { certificateId: cert1.id, amount: 50_000_000 },
    ]);
    expect(exhaust.status).toBe(201);
    expect(exhaust.body).toMatchObject({
      allocatedAmount: 500_000_000,
      unallocatedCredit: 0,
    });

    const overPayment = await allocate(ctx.fin.cookie, payment1.id, [
      { certificateId: cert2.id, amount: 1 },
    ]);
    expect(overPayment.status).toBe(409);
    expect(overPayment.body.error.code).toBe('OVER_ALLOCATION');
    expect(overPayment.body.error.details).toEqual([
      expect.objectContaining({
        field: 'allocations',
        reason: 'exceeds_payment_amount',
        available: 0,
        requested: '1',
      }),
    ]);
    expect(await prisma.paymentAllocation.count({ where: { paymentId: payment1.id } })).toBe(3);

    const overCertificate = await allocate(ctx.fin.cookie, payment2.id, [
      { certificateId: cert1.id, amount: 114_000_000 },
    ]);
    expect(overCertificate.status).toBe(409);
    expect(overCertificate.body.error.code).toBe('OVER_ALLOCATION');
    expect(overCertificate.body.error.details).toEqual([
      expect.objectContaining({
        field: 'allocations[0].amount',
        reason: 'exceeds_certificate_outstanding',
        certificateId: cert1.id,
        certificateNo: cert1.certificateNo,
        outstanding: 113_196_250,
        requested: '114000000',
      }),
    ]);
    const payment2Unchanged = await request(app.getHttpServer())
      .get(`/api/v1/payments/${payment2.id}`)
      .set('Cookie', ctx.qs.cookie);
    expect(payment2Unchanged.body).toMatchObject({
      allocatedAmount: 0,
      unallocatedCredit: 200_000_000,
      allocations: [],
    });

    const allocateRest = await allocate(ctx.fin.cookie, payment2.id, [
      { certificateId: cert1.id, amount: 113_196_250 },
      { certificateId: cert2.id, amount: 10_000_000 },
    ]);
    expect(allocateRest.status).toBe(201);
    expect(allocateRest.body).toMatchObject({
      allocatedAmount: 123_196_250,
      unallocatedCredit: 76_803_750,
    });
    const cert1Paid = await getCertificate(ctx.qs.cookie, cert1.id);
    expect(cert1Paid.body).toMatchObject({
      paymentStatus: 'PAID',
      paidAmount: 463_196_250,
      outstanding: 0,
    });
    const cert2Partial = await getCertificate(ctx.qs.cookie, cert2.id);
    expect(cert2Partial.body).toMatchObject({
      paymentStatus: 'PARTIALLY_PAID',
      paidAmount: 160_000_000,
      outstanding: 162_341_250,
    });

    const overRemaining = await allocate(ctx.fin.cookie, payment2.id, [
      { certificateId: cert2.id, amount: 76_803_751 },
    ]);
    expect(overRemaining.status).toBe(409);
    expect(overRemaining.body.error.code).toBe('OVER_ALLOCATION');
    expect(overRemaining.body.error.details).toEqual([
      expect.objectContaining({
        field: 'allocations',
        reason: 'exceeds_payment_amount',
        available: 76_803_750,
        requested: '76803751',
      }),
    ]);

    const voidWithAllocations = await voidPayment(ctx.fin.cookie, payment2.id);
    expect(voidWithAllocations.status).toBe(409);
    expect(voidWithAllocations.body.error.code).toBe('PAYMENT_HAS_ALLOCATIONS');
    expect(voidWithAllocations.body.error.details).toEqual([
      expect.objectContaining({ reason: 'has_active_allocations', allocatedAmount: 123_196_250 }),
    ]);
    expect(
      await prisma.auditEvent.count({
        where: { entityType: 'Payment', action: 'payment.allocated' },
      }),
    ).toBe(3);
  });

  it('reverses allocations with new negative rows, keeps history and allows void only without active allocations', async () => {
    const ctx = await setupWithCertificates();
    const cert1 = ctx.certificate1;
    const cert2 = ctx.certificate2;
    const payment = (await createPayment(ctx, paymentBody({ amount: 100_000_000 }))).body as {
      id: string;
    };
    const allocated = await allocate(ctx.fin.cookie, payment.id, [
      { certificateId: cert1.id, amount: 40_000_000 },
      { certificateId: cert2.id, amount: 30_000_000 },
    ]);
    expect(allocated.status).toBe(201);
    const allocation1 = allocated.body.allocations.find(
      (entry: { certificateId: string }) => entry.certificateId === cert1.id,
    ) as { id: string };
    const allocation2 = allocated.body.allocations.find(
      (entry: { certificateId: string }) => entry.certificateId === cert2.id,
    ) as { id: string };

    const pmForbidden = await reverse(ctx.pm.cookie, allocation1.id, { reason: 'Salah alokasi' });
    expect(pmForbidden.status).toBe(403);
    const missingKey = await request(app.getHttpServer())
      .post(`/api/v1/payment-allocations/${allocation1.id}/reverse`)
      .set(WEB_HEADERS)
      .set('Cookie', ctx.fin.cookie)
      .send({ reason: 'Salah alokasi' });
    expect(missingKey.status).toBe(400);
    const missingReason = await reverse(ctx.fin.cookie, allocation1.id, {});
    expect(missingReason.status).toBe(400);
    const blankReason = await reverse(ctx.fin.cookie, allocation1.id, { reason: '   ' });
    expect(blankReason.status).toBe(400);
    expect(blankReason.body.error.details).toEqual([
      expect.objectContaining({ field: 'reason', reason: 'required' }),
    ]);

    const reversed = await reverse(ctx.fin.cookie, allocation1.id, {
      reason: 'Salah alokasi sertifikat',
    });
    expect(reversed.status).toBe(200);
    expect(reversed.body).toMatchObject({
      allocatedAmount: 30_000_000,
      unallocatedCredit: 70_000_000,
    });
    expect(reversed.body.allocations).toHaveLength(3);
    const reversalRow = reversed.body.allocations.find(
      (entry: { direction: string }) => entry.direction === 'REVERSE',
    ) as {
      id: string;
      amount: number;
      reversesAllocationId: string;
      reversalReason: string;
      certificateId: string;
    };
    expect(reversalRow).toMatchObject({
      amount: 40_000_000,
      reversesAllocationId: allocation1.id,
      reversalReason: 'Salah alokasi sertifikat',
      certificateId: cert1.id,
    });
    const storedOriginal = await prisma.paymentAllocation.findUniqueOrThrow({
      where: { id: allocation1.id },
    });
    expect(storedOriginal.direction).toBe('ALLOCATE');
    expect(storedOriginal.amount).toBe(40_000_000n);
    const reverseAudit = await prisma.auditEvent.findFirstOrThrow({
      where: {
        entityType: 'PaymentAllocation',
        entityId: reversalRow.id,
        action: 'payment_allocation.reversed',
      },
    });
    expect(reverseAudit.metadata).toMatchObject({
      paymentId: payment.id,
      originalAllocationId: allocation1.id,
      amount: '40000000',
      reason: 'Salah alokasi sertifikat',
    });

    const reverseAgain = await reverse(ctx.fin.cookie, allocation1.id, {
      reason: 'Reverse kedua',
    });
    expect(reverseAgain.status).toBe(409);
    expect(reverseAgain.body.error.code).toBe('ALLOCATION_ALREADY_REVERSED');
    const reverseReversal = await reverse(ctx.fin.cookie, reversalRow.id, {
      reason: 'Reverse baris reversal',
    });
    expect(reverseReversal.status).toBe(409);
    expect(reverseReversal.body.error.code).toBe('ALLOCATION_NOT_REVERSIBLE');

    const cert1AfterReverse = await getCertificate(ctx.qs.cookie, cert1.id);
    expect(cert1AfterReverse.body).toMatchObject({
      paymentStatus: 'UNPAID',
      paidAmount: 0,
      outstanding: cert1.netPayable,
    });
    const cert2AfterReverse = await getCertificate(ctx.qs.cookie, cert2.id);
    expect(cert2AfterReverse.body).toMatchObject({
      paymentStatus: 'PARTIALLY_PAID',
      paidAmount: 30_000_000,
      outstanding: cert2.netPayable - 30_000_000,
    });

    const voidBlocked = await voidPayment(ctx.fin.cookie, payment.id);
    expect(voidBlocked.status).toBe(409);
    expect(voidBlocked.body.error.code).toBe('PAYMENT_HAS_ALLOCATIONS');

    const reverseSecond = await reverse(ctx.fin.cookie, allocation2.id, { reason: 'Koreksi' });
    expect(reverseSecond.status).toBe(200);
    expect(reverseSecond.body).toMatchObject({
      allocatedAmount: 0,
      unallocatedCredit: 100_000_000,
    });
    expect(reverseSecond.body.allocations).toHaveLength(4);
    const cert2AfterAll = await getCertificate(ctx.qs.cookie, cert2.id);
    expect(cert2AfterAll.body).toMatchObject({
      paymentStatus: 'UNPAID',
      paidAmount: 0,
      outstanding: cert2.netPayable,
    });

    const voidKey = `idem-void-${randomUUID()}`;
    const voided = await voidPayment(ctx.fin.cookie, payment.id, voidKey);
    expect(voided.status).toBe(200);
    expect(voided.body).toMatchObject({
      status: 'VOID',
      allocatedAmount: 0,
      unallocatedCredit: 0,
    });
    expect(voided.body.allocations).toHaveLength(4);
    const voidReplay = await voidPayment(ctx.fin.cookie, payment.id, voidKey);
    expect(voidReplay.status).toBe(200);
    expect(voidReplay.body.status).toBe('VOID');
    const voidAgain = await voidPayment(ctx.fin.cookie, payment.id);
    expect(voidAgain.status).toBe(409);
    expect(voidAgain.body.error.code).toBe('PAYMENT_ALREADY_VOID');
    const allocateVoid = await allocate(ctx.fin.cookie, payment.id, [
      { certificateId: cert1.id, amount: 1_000_000 },
    ]);
    expect(allocateVoid.status).toBe(409);
    expect(allocateVoid.body.error.code).toBe('PAYMENT_VOID');
    expect(
      await prisma.auditEvent.count({
        where: { entityType: 'Payment', entityId: payment.id, action: 'payment.voided' },
      }),
    ).toBe(1);
    expect(await prisma.payment.count({ where: { id: payment.id, status: 'VOID' } })).toBe(1);

    const freePayment = (await createPayment(ctx, paymentBody({ amount: 50_000_000 }))).body as {
      id: string;
    };
    const directVoid = await voidPayment(ctx.fin.cookie, freePayment.id);
    expect(directVoid.status).toBe(200);
    expect(directVoid.body.status).toBe('VOID');
  });

  it('serializes parallel allocations on the same certificate so one is rejected with OVER_ALLOCATION', async () => {
    const ctx = await setupWithCertificates();
    const cert1 = ctx.certificate1;
    expect(cert1.netPayable).toBe(463_196_250);
    const payment1 = (await createPayment(ctx, paymentBody({ amount: 300_000_000 }))).body as {
      id: string;
    };
    const payment2 = (
      await createPayment(ctx, paymentBody({ amount: 300_000_000, reference: 'TRF-003' }))
    ).body as { id: string };

    const [resultA, resultB] = await Promise.all([
      allocate(ctx.fin.cookie, payment1.id, [{ certificateId: cert1.id, amount: 300_000_000 }]),
      allocate(ctx.fin.cookie, payment2.id, [{ certificateId: cert1.id, amount: 300_000_000 }]),
    ]);
    expect([resultA.status, resultB.status].sort((a, b) => a - b)).toEqual([201, 409]);
    const winner = resultA.status === 201 ? resultA : resultB;
    const loser = resultA.status === 201 ? resultB : resultA;
    const winningPaymentId = resultA.status === 201 ? payment1.id : payment2.id;
    const losingPaymentId = resultA.status === 201 ? payment2.id : payment1.id;
    expect(loser.body.error.code).toBe('OVER_ALLOCATION');
    expect(loser.body.error.details).toEqual([
      expect.objectContaining({
        field: 'allocations[0].amount',
        reason: 'exceeds_certificate_outstanding',
        certificateId: cert1.id,
        outstanding: 163_196_250,
        requested: '300000000',
      }),
    ]);
    expect(winner.body.allocatedAmount).toBe(300_000_000);
    expect(
      await prisma.paymentAllocation.count({
        where: { certificateId: cert1.id, direction: 'ALLOCATE' },
      }),
    ).toBe(1);
    const cert = await getCertificate(ctx.qs.cookie, cert1.id);
    expect(cert.body).toMatchObject({
      paymentStatus: 'PARTIALLY_PAID',
      paidAmount: 300_000_000,
      outstanding: 163_196_250,
    });
    const losingPayment = await request(app.getHttpServer())
      .get(`/api/v1/payments/${losingPaymentId}`)
      .set('Cookie', ctx.qs.cookie);
    expect(losingPayment.body).toMatchObject({
      allocatedAmount: 0,
      unallocatedCredit: 300_000_000,
      allocations: [],
    });
    const winningPayment = await request(app.getHttpServer())
      .get(`/api/v1/payments/${winningPaymentId}`)
      .set('Cookie', ctx.qs.cookie);
    expect(winningPayment.body.allocatedAmount).toBe(300_000_000);
  });
});
