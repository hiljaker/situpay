import { randomUUID } from 'node:crypto';
import type { NestExpressApplication } from '@nestjs/platform-express';
import request from 'supertest';
import { RateLimitService } from '../../src/platform/http/rate-limit.service';
import { PrismaService } from '../../src/platform/prisma/prisma.service';
import { PasswordService } from '../../src/platform/security/password.service';
import { createTestApp, extractSessionCookie, resetDatabase, WEB_HEADERS } from '../test-app';

type MemberRole = 'QS_ENGINEER' | 'PROJECT_MANAGER' | 'FINANCE_AR';

describe('Receivables, AR aging & CSV export (e2e)', () => {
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

  async function setup() {
    const admin = await registerAdmin('AR');
    const qs = await loginAs(admin.orgId, ['QS_ENGINEER']);
    const pm = await loginAs(admin.orgId, ['PROJECT_MANAGER']);
    const fin = await loginAs(admin.orgId, ['FINANCE_AR']);
    const ownerOrg = await prisma.organization.create({
      data: { type: 'OWNER', name: `PT Owner AR ${suffix().slice(-4)}` },
    });
    const project = await request(app.getHttpServer())
      .post('/api/v1/projects')
      .set(WEB_HEADERS)
      .set('Cookie', admin.cookie)
      .send({ code: `PRJ-${suffix().slice(-6)}`, name: 'Proyek AR', ownerOrgId: ownerOrg.id });
    expect(project.status).toBe(201);
    const projectId = project.body.id as string;
    const ownerReviewer = await createOwnerUser(ownerOrg.id, 'OWNER_REVIEWER', projectId);
    const ownerViewer = await createOwnerUser(ownerOrg.id, 'OWNER_VIEWER', projectId);
    const ownerNoAccess = await createOwnerUser(ownerOrg.id, 'OWNER_REVIEWER');
    const otherOwnerOrg = await prisma.organization.create({
      data: { type: 'OWNER', name: `PT Owner Lain AR ${suffix().slice(-4)}` },
    });
    const ownerOtherOrg = await createOwnerUser(otherOwnerOrg.id, 'OWNER_REVIEWER', projectId);

    const contractNumber = `KTR-AR-${suffix().slice(-6)}`;
    const contract = await request(app.getHttpServer())
      .post(`/api/v1/projects/${projectId}/contracts`)
      .set(WEB_HEADERS)
      .set('Cookie', admin.cookie)
      .send({
        number: contractNumber,
        title: 'Kontrak AR',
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
      .set('Cookie', fin.cookie)
      .send({ label: 'Termin 1', startDate: '2026-01-01', endDate: '2026-01-31' });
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
          { sovItemId: quantityItem.body.id as string, certifiedCumQty: '60' },
          { sovItemId: weightItem.body.id as string, certifiedCumBp: 3000 },
        ],
      });
    expect(certified.status).toBe(200);
    const progressCertificate = certified.body.certificate as {
      id: string;
      certificateNo: string;
      invoiceNo: string;
      netPayable: number;
    };
    expect(progressCertificate.netPayable).toBe(463_196_250);

    const phoEvent = await request(app.getHttpServer())
      .post(`/api/v1/contracts/${contractId}/handover-events`)
      .set(WEB_HEADERS)
      .set('Cookie', pm.cookie)
      .set('Idempotency-Key', `idem-ho-${randomUUID()}`)
      .send({ kind: 'PHO', eventDate: '2026-12-01' });
    expect(phoEvent.status).toBe(201);
    const confirmPho = await request(app.getHttpServer())
      .post(`/api/v1/handover-events/${phoEvent.body.id as string}/owner-decision`)
      .set(WEB_HEADERS)
      .set('Cookie', ownerReviewer.cookie)
      .set('Idempotency-Key', `idem-hod-${randomUUID()}`)
      .send({ decision: 'APPROVE' });
    expect(confirmPho.status).toBe(200);
    const release = await request(app.getHttpServer())
      .post(`/api/v1/contracts/${contractId}/retention-releases`)
      .set(WEB_HEADERS)
      .set('Cookie', fin.cookie)
      .set('Idempotency-Key', `idem-rel-${randomUUID()}`)
      .send({ milestone: 'PHO' });
    expect(release.status).toBe(201);
    const releaseCertificate = release.body as {
      id: string;
      certificateNo: string;
      invoiceNo: string;
      netPayable: number;
    };
    expect(releaseCertificate.netPayable).toBe(15_439_875);

    const payment = await request(app.getHttpServer())
      .post(`/api/v1/contracts/${contractId}/payments`)
      .set(WEB_HEADERS)
      .set('Cookie', fin.cookie)
      .set('Idempotency-Key', `idem-pay-${randomUUID()}`)
      .send({
        amount: 600_000_000,
        paidAt: todayGmt7(),
        reference: 'TRF-AR-001',
        method: 'BANK_TRANSFER',
      });
    expect(payment.status).toBe(201);
    const allocation = await request(app.getHttpServer())
      .post(`/api/v1/payments/${payment.body.id as string}/allocations`)
      .set(WEB_HEADERS)
      .set('Cookie', fin.cookie)
      .set('Idempotency-Key', `idem-alloc-${randomUUID()}`)
      .send({
        allocations: [
          { certificateId: progressCertificate.id, amount: 300_000_000 },
          { certificateId: releaseCertificate.id, amount: 15_439_875 },
        ],
      });
    expect(allocation.status).toBe(201);

    return {
      admin,
      qs,
      pm,
      fin,
      ownerReviewer,
      ownerViewer,
      ownerNoAccess,
      ownerOtherOrg,
      contractId,
      contractNumber,
      progressCertificate,
      releaseCertificate,
    };
  }

  it('returns the receivables register as-of with derived status, tenant checks and CSV export', async () => {
    const ctx = await setup();
    const today = todayGmt7();
    const dueDate = addDays(today, 30);

    const register = await request(app.getHttpServer())
      .get(`/api/v1/contracts/${ctx.contractId}/receivables`)
      .set('Cookie', ctx.qs.cookie);
    expect(register.status).toBe(200);
    expect(register.body).toMatchObject({
      contractId: ctx.contractId,
      contractNumber: ctx.contractNumber,
      asOf: today,
      currency: 'IDR',
      totals: {
        netPayable: 478_636_125,
        paid: 315_439_875,
        outstanding: 163_196_250,
      },
    });
    expect(register.body.items).toHaveLength(2);
    expect(register.body.items[0]).toMatchObject({
      certificateId: ctx.progressCertificate.id,
      certificateNo: ctx.progressCertificate.certificateNo,
      invoiceNo: ctx.progressCertificate.invoiceNo,
      kind: 'PROGRESS',
      releaseMilestone: null,
      issueDate: today,
      dueDate,
      netPayable: 463_196_250,
      paidAmount: 300_000_000,
      outstanding: 163_196_250,
      paymentStatus: 'PARTIALLY_PAID',
      daysOverdue: 0,
      agingBucket: 'CURRENT',
    });
    expect(register.body.items[1]).toMatchObject({
      certificateId: ctx.releaseCertificate.id,
      certificateNo: ctx.releaseCertificate.certificateNo,
      kind: 'RETENTION_RELEASE',
      releaseMilestone: 'PHO',
      issueDate: today,
      dueDate,
      netPayable: 15_439_875,
      paidAmount: 15_439_875,
      outstanding: 0,
      paymentStatus: 'PAID',
      daysOverdue: 0,
      agingBucket: 'CURRENT',
    });

    const asOfLater = await request(app.getHttpServer())
      .get(`/api/v1/contracts/${ctx.contractId}/receivables?asOf=${addDays(today, 40)}`)
      .set('Cookie', ctx.fin.cookie);
    expect(asOfLater.status).toBe(200);
    expect(asOfLater.body.items[0]).toMatchObject({
      daysOverdue: 10,
      agingBucket: 'D1_30',
      outstanding: 163_196_250,
    });
    expect(asOfLater.body.items[1]).toMatchObject({
      paymentStatus: 'PAID',
      daysOverdue: 10,
      agingBucket: 'D1_30',
    });

    const beforeIssue = await request(app.getHttpServer())
      .get(`/api/v1/contracts/${ctx.contractId}/receivables?asOf=${addDays(today, -1)}`)
      .set('Cookie', ctx.fin.cookie);
    expect(beforeIssue.status).toBe(200);
    expect(beforeIssue.body).toMatchObject({
      asOf: addDays(today, -1),
      totals: { netPayable: 0, paid: 0, outstanding: 0 },
      items: [],
    });

    const invalidAsOf = await request(app.getHttpServer())
      .get(`/api/v1/contracts/${ctx.contractId}/receivables?asOf=2026-02-30`)
      .set('Cookie', ctx.qs.cookie);
    expect(invalidAsOf.status).toBe(400);
    const invalidFormat = await request(app.getHttpServer())
      .get(`/api/v1/contracts/${ctx.contractId}/receivables?format=pdf`)
      .set('Cookie', ctx.qs.cookie);
    expect(invalidFormat.status).toBe(400);

    const ownerAttempt = await request(app.getHttpServer())
      .get(`/api/v1/contracts/${ctx.contractId}/receivables`)
      .set('Cookie', ctx.ownerReviewer.cookie);
    expect(ownerAttempt.status).toBe(403);
    const other = await registerAdmin('ARLain');
    const crossTenant = await request(app.getHttpServer())
      .get(`/api/v1/contracts/${ctx.contractId}/receivables`)
      .set('Cookie', other.cookie);
    expect(crossTenant.status).toBe(404);

    const qsCsv = await request(app.getHttpServer())
      .get(`/api/v1/contracts/${ctx.contractId}/receivables?format=csv`)
      .set('Cookie', ctx.qs.cookie);
    expect(qsCsv.status).toBe(403);
    expect(qsCsv.body.error.code).toBe('FORBIDDEN_ROLE');
    const pmCsv = await request(app.getHttpServer())
      .get(`/api/v1/contracts/${ctx.contractId}/receivables?format=csv`)
      .set('Cookie', ctx.pm.cookie);
    expect(pmCsv.status).toBe(403);

    const csv = await request(app.getHttpServer())
      .get(`/api/v1/contracts/${ctx.contractId}/receivables?format=csv&asOf=${today}`)
      .set('Cookie', ctx.fin.cookie);
    expect(csv.status).toBe(200);
    expect(csv.headers['content-type']).toMatch(/^text\/csv/);
    expect(csv.headers['content-disposition']).toBe(
      `attachment; filename="receivables-${ctx.contractNumber}-${today}.csv"`,
    );
    const lines = csv.text.trim().split('\n');
    expect(lines).toHaveLength(3);
    expect(lines[0]).toBe(
      'certificateNo,invoiceNo,kind,releaseMilestone,issueDate,dueDate,netPayable,paidAmount,outstanding,paymentStatus,daysOverdue,agingBucket',
    );
    expect(lines[1]).toBe(
      [
        ctx.progressCertificate.certificateNo,
        ctx.progressCertificate.invoiceNo,
        'PROGRESS',
        '',
        today,
        dueDate,
        463196250,
        300000000,
        163196250,
        'PARTIALLY_PAID',
        0,
        'CURRENT',
      ].join(','),
    );
    expect(lines[2]).toBe(
      [
        ctx.releaseCertificate.certificateNo,
        ctx.releaseCertificate.invoiceNo,
        'RETENTION_RELEASE',
        'PHO',
        today,
        dueDate,
        15439875,
        15439875,
        0,
        'PAID',
        0,
        'CURRENT',
      ].join(','),
    );
    const adminCsv = await request(app.getHttpServer())
      .get(`/api/v1/contracts/${ctx.contractId}/receivables?format=csv`)
      .set('Cookie', ctx.admin.cookie);
    expect(adminCsv.status).toBe(200);
  });

  it('computes aging buckets per as-of date across certificate kinds and exposes owner summary plus CSV', async () => {
    const ctx = await setup();
    const today = todayGmt7();

    const cases: [number, string, number][] = [
      [0, 'CURRENT', 0],
      [30, 'CURRENT', 0],
      [31, 'D1_30', 1],
      [60, 'D1_30', 30],
      [61, 'D31_60', 31],
      [90, 'D31_60', 60],
      [91, 'D61_90', 61],
      [120, 'D61_90', 90],
      [121, 'D90_PLUS', 91],
    ];
    for (const [offset, expectedBucket, expectedDaysOverdue] of cases) {
      const asOf = addDays(today, offset);
      const aging = await request(app.getHttpServer())
        .get(`/api/v1/contracts/${ctx.contractId}/ar-aging?asOf=${asOf}`)
        .set('Cookie', ctx.fin.cookie);
      expect(aging.status).toBe(200);
      expect(aging.body).toMatchObject({
        contractId: ctx.contractId,
        asOf,
        currency: 'IDR',
        scope: 'full',
        totals: {
          netPayable: 478_636_125,
          paid: 315_439_875,
          outstanding: 163_196_250,
        },
      });
      expect(aging.body.buckets).toHaveLength(5);
      const activeBucket = aging.body.buckets.find(
        (bucket: { bucket: string }) => bucket.bucket === expectedBucket,
      );
      expect(activeBucket).toEqual({
        bucket: expectedBucket,
        count: 1,
        amount: 163_196_250,
      });
      expect(
        aging.body.buckets
          .filter((bucket: { bucket: string }) => bucket.bucket !== expectedBucket)
          .every(
            (bucket: { count: number; amount: number }) =>
              bucket.count === 0 && bucket.amount === 0,
          ),
      ).toBe(true);
      expect(aging.body.certificates).toHaveLength(1);
      expect(aging.body.certificates[0]).toMatchObject({
        certificateId: ctx.progressCertificate.id,
        kind: 'PROGRESS',
        outstanding: 163_196_250,
        daysOverdue: expectedDaysOverdue,
        agingBucket: expectedBucket,
      });
    }

    const ownerAging = await request(app.getHttpServer())
      .get(`/api/v1/contracts/${ctx.contractId}/ar-aging`)
      .set('Cookie', ctx.ownerViewer.cookie);
    expect(ownerAging.status).toBe(200);
    expect(ownerAging.body).toMatchObject({
      contractNumber: ctx.contractNumber,
      asOf: today,
      scope: 'summary',
      totals: { netPayable: 478_636_125, paid: 315_439_875, outstanding: 163_196_250 },
      certificates: [],
    });
    expect(ownerAging.body.buckets[0]).toEqual({
      bucket: 'CURRENT',
      count: 1,
      amount: 163_196_250,
    });
    for (const cookie of [ctx.ownerNoAccess.cookie, ctx.ownerOtherOrg.cookie]) {
      const hidden = await request(app.getHttpServer())
        .get(`/api/v1/contracts/${ctx.contractId}/ar-aging`)
        .set('Cookie', cookie);
      expect(hidden.status).toBe(404);
    }
    const ownerCsv = await request(app.getHttpServer())
      .get(`/api/v1/contracts/${ctx.contractId}/ar-aging?format=csv`)
      .set('Cookie', ctx.ownerReviewer.cookie);
    expect(ownerCsv.status).toBe(403);

    const qsCsv = await request(app.getHttpServer())
      .get(`/api/v1/contracts/${ctx.contractId}/ar-aging?format=csv`)
      .set('Cookie', ctx.qs.cookie);
    expect(qsCsv.status).toBe(403);
    const csv = await request(app.getHttpServer())
      .get(`/api/v1/contracts/${ctx.contractId}/ar-aging?format=csv&asOf=${addDays(today, 40)}`)
      .set('Cookie', ctx.fin.cookie);
    expect(csv.status).toBe(200);
    expect(csv.headers['content-type']).toMatch(/^text\/csv/);
    expect(csv.headers['content-disposition']).toBe(
      `attachment; filename="ar-aging-${ctx.contractNumber}-${addDays(today, 40)}.csv"`,
    );
    const lines = csv.text.trim().split('\n');
    expect(lines).toHaveLength(2);
    expect(lines[0]).toBe(
      'certificateNo,invoiceNo,kind,releaseMilestone,issueDate,dueDate,netPayable,paidAmount,outstanding,daysOverdue,agingBucket',
    );
    expect(lines[1]).toBe(
      [
        ctx.progressCertificate.certificateNo,
        ctx.progressCertificate.invoiceNo,
        'PROGRESS',
        '',
        today,
        addDays(today, 30),
        463196250,
        300000000,
        163196250,
        10,
        'D1_30',
      ].join(','),
    );
    expect(csv.text).not.toContain(ctx.releaseCertificate.certificateNo);

    const invalidAsOf = await request(app.getHttpServer())
      .get(`/api/v1/contracts/${ctx.contractId}/ar-aging?asOf=not-a-date`)
      .set('Cookie', ctx.fin.cookie);
    expect(invalidAsOf.status).toBe(400);
  });
});
