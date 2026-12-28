import { randomUUID } from 'node:crypto';
import { Prisma } from '@prisma/client';
import type { NestExpressApplication } from '@nestjs/platform-express';
import request from 'supertest';
import { RateLimitService } from '../../src/platform/http/rate-limit.service';
import { PrismaService } from '../../src/platform/prisma/prisma.service';
import { PasswordService } from '../../src/platform/security/password.service';
import { createTestApp, extractSessionCookie, resetDatabase, WEB_HEADERS } from '../test-app';

type MemberRole = 'QS_ENGINEER' | 'PROJECT_MANAGER' | 'FINANCE_AR';

describe('Project position & underbilling read model (e2e)', () => {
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
  const daysAgo = (days: number) => new Date(Date.now() - days * 24 * 60 * 60 * 1000);
  const dateOnly = (date: Date) => date.toISOString().slice(0, 10);
  const asDate = (date: Date) => new Date(`${dateOnly(date)}T00:00:00.000Z`);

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

  it('computes earned/certified/claimed/paid/AR/underbilling as of a date from seeded facts', async () => {
    const admin = await registerAdmin('Posisi');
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
      .send({ code: `PRJ-${suffix().slice(-6)}`, name: 'Proyek Posisi', ownerOrgId: ownerOrg.id });
    expect(project.status).toBe(201);
    const contract = await request(app.getHttpServer())
      .post(`/api/v1/projects/${project.body.id as string}/contracts`)
      .set(WEB_HEADERS)
      .set('Cookie', admin.cookie)
      .send({
        number: `KTR-POS-${suffix().slice(-6)}`,
        title: 'Kontrak Posisi',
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
    const version0Id = activate.body.versions[0].id as string;
    const period = await request(app.getHttpServer())
      .post(`/api/v1/contracts/${contractId}/periods`)
      .set(WEB_HEADERS)
      .set('Cookie', fin.cookie)
      .send({ label: 'Termin 1', startDate: '2026-01-01', endDate: '2026-01-31' });
    expect(period.status).toBe(201);
    const periodId = period.body.id as string;

    // Measurement: earned 60 qty (600M) and 3000 bp (-30M) -> 570M.
    const measurement = await request(app.getHttpServer())
      .post(`/api/v1/periods/${periodId}/measurements`)
      .set(WEB_HEADERS)
      .set('Cookie', qs.cookie)
      .send({});
    expect(measurement.status).toBe(201);
    const measurementId = measurement.body.id as string;
    const lines = await request(app.getHttpServer())
      .put(`/api/v1/measurements/${measurementId}/lines`)
      .set(WEB_HEADERS)
      .set('Cookie', qs.cookie)
      .send({
        lines: [
          { sovItemId: quantityItem.body.id as string, cumQty: '60' },
          { sovItemId: weightItem.body.id as string, cumPercentBp: 3000 },
        ],
      });
    expect(lines.status).toBe(200);
    const confirmed = await request(app.getHttpServer())
      .post(`/api/v1/measurements/${measurementId}/confirm`)
      .set(WEB_HEADERS)
      .set('Cookie', pm.cookie)
      .set('Idempotency-Key', `idem-conf-${randomUUID()}`)
      .send({});
    expect(confirmed.status).toBe(200);

    await prisma.progressMeasurement.update({
      where: { id: measurementId },
      data: { confirmedAt: daysAgo(30) },
    });
    await prisma.advanceLedgerEntry.updateMany({
      where: { contractId, entryType: 'ESTABLISHED' },
      data: { occurredAt: daysAgo(35) },
    });
    await prisma.advanceLedgerEntry.create({
      data: {
        contractId,
        entryType: 'RECOVERED',
        amount: 30_000_000n,
        occurredAt: daysAgo(7),
      },
    });

    const olderCert = await prisma.paymentCertificate.create({
      data: {
        contractId,
        contractVersionId: version0Id,
        kind: 'PROGRESS',
        certificateNo: 'PC-OLD',
        issueDate: asDate(daysAgo(25)),
        netPayable: 200_000_000n,
        lines: {
          create: [
            {
              sovItemId: quantityItem.body.id as string,
              certifiedCumQty: new Prisma.Decimal('30'),
              certifiedCumBp: null,
              certifiedCumValue: 300_000_000n,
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
    const newerCert = await prisma.paymentCertificate.create({
      data: {
        contractId,
        contractVersionId: version0Id,
        kind: 'PROGRESS',
        certificateNo: 'PC-NEW',
        issueDate: asDate(daysAgo(10)),
        netPayable: 500_000_000n,
        lines: {
          create: [
            {
              sovItemId: quantityItem.body.id as string,
              certifiedCumQty: new Prisma.Decimal('50'),
              certifiedCumBp: null,
              certifiedCumValue: 500_000_000n,
            },
            {
              sovItemId: weightItem.body.id as string,
              certifiedCumQty: null,
              certifiedCumBp: 2500,
              certifiedCumValue: -25_000_000n,
            },
          ],
        },
      },
    });

    const paymentOld = await prisma.payment.create({
      data: {
        contractId,
        amount: 150_000_000n,
        paidAt: asDate(daysAgo(22)),
        reference: 'TRF-OLD',
        method: 'BANK_TRANSFER',
      },
    });
    await prisma.paymentAllocation.create({
      data: {
        paymentId: paymentOld.id,
        certificateId: olderCert.id,
        direction: 'ALLOCATE',
        amount: 150_000_000n,
        allocatedAt: daysAgo(22),
      },
    });
    const paymentNew = await prisma.payment.create({
      data: {
        contractId,
        amount: 400_000_000n,
        paidAt: asDate(daysAgo(8)),
        reference: 'TRF-NEW',
        method: 'BANK_TRANSFER',
      },
    });
    await prisma.paymentAllocation.create({
      data: {
        paymentId: paymentNew.id,
        certificateId: newerCert.id,
        direction: 'ALLOCATE',
        amount: 300_000_000n,
        allocatedAt: daysAgo(8),
      },
    });
    const extraAllocation = await prisma.paymentAllocation.create({
      data: {
        paymentId: paymentNew.id,
        certificateId: newerCert.id,
        direction: 'ALLOCATE',
        amount: 50_000_000n,
        allocatedAt: daysAgo(7),
      },
    });
    await prisma.paymentAllocation.create({
      data: {
        paymentId: paymentNew.id,
        certificateId: newerCert.id,
        direction: 'REVERSE',
        amount: 50_000_000n,
        reversesAllocationId: extraAllocation.id,
        reversalReason: 'Salah alokasi',
        allocatedAt: daysAgo(6),
      },
    });

    await prisma.retentionLedgerEntry.createMany({
      data: [
        {
          contractId,
          entryType: 'WITHHELD',
          amount: 20_000_000n,
          occurredAt: daysAgo(24),
        },
        {
          contractId,
          entryType: 'RELEASED',
          amount: 5_000_000n,
          occurredAt: daysAgo(20),
        },
        {
          contractId,
          entryType: 'WITHHELD',
          amount: 10_000_000n,
          occurredAt: daysAgo(5),
        },
      ],
    });

    const application = await prisma.paymentApplication.create({
      data: {
        contractId,
        periodId,
        number: 'PA-CLM-1',
        kind: 'PROGRESS',
        status: 'OWNER_REVIEW',
        currentRevisionNo: 1,
        submittedAt: daysAgo(4),
      },
    });
    const revision = await prisma.paymentApplicationRevision.create({
      data: {
        applicationId: application.id,
        revisionNo: 1,
        contractVersionId: version0Id,
        measurementId,
        lines: {
          create: [
            {
              sovItemId: quantityItem.body.id as string,
              claimedCumQty: new Prisma.Decimal('55'),
              claimedCumBp: null,
              claimedCumValue: 550_000_000n,
              prevCertifiedCumValue: 500_000_000n,
            },
            {
              sovItemId: weightItem.body.id as string,
              claimedCumQty: null,
              claimedCumBp: 2800,
              claimedCumValue: -28_000_000n,
              prevCertifiedCumValue: -25_000_000n,
            },
          ],
        },
      },
    });
    await prisma.paymentApplication.update({
      where: { id: application.id },
      data: { currentRevisionId: revision.id },
    });

    const today = dateOnly(new Date());
    const positionToday = await request(app.getHttpServer())
      .get(`/api/v1/contracts/${contractId}/position?asOf=${today}`)
      .set('Cookie', fin.cookie);
    expect(positionToday.status).toBe(200);
    expect(positionToday.body).toMatchObject({
      contractId,
      asOf: today,
      contractVersionNo: 0,
      contractSum: 900_000_000,
      earnedCum: 570_000_000,
      certifiedCum: 475_000_000,
      claimedCum: 522_000_000,
      paidCum: 450_000_000,
      retentionHeld: 25_000_000,
      advanceAmount: 180_000_000,
      advanceRecovered: 30_000_000,
      dpRemaining: 150_000_000,
      arOutstanding: 250_000_000,
      unbilledWorkTotal: 100_000_000,
      unbilledDeductionTotal: 5_000_000,
      netUnbilled: 95_000_000,
      overbillingTotal: 0,
      latestMeasurement: expect.objectContaining({
        id: measurementId,
        periodId,
        periodSequence: 1,
        revisionNo: 1,
      }),
      latestCertificate: expect.objectContaining({
        id: newerCert.id,
        certificateNo: 'PC-NEW',
        issueDate: dateOnly(daysAgo(10)),
        netPayable: 500_000_000,
      }),
      latestApplication: expect.objectContaining({
        id: application.id,
        number: 'PA-CLM-1',
        status: 'OWNER_REVIEW',
      }),
    });
    expect(positionToday.body.items).toEqual([
      expect.objectContaining({
        code: '1.1',
        measurementMode: 'QUANTITY',
        earnedProgress: '60',
        certifiedProgress: '50',
        progressGap: '10',
        claimedProgress: '55',
        earnedCumValue: 600_000_000,
        certifiedCumValue: 500_000_000,
        claimedCumValue: 550_000_000,
        unbilledValueSigned: 100_000_000,
        underbilling: 100_000_000,
        unbilledDeduction: 0,
        overbillingValue: 0,
        overbillingProgress: '0',
      }),
      expect.objectContaining({
        code: '2.1',
        measurementMode: 'WEIGHT',
        earnedProgress: 3000,
        certifiedProgress: 2500,
        progressGap: 500,
        claimedProgress: 2800,
        earnedCumValue: -30_000_000,
        certifiedCumValue: -25_000_000,
        claimedCumValue: -28_000_000,
        unbilledValueSigned: -5_000_000,
        underbilling: 0,
        unbilledDeduction: 5_000_000,
        overbillingValue: 0,
        overbillingProgress: 0,
      }),
    ]);
    expect(
      positionToday.body.items.reduce(
        (sum: number, item: { underbilling: number }) => sum + item.underbilling,
        0,
      ),
    ).toBe(positionToday.body.unbilledWorkTotal);

    const historicalDate = dateOnly(daysAgo(15));
    const positionHistorical = await request(app.getHttpServer())
      .get(`/api/v1/contracts/${contractId}/position?asOf=${historicalDate}`)
      .set('Cookie', qs.cookie);
    expect(positionHistorical.status).toBe(200);
    expect(positionHistorical.body).toMatchObject({
      asOf: historicalDate,
      earnedCum: 570_000_000,
      certifiedCum: 290_000_000,
      claimedCum: 0,
      paidCum: 150_000_000,
      retentionHeld: 15_000_000,
      advanceAmount: 180_000_000,
      advanceRecovered: 0,
      dpRemaining: 180_000_000,
      arOutstanding: 50_000_000,
      unbilledWorkTotal: 300_000_000,
      unbilledDeductionTotal: 20_000_000,
      netUnbilled: 280_000_000,
      overbillingTotal: 0,
      latestCertificate: expect.objectContaining({ certificateNo: 'PC-OLD' }),
      latestApplication: null,
    });
    expect(positionHistorical.body.items).toEqual([
      expect.objectContaining({
        code: '1.1',
        earnedProgress: '60',
        certifiedProgress: '30',
        progressGap: '30',
        claimedProgress: null,
        underbilling: 300_000_000,
        unbilledDeduction: 0,
      }),
      expect.objectContaining({
        code: '2.1',
        earnedProgress: 3000,
        certifiedProgress: 1000,
        progressGap: 2000,
        unbilledValueSigned: -20_000_000,
        underbilling: 0,
        unbilledDeduction: 20_000_000,
      }),
    ]);

    const report = await request(app.getHttpServer())
      .get(`/api/v1/contracts/${contractId}/reports/underbilling?asOf=${today}`)
      .set('Cookie', admin.cookie);
    expect(report.status).toBe(200);
    expect(report.body.totals).toEqual({
      earnedCum: 570_000_000,
      certifiedCum: 475_000_000,
      unbilledWorkTotal: 100_000_000,
      unbilledDeductionTotal: 5_000_000,
      netUnbilled: 95_000_000,
      overbillingTotal: 0,
    });
    expect(report.body.items).toHaveLength(2);

    const defaultAsOf = await request(app.getHttpServer())
      .get(`/api/v1/contracts/${contractId}/position`)
      .set('Cookie', pm.cookie);
    expect(defaultAsOf.status).toBe(200);
    expect(defaultAsOf.body.asOf).toMatch(/^\d{4}-\d{2}-\d{2}$/);

    const invalidDate = await request(app.getHttpServer())
      .get(`/api/v1/contracts/${contractId}/position?asOf=2026-02-30`)
      .set('Cookie', pm.cookie);
    expect(invalidDate.status).toBe(400);
    const invalidFormat = await request(app.getHttpServer())
      .get(`/api/v1/contracts/${contractId}/position?asOf=kemarin`)
      .set('Cookie', pm.cookie);
    expect(invalidFormat.status).toBe(400);

    const other = await registerAdmin('PosisiLain');
    const otherQs = await loginAs(other.orgId, ['QS_ENGINEER']);
    const crossTenant = await request(app.getHttpServer())
      .get(`/api/v1/contracts/${contractId}/position`)
      .set('Cookie', otherQs.cookie);
    expect(crossTenant.status).toBe(404);
    const unauth = await request(app.getHttpServer()).get(
      `/api/v1/contracts/${contractId}/position`,
    );
    expect(unauth.status).toBe(401);
  });
});
