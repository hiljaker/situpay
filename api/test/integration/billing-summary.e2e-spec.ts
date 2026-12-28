import { randomUUID } from 'node:crypto';
import type { NestExpressApplication } from '@nestjs/platform-express';
import request from 'supertest';
import { RateLimitService } from '../../src/platform/http/rate-limit.service';
import { PrismaService } from '../../src/platform/prisma/prisma.service';
import { PasswordService } from '../../src/platform/security/password.service';
import { createTestApp, extractSessionCookie, resetDatabase, WEB_HEADERS } from '../test-app';

type MemberRole = 'QS_ENGINEER' | 'PROJECT_MANAGER' | 'FINANCE_AR';

describe('Billing summary, underbilling report & CSV exports (e2e)', () => {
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
    const admin = await registerAdmin('Ringkasan');
    const qs = await loginAs(admin.orgId, ['QS_ENGINEER']);
    const pm = await loginAs(admin.orgId, ['PROJECT_MANAGER']);
    const fin = await loginAs(admin.orgId, ['FINANCE_AR']);
    const ownerOrg = await prisma.organization.create({
      data: { type: 'OWNER', name: `PT Owner Rangkum ${suffix().slice(-4)}` },
    });
    const project = await request(app.getHttpServer())
      .post('/api/v1/projects')
      .set(WEB_HEADERS)
      .set('Cookie', admin.cookie)
      .send({
        code: `PRJ-${suffix().slice(-6)}`,
        name: 'Proyek Ringkasan',
        ownerOrgId: ownerOrg.id,
      });
    expect(project.status).toBe(201);
    const projectId = project.body.id as string;
    const ownerReviewer = await createOwnerUser(ownerOrg.id, 'OWNER_REVIEWER', projectId);
    const ownerViewer = await createOwnerUser(ownerOrg.id, 'OWNER_VIEWER', projectId);
    const ownerNoAccess = await createOwnerUser(ownerOrg.id, 'OWNER_REVIEWER');
    const otherOwnerOrg = await prisma.organization.create({
      data: { type: 'OWNER', name: `PT Owner Lain Rangkum ${suffix().slice(-4)}` },
    });
    const ownerOtherOrg = await createOwnerUser(otherOwnerOrg.id, 'OWNER_REVIEWER', projectId);
    const contractNumber = `KTR-SUM-${suffix().slice(-6)}`;
    const contract = await request(app.getHttpServer())
      .post(`/api/v1/projects/${projectId}/contracts`)
      .set(WEB_HEADERS)
      .set('Cookie', admin.cookie)
      .send({
        number: contractNumber,
        title: 'Kontrak Ringkasan',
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
    expect(
      (
        await request(app.getHttpServer())
          .post(`/api/v1/approvals/${submitted.body.id as string}/steps/1/decision`)
          .set(WEB_HEADERS)
          .set('Cookie', pm.cookie)
          .set('Idempotency-Key', `idem-step1-${randomUUID()}`)
          .send({ decision: 'APPROVE' })
      ).status,
    ).toBe(200);
    expect(
      (
        await request(app.getHttpServer())
          .post(`/api/v1/approvals/${submitted.body.id as string}/steps/2/decision`)
          .set(WEB_HEADERS)
          .set('Cookie', fin.cookie)
          .set('Idempotency-Key', `idem-step2-${randomUUID()}`)
          .send({ decision: 'APPROVE' })
      ).status,
    ).toBe(200);
    const certified = await request(app.getHttpServer())
      .post(`/api/v1/payment-applications/${draft.body.id as string}/owner-decision`)
      .set(WEB_HEADERS)
      .set('Cookie', ownerReviewer.cookie)
      .set('Idempotency-Key', `idem-cert-${randomUUID()}`)
      .send({
        decision: 'CERTIFY',
        certifiedLines: [
          {
            sovItemId: quantityItem.body.id as string,
            certifiedCumQty: '50',
            note: 'Volume disesuaikan hasil opname bersama',
          },
          { sovItemId: weightItem.body.id as string, certifiedCumBp: 3000 },
        ],
      });
    expect(certified.status).toBe(200);
    const certificate = certified.body.certificate as { id: string; netPayable: number };
    expect(certificate.netPayable).toBe(381_933_750);

    const payment = await request(app.getHttpServer())
      .post(`/api/v1/contracts/${contractId}/payments`)
      .set(WEB_HEADERS)
      .set('Cookie', fin.cookie)
      .set('Idempotency-Key', `idem-pay-${randomUUID()}`)
      .send({
        amount: 200_000_000,
        paidAt: todayGmt7(),
        reference: 'TRF-SUM-001',
        method: 'BANK_TRANSFER',
      });
    expect(payment.status).toBe(201);
    const allocation = await request(app.getHttpServer())
      .post(`/api/v1/payments/${payment.body.id as string}/allocations`)
      .set(WEB_HEADERS)
      .set('Cookie', fin.cookie)
      .set('Idempotency-Key', `idem-alloc-${randomUUID()}`)
      .send({ allocations: [{ certificateId: certificate.id, amount: 200_000_000 }] });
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
      periodId,
      certificate,
    };
  }

  it('summarises project billing consistently with reduced certification and exports summary/underbilling CSV', async () => {
    const ctx = await setup();
    const today = todayGmt7();

    const summary = await request(app.getHttpServer())
      .get(`/api/v1/contracts/${ctx.contractId}/billing-summary`)
      .set('Cookie', ctx.qs.cookie);
    expect(summary.status).toBe(200);
    expect(summary.body).toMatchObject({
      contractId: ctx.contractId,
      contractNumber: ctx.contractNumber,
      asOf: today,
      scope: 'full',
      contractVersionNo: 0,
      contractSum: 900_000_000,
      totals: {
        earnedCum: 570_000_000,
        certifiedCum: 470_000_000,
        claimedCum: 570_000_000,
        paidCum: 200_000_000,
        retentionHeld: 23_500_000,
        advanceAmount: 180_000_000,
        advanceRecovered: 94_000_000,
        dpRemaining: 86_000_000,
        arOutstanding: 181_933_750,
        unbilledWorkTotal: 100_000_000,
        unbilledDeductionTotal: 0,
        netUnbilled: 100_000_000,
        overbillingTotal: 0,
      },
      latestMeasurement: {
        periodId: ctx.periodId,
        periodLabel: 'Termin 1',
        revisionNo: 1,
      },
      latestCertificate: {
        id: ctx.certificate.id,
        netPayable: 381_933_750,
      },
      latestApplication: {
        status: 'CERTIFIED',
      },
    });
    expect(summary.body.totals.netUnbilled).toBe(
      summary.body.totals.earnedCum - summary.body.totals.certifiedCum,
    );
    expect(summary.body.items).toEqual([
      expect.objectContaining({
        code: '1.1',
        measurementMode: 'QUANTITY',
        unit: 'm3',
        itemAmount: 1_000_000_000,
        earnedProgress: '60',
        certifiedProgress: '50',
        progressGap: '10',
        claimedProgress: '60',
        earnedCumValue: 600_000_000,
        certifiedCumValue: 500_000_000,
        claimedCumValue: 600_000_000,
        unbilledValueSigned: 100_000_000,
        underbilling: 100_000_000,
        unbilledDeduction: 0,
        overbillingValue: 0,
      }),
    ]);

    const ownerSummary = await request(app.getHttpServer())
      .get(`/api/v1/contracts/${ctx.contractId}/billing-summary`)
      .set('Cookie', ctx.ownerViewer.cookie);
    expect(ownerSummary.status).toBe(200);
    expect(ownerSummary.body).toMatchObject({
      scope: 'summary',
      contractNumber: ctx.contractNumber,
      latestApplication: null,
      items: [],
      totals: summary.body.totals,
    });
    for (const cookie of [ctx.ownerNoAccess.cookie, ctx.ownerOtherOrg.cookie]) {
      const hidden = await request(app.getHttpServer())
        .get(`/api/v1/contracts/${ctx.contractId}/billing-summary`)
        .set('Cookie', cookie);
      expect(hidden.status).toBe(404);
    }
    const other = await registerAdmin('RingkasanLain');
    const crossTenant = await request(app.getHttpServer())
      .get(`/api/v1/contracts/${ctx.contractId}/billing-summary`)
      .set('Cookie', other.cookie);
    expect(crossTenant.status).toBe(404);
    const ownerCsv = await request(app.getHttpServer())
      .get(`/api/v1/contracts/${ctx.contractId}/billing-summary?format=csv`)
      .set('Cookie', ctx.ownerViewer.cookie);
    expect(ownerCsv.status).toBe(403);

    const underbilling = await request(app.getHttpServer())
      .get(`/api/v1/contracts/${ctx.contractId}/reports/underbilling`)
      .set('Cookie', ctx.qs.cookie);
    expect(underbilling.status).toBe(200);
    expect(underbilling.body).toMatchObject({
      contractId: ctx.contractId,
      asOf: today,
      totals: {
        earnedCum: 570_000_000,
        certifiedCum: 470_000_000,
        unbilledWorkTotal: 100_000_000,
        unbilledDeductionTotal: 0,
        netUnbilled: 100_000_000,
        overbillingTotal: 0,
      },
    });
    expect(underbilling.body.items).toEqual(summary.body.items);

    const underbillingCsv = await request(app.getHttpServer())
      .get(`/api/v1/contracts/${ctx.contractId}/reports/underbilling?format=csv&asOf=${today}`)
      .set('Cookie', ctx.qs.cookie);
    expect(underbillingCsv.status).toBe(200);
    expect(underbillingCsv.headers['content-type']).toMatch(/^text\/csv/);
    expect(underbillingCsv.headers['content-disposition']).toBe(
      `attachment; filename="underbilling-${ctx.contractId}-${today}.csv"`,
    );
    const underbillingLines = underbillingCsv.text.trim().split('\n');
    expect(underbillingLines).toHaveLength(2);
    expect(underbillingLines[0]).toBe(
      'code,description,measurementMode,unit,itemAmount,earnedProgress,certifiedProgress,progressGap,claimedProgress,earnedCumValue,certifiedCumValue,claimedCumValue,unbilledValueSigned,underbilling,unbilledDeduction,overbillingValue,overbillingProgress',
    );
    const qtyRow = underbillingLines[1]?.split(',') ?? [];
    expect(qtyRow).toHaveLength(17);
    expect(qtyRow.slice(0, 15)).toEqual([
      '1.1',
      'Galian tanah',
      'QUANTITY',
      'm3',
      '1000000000',
      '60',
      '50',
      '10',
      '60',
      '600000000',
      '500000000',
      '600000000',
      '100000000',
      '100000000',
      '0',
    ]);
    expect(underbillingLines[1]).not.toContain('2.1');

    const summaryCsv = await request(app.getHttpServer())
      .get(`/api/v1/contracts/${ctx.contractId}/reports/summary?format=csv&asOf=${today}`)
      .set('Cookie', ctx.pm.cookie);
    expect(summaryCsv.status).toBe(200);
    expect(summaryCsv.headers['content-type']).toMatch(/^text\/csv/);
    expect(summaryCsv.headers['content-disposition']).toBe(
      `attachment; filename="summary-${ctx.contractNumber}-${today}.csv"`,
    );
    const summaryLines = summaryCsv.text.trim().split('\n');
    expect(summaryLines).toHaveLength(2);
    expect(summaryLines[0]).toBe(
      'asOf,contractNumber,contractVersionNo,contractSum,earnedCum,certifiedCum,claimedCum,paidCum,retentionHeld,advanceAmount,advanceRecovered,dpRemaining,arOutstanding,unbilledWorkTotal,unbilledDeductionTotal,netUnbilled,overbillingTotal',
    );
    expect(summaryLines[1]).toBe(
      [
        today,
        ctx.contractNumber,
        0,
        900000000,
        570000000,
        470000000,
        570000000,
        200000000,
        23500000,
        180000000,
        94000000,
        86000000,
        181933750,
        100000000,
        0,
        100000000,
        0,
      ].join(','),
    );
    const summaryCsvViaBilling = await request(app.getHttpServer())
      .get(`/api/v1/contracts/${ctx.contractId}/billing-summary?format=csv&asOf=${today}`)
      .set('Cookie', ctx.fin.cookie);
    expect(summaryCsvViaBilling.status).toBe(200);
    expect(summaryCsvViaBilling.text).toBe(summaryCsv.text);
  });
});
