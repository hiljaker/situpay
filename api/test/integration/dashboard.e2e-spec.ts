import { randomUUID } from 'node:crypto';
import type { NestExpressApplication } from '@nestjs/platform-express';
import request from 'supertest';
import { RateLimitService } from '../../src/platform/http/rate-limit.service';
import { PrismaService } from '../../src/platform/prisma/prisma.service';
import { PasswordService } from '../../src/platform/security/password.service';
import { createTestApp, extractSessionCookie, resetDatabase, WEB_HEADERS } from '../test-app';

type MemberRole = 'QS_ENGINEER' | 'PROJECT_MANAGER' | 'FINANCE_AR';

describe('Dashboard exception-first (e2e)', () => {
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
  const dateOnly = (value: string) => new Date(`${value}T00:00:00.000Z`);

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

  async function createActiveContract(
    admin: { cookie: string },
    label: string,
    ownerOrgId: string,
  ): Promise<{ contractId: string; contractNumber: string }> {
    const project = await request(app.getHttpServer())
      .post('/api/v1/projects')
      .set(WEB_HEADERS)
      .set('Cookie', admin.cookie)
      .send({ code: `PRJ-${label}-${suffix().slice(-5)}`, name: `Proyek ${label}`, ownerOrgId });
    expect(project.status).toBe(201);
    const contractNumber = `KTR-${label}-${suffix().slice(-5)}`;
    const contract = await request(app.getHttpServer())
      .post(`/api/v1/projects/${project.body.id as string}/contracts`)
      .set(WEB_HEADERS)
      .set('Cookie', admin.cookie)
      .send({
        number: contractNumber,
        title: `Kontrak ${label}`,
        startDate: '2026-01-01',
        plannedCompletionDate: '2027-12-31',
        baselineContractSum: 100_000_000,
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
        description: 'Pekerjaan',
        measurementMode: 'QUANTITY',
        unit: 'ls',
        quantity: '100',
        unitRate: '1000000',
        sortOrder: 0,
      });
    expect(item.status).toBe(201);
    const activate = await request(app.getHttpServer())
      .post(`/api/v1/contracts/${contractId}/activate`)
      .set(WEB_HEADERS)
      .set('Cookie', admin.cookie)
      .set('Idempotency-Key', `idem-act-${randomUUID()}`)
      .send({ expectedContractSum: 100_000_000 });
    expect(activate.status).toBe(201);
    return { contractId, contractNumber };
  }

  async function createConfirmedMeasurement(
    context: {
      qs: { cookie: string };
      pm: { cookie: string };
      fin: { cookie: string };
      contractId: string;
    },
    label: string,
    cumQty: string,
  ) {
    const period = await request(app.getHttpServer())
      .post(`/api/v1/contracts/${context.contractId}/periods`)
      .set(WEB_HEADERS)
      .set('Cookie', context.fin.cookie)
      .send({ label, startDate: '2026-01-01', endDate: '2026-01-31' });
    expect(period.status).toBe(201);
    const periodId = period.body.id as string;
    const item = await prisma.sovItem.findFirstOrThrow({
      where: { contractId: context.contractId },
      select: { id: true },
    });
    const measurement = await request(app.getHttpServer())
      .post(`/api/v1/periods/${periodId}/measurements`)
      .set(WEB_HEADERS)
      .set('Cookie', context.qs.cookie)
      .send({});
    expect(measurement.status).toBe(201);
    const saved = await request(app.getHttpServer())
      .put(`/api/v1/measurements/${measurement.body.id as string}/lines`)
      .set(WEB_HEADERS)
      .set('Cookie', context.qs.cookie)
      .send({ lines: [{ sovItemId: item.id, cumQty }] });
    expect(saved.status).toBe(200);
    const confirmed = await request(app.getHttpServer())
      .post(`/api/v1/measurements/${measurement.body.id as string}/confirm`)
      .set(WEB_HEADERS)
      .set('Cookie', context.pm.cookie)
      .set('Idempotency-Key', `idem-conf-${randomUUID()}`)
      .send({});
    expect(confirmed.status).toBe(200);
    return { periodId, measurementId: measurement.body.id as string };
  }

  it('returns role-scoped exception sections, excludes other tenants and computes overdue/retention readiness', async () => {
    const admin = await registerAdmin('Dashboard');
    const qs = await loginAs(admin.orgId, ['QS_ENGINEER']);
    const pm = await loginAs(admin.orgId, ['PROJECT_MANAGER']);
    const fin = await loginAs(admin.orgId, ['FINANCE_AR']);
    const today = todayGmt7();
    const ownerOrg = await prisma.organization.create({
      data: { type: 'OWNER', name: `PT Owner Dash ${suffix().slice(-4)}` },
    });

    // Contract A: draft application becomes stale after a newer confirmed measurement.
    const contractA = await createActiveContract(admin, 'A', ownerOrg.id);
    const measurementA = await createConfirmedMeasurement(
      { qs, pm, fin, contractId: contractA.contractId },
      'Termin A',
      '60',
    );
    const draftA = await request(app.getHttpServer())
      .post(`/api/v1/periods/${measurementA.periodId}/payment-applications`)
      .set(WEB_HEADERS)
      .set('Cookie', qs.cookie)
      .send({});
    expect(draftA.status).toBe(201);
    const draftAId = draftA.body.id as string;
    const revision2 = await request(app.getHttpServer())
      .post(`/api/v1/periods/${measurementA.periodId}/measurements`)
      .set(WEB_HEADERS)
      .set('Cookie', qs.cookie)
      .send({});
    expect(revision2.status).toBe(201);
    const itemA = await prisma.sovItem.findFirstOrThrow({
      where: { contractId: contractA.contractId },
      select: { id: true },
    });
    const savedRevision2 = await request(app.getHttpServer())
      .put(`/api/v1/measurements/${revision2.body.id as string}/lines`)
      .set(WEB_HEADERS)
      .set('Cookie', qs.cookie)
      .send({ lines: [{ sovItemId: itemA.id, cumQty: '70' }] });
    expect(savedRevision2.status).toBe(200);
    const confirmRevision2 = await request(app.getHttpServer())
      .post(`/api/v1/measurements/${revision2.body.id as string}/confirm`)
      .set(WEB_HEADERS)
      .set('Cookie', pm.cookie)
      .set('Idempotency-Key', `idem-conf-${randomUUID()}`)
      .send({});
    expect(confirmRevision2.status).toBe(200);

    // Contract B: submitted application waiting approval step 1 (PM).
    const contractB = await createActiveContract(admin, 'B', ownerOrg.id);
    const measurementB = await createConfirmedMeasurement(
      { qs, pm, fin, contractId: contractB.contractId },
      'Termin B',
      '60',
    );
    const draftB = await request(app.getHttpServer())
      .post(`/api/v1/periods/${measurementB.periodId}/payment-applications`)
      .set(WEB_HEADERS)
      .set('Cookie', qs.cookie)
      .send({});
    expect(draftB.status).toBe(201);
    const submittedB = await request(app.getHttpServer())
      .post(`/api/v1/payment-applications/${draftB.body.id as string}/submit`)
      .set(WEB_HEADERS)
      .set('Cookie', qs.cookie)
      .set('Idempotency-Key', `idem-sub-${randomUUID()}`)
      .send({});
    expect(submittedB.status).toBe(201);
    const requestBId = submittedB.body.id as string;

    const versionB = await prisma.contractVersion.findFirstOrThrow({
      where: { contractId: contractB.contractId },
      select: { id: true },
    });
    await prisma.paymentCertificate.create({
      data: {
        contractId: contractB.contractId,
        contractVersionId: versionB.id,
        kind: 'PROGRESS',
        certificateNo: 'PC-OVERDUE-1',
        invoiceNo: 'INV-OVERDUE-1',
        issueDate: dateOnly(addDays(today, -40)),
        dueDate: dateOnly(addDays(today, -10)),
        netPayable: 50_000_000n,
      },
    });
    await prisma.retentionLedgerEntry.create({
      data: {
        contractId: contractB.contractId,
        entryType: 'WITHHELD',
        amount: 5_000_000n,
        createdByUserId: pm.userId,
      },
    });
    await prisma.handoverEvent.create({
      data: {
        contractId: contractB.contractId,
        kind: 'PHO',
        eventDate: dateOnly(addDays(today, -5)),
        status: 'CONFIRMED',
        createdByUserId: pm.userId,
        confirmedByUserId: fin.userId,
        confirmedAt: new Date(),
      },
    });
    await prisma.handoverEvent.create({
      data: {
        contractId: contractB.contractId,
        kind: 'FHO',
        eventDate: dateOnly(addDays(today, -2)),
        status: 'CONFIRMED',
        createdByUserId: pm.userId,
        confirmedByUserId: fin.userId,
        confirmedAt: new Date(),
      },
    });
    await prisma.paymentCertificate.create({
      data: {
        contractId: contractB.contractId,
        contractVersionId: versionB.id,
        kind: 'RETENTION_RELEASE',
        releaseMilestone: 'FHO',
        releaseAmount: 1_000_000n,
        certificateNo: 'PC-REL-FHO-1',
        invoiceNo: 'INV-REL-FHO-1',
        issueDate: dateOnly(today),
        dueDate: dateOnly(addDays(today, 30)),
        invoiceDpp: 1_000_000n,
        netPayable: 1_000_000n,
      },
    });
    await prisma.handoverEvent.create({
      data: {
        contractId: contractA.contractId,
        kind: 'PHO',
        eventDate: dateOnly(addDays(today, 1)),
        status: 'PENDING_OWNER',
        createdByUserId: pm.userId,
      },
    });

    // Another tenant with seeded facts that must never appear in our dashboard.
    const other = await registerAdmin('DashboardLain');
    const otherProject = await prisma.project.create({
      data: { contractorOrgId: other.orgId, code: `PRJ-OTHER-${suffix().slice(-5)}`, name: 'Lain' },
    });
    const otherContract = await prisma.contract.create({
      data: {
        projectId: otherProject.id,
        contractorOrgId: other.orgId,
        number: `KTR-OTHER-${suffix().slice(-5)}`,
        title: 'Kontrak Lain',
        status: 'ACTIVE',
        baselineContractSum: 100_000_000n,
        startDate: dateOnly('2026-01-01'),
        plannedCompletionDate: dateOnly('2027-12-31'),
      },
    });
    await prisma.paymentCertificate.create({
      data: {
        contractId: otherContract.id,
        kind: 'PROGRESS',
        certificateNo: 'PC-OTHER-1',
        invoiceNo: 'INV-OTHER-1',
        issueDate: dateOnly(addDays(today, -40)),
        dueDate: dateOnly(addDays(today, -10)),
        netPayable: 9_000_000n,
      },
    });
    await prisma.retentionLedgerEntry.create({
      data: {
        contractId: otherContract.id,
        entryType: 'WITHHELD',
        amount: 2_000_000n,
      },
    });
    await prisma.handoverEvent.create({
      data: {
        contractId: otherContract.id,
        kind: 'PHO',
        eventDate: dateOnly(addDays(today, -5)),
        status: 'CONFIRMED',
      },
    });
    await prisma.handoverEvent.create({
      data: {
        contractId: otherContract.id,
        kind: 'FHO',
        eventDate: dateOnly(addDays(today, -1)),
        status: 'PENDING_OWNER',
      },
    });
    const otherPeriod = await prisma.billingPeriod.create({
      data: {
        contractId: otherContract.id,
        sequence: 1,
        label: 'Termin Lain',
        startDate: dateOnly('2026-01-01'),
        endDate: dateOnly('2026-01-31'),
        cutoffDate: dateOnly('2026-01-31'),
      },
    });
    await prisma.paymentApplication.create({
      data: {
        contractId: otherContract.id,
        periodId: otherPeriod.id,
        number: 'PA-OTHER-1',
        status: 'DRAFT',
      },
    });

    const pmDashboard = await request(app.getHttpServer())
      .get('/api/v1/dashboard')
      .set('Cookie', pm.cookie);
    expect(pmDashboard.status).toBe(200);
    expect(pmDashboard.body).toMatchObject({
      asOf: today,
      organizationId: admin.orgId,
      counts: {
        pendingApprovals: 1,
        staleApplications: 1,
        overdueCertificates: 1,
        retentionReady: 1,
        pendingHandoverEvents: 1,
        draftApplications: 1,
      },
    });
    expect(pmDashboard.body.pendingApprovals).toEqual([
      expect.objectContaining({
        requestId: requestBId,
        entityType: 'PAYMENT_APPLICATION',
        entityId: draftB.body.id,
        contractId: contractB.contractId,
        contractNumber: contractB.contractNumber,
        currentStepNo: 1,
        requiredRole: 'PROJECT_MANAGER',
        revisionNo: 1,
      }),
    ]);
    expect(pmDashboard.body.draftApplications).toEqual([
      expect.objectContaining({
        applicationId: draftAId,
        number: draftA.body.number,
        status: 'DRAFT',
        contractId: contractA.contractId,
        contractNumber: contractA.contractNumber,
        periodLabel: 'Termin A',
      }),
    ]);
    expect(pmDashboard.body.staleApplications).toEqual([
      expect.objectContaining({
        applicationId: draftAId,
        number: draftA.body.number,
        status: 'DRAFT',
        contractId: contractA.contractId,
        contractNumber: contractA.contractNumber,
        staleFlags: ['MEASUREMENT_STALE'],
      }),
    ]);
    expect(pmDashboard.body.overdueCertificates).toEqual([
      expect.objectContaining({
        certificateNo: 'PC-OVERDUE-1',
        invoiceNo: 'INV-OVERDUE-1',
        kind: 'PROGRESS',
        contractId: contractB.contractId,
        contractNumber: contractB.contractNumber,
        dueDate: addDays(today, -10),
        netPayable: 50_000_000,
        paidAmount: 0,
        outstanding: 50_000_000,
        daysOverdue: 10,
      }),
    ]);
    expect(pmDashboard.body.retentionReady).toEqual([
      expect.objectContaining({
        contractId: contractB.contractId,
        contractNumber: contractB.contractNumber,
        milestone: 'PHO',
        heldBalance: 5_000_000,
      }),
    ]);
    expect(pmDashboard.body.pendingHandoverEvents).toEqual([
      expect.objectContaining({
        contractId: contractA.contractId,
        contractNumber: contractA.contractNumber,
        kind: 'PHO',
        eventDate: addDays(today, 1),
      }),
    ]);
    const serialized = JSON.stringify(pmDashboard.body);
    expect(serialized).not.toContain('KTR-OTHER');
    expect(serialized).not.toContain('PC-OTHER-1');
    expect(serialized).not.toContain('PA-OTHER-1');

    const finDashboard = await request(app.getHttpServer())
      .get('/api/v1/dashboard')
      .set('Cookie', fin.cookie);
    expect(finDashboard.status).toBe(200);
    expect(finDashboard.body.counts.pendingApprovals).toBe(0);
    expect(finDashboard.body.pendingApprovals).toEqual([]);
    expect(finDashboard.body.counts.draftApplications).toBe(1);
    expect(finDashboard.body.counts.overdueCertificates).toBe(1);
    expect(finDashboard.body.counts.retentionReady).toBe(1);
    expect(finDashboard.body.counts.pendingHandoverEvents).toBe(1);

    const qsDashboard = await request(app.getHttpServer())
      .get('/api/v1/dashboard')
      .set('Cookie', qs.cookie);
    expect(qsDashboard.status).toBe(200);
    expect(qsDashboard.body.counts.pendingApprovals).toBe(0);
    expect(qsDashboard.body.counts.staleApplications).toBe(1);

    const otherDashboard = await request(app.getHttpServer())
      .get('/api/v1/dashboard')
      .set('Cookie', other.cookie);
    expect(otherDashboard.status).toBe(200);
    expect(otherDashboard.body.counts).toMatchObject({
      draftApplications: 1,
      overdueCertificates: 1,
      retentionReady: 1,
      pendingHandoverEvents: 1,
    });
    expect(otherDashboard.body.draftApplications[0]).toMatchObject({
      contractNumber: otherContract.number,
    });
    expect(otherDashboard.body.overdueCertificates[0]).toMatchObject({
      certificateNo: 'PC-OTHER-1',
      contractNumber: otherContract.number,
    });
    expect(otherDashboard.body.retentionReady[0]).toMatchObject({
      contractNumber: otherContract.number,
      milestone: 'PHO',
      heldBalance: 2_000_000,
    });
    expect(otherDashboard.body.pendingHandoverEvents[0]).toMatchObject({
      contractNumber: otherContract.number,
      kind: 'FHO',
    });
    expect(JSON.stringify(otherDashboard.body)).not.toContain(contractA.contractNumber);
    expect(JSON.stringify(otherDashboard.body)).not.toContain(contractB.contractNumber);

    const ownerUser = await prisma.user.create({
      data: {
        email: `owner-dash-${suffix()}@situpay.test`,
        name: 'Owner Dash',
        passwordHash: await passwords.hash('OwnerDemo123!'),
      },
    });
    await prisma.membership.create({
      data: {
        userId: ownerUser.id,
        organizationId: ownerOrg.id,
        roles: { create: [{ role: 'OWNER_REVIEWER' }] },
      },
    });
    const ownerLogin = await request(app.getHttpServer())
      .post('/api/v1/auth/login')
      .set(WEB_HEADERS)
      .send({ email: ownerUser.email, password: 'OwnerDemo123!' });
    const ownerForbidden = await request(app.getHttpServer())
      .get('/api/v1/dashboard')
      .set('Cookie', extractSessionCookie(ownerLogin.headers['set-cookie']));
    expect(ownerForbidden.status).toBe(403);
    const unauth = await request(app.getHttpServer()).get('/api/v1/dashboard');
    expect(unauth.status).toBe(401);
  });
});
