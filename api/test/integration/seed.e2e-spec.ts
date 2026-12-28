import { createHash, randomUUID } from 'node:crypto';
import type { NestExpressApplication } from '@nestjs/platform-express';
import request from 'supertest';
import { DEMO_ACCOUNTS, DEMO_PASSWORD, runSeed } from '../../prisma/seed';
import { WorkerService } from '../../src/modules/jobs/worker.service';
import { RateLimitService } from '../../src/platform/http/rate-limit.service';
import { PrismaService } from '../../src/platform/prisma/prisma.service';
import { createTestApp, extractSessionCookie, resetDatabase, WEB_HEADERS } from '../test-app';

const SEED_TABLES = [
  'organizations',
  'users',
  'memberships',
  'membership_roles',
  'projects',
  'project_owner_access',
  'contracts',
  'contract_versions',
  'sov_items',
  'advance_ledger_entries',
  'billing_periods',
  'progress_measurements',
  'progress_measurement_lines',
  'payment_applications',
  'payment_application_revisions',
  'application_lines',
  'application_adjustments',
  'payment_certificates',
  'certificate_lines',
  'retention_ledger_entries',
  'payments',
  'payment_allocations',
  'handover_events',
  'approval_requests',
  'approval_steps',
  'tax_rule_sets',
  'audit_events',
  'notifications',
  'number_sequences',
  'documents',
  'jobs',
  'invitations',
  'sessions',
  'idempotency_keys',
  'policy_presets',
  'change_orders',
  'change_order_lines',
  'sov_imports',
] as const;

async function databaseDigest(prisma: PrismaService): Promise<string> {
  const hash = createHash('sha256');
  for (const table of SEED_TABLES) {
    const rows = await prisma.$queryRawUnsafe<{ row: unknown }[]>(
      `SELECT row_to_json(t) AS row FROM "${table}" t`,
    );
    const serialized = rows.map((entry) => JSON.stringify(entry.row)).sort();
    hash.update(`${table}:${serialized.join('|')}\n`);
  }
  return hash.digest('hex');
}

describe('Deterministic demo seed, reset & demo accounts (e2e)', () => {
  let app: NestExpressApplication;
  let prisma: PrismaService;
  let rateLimit: RateLimitService;
  let worker: WorkerService;

  beforeAll(async () => {
    const created = await createTestApp();
    app = created.app;
    prisma = created.prisma;
    rateLimit = app.get(RateLimitService);
    worker = app.get(WorkerService);
  });

  afterAll(async () => {
    await app.close();
  });

  async function login(email: string): Promise<{ cookie: string }> {
    rateLimit.reset();
    const response = await request(app.getHttpServer())
      .post('/api/v1/auth/login')
      .set(WEB_HEADERS)
      .send({ email, password: DEMO_PASSWORD });
    expect(response.status).toBe(200);
    return { cookie: extractSessionCookie(response.headers['set-cookie']) };
  }

  it('produces identical data on two clean seeds and lets demo accounts run the flow without setup', async () => {
    const first = await runSeed(prisma, { reset: true });
    expect(first.seeded).toBe(true);
    const digestFirst = await databaseDigest(prisma);

    const second = await runSeed(prisma, { reset: true });
    expect(second.seeded).toBe(true);
    const digestSecond = await databaseDigest(prisma);
    expect(digestSecond).toBe(digestFirst);

    const skip = await runSeed(prisma, { reset: false });
    expect(skip.seeded).toBe(false);
    expect(await databaseDigest(prisma)).toBe(digestFirst);

    const counts = {
      organizations: await prisma.organization.count(),
      ownerOrganizations: await prisma.organization.count({ where: { type: 'OWNER' } }),
      users: await prisma.user.count(),
      projects: await prisma.project.count(),
      contracts: await prisma.contract.count({ where: { status: 'ACTIVE' } }),
      sovItems: await prisma.sovItem.count(),
      periods: await prisma.billingPeriod.count(),
      certificates: await prisma.paymentCertificate.count(),
      payments: await prisma.payment.count(),
      allocations: await prisma.paymentAllocation.count(),
      handovers: await prisma.handoverEvent.count(),
      certifiedApplications: await prisma.paymentApplication.count({
        where: { status: 'CERTIFIED' },
      }),
      ownerReviewApplications: await prisma.paymentApplication.count({
        where: { status: 'OWNER_REVIEW' },
      }),
    };
    expect(counts).toEqual({
      organizations: 3,
      ownerOrganizations: 2,
      users: 8,
      projects: 2,
      contracts: 2,
      sovItems: 33,
      periods: 4,
      certificates: 3,
      payments: 1,
      allocations: 1,
      handovers: 1,
      certifiedApplications: 3,
      ownerReviewApplications: 1,
    });
    const privateSov = await prisma.sovItem.count({
      where: { contract: { number: 'KTR-SWASTA-01' } },
    });
    expect(privateSov).toBe(20);
    const handover = await prisma.handoverEvent.findFirstOrThrow();
    expect(handover).toMatchObject({ kind: 'PHO', status: 'PENDING_OWNER' });
    const users = await prisma.user.findMany({ select: { email: true } });
    expect(users.every((user) => user.email.endsWith('.test'))).toBe(true);
    expect(DEMO_ACCOUNTS).toHaveLength(8);

    for (const account of DEMO_ACCOUNTS) {
      await login(account.email);
    }
    const admin = await login('admin@situpay.test');
    const adminMe = await request(app.getHttpServer())
      .get('/api/v1/auth/me')
      .set('Cookie', admin.cookie);
    expect(adminMe.status).toBe(200);
    expect(adminMe.body.activeOrganization.name).toBe('PT Situpay Konstruksi (sintetis)');
    const adminProjects = await request(app.getHttpServer())
      .get('/api/v1/projects')
      .set('Cookie', admin.cookie);
    expect(adminProjects.status).toBe(200);
    expect(adminProjects.body.map((project: { code: string }) => project.code).sort()).toEqual([
      'PRJ-PEMERINTAH-01',
      'PRJ-SWASTA-01',
    ]);
    const privateProject = adminProjects.body.find(
      (project: { code: string }) => project.code === 'PRJ-SWASTA-01',
    );
    const privateContractId = privateProject.contracts[0].id as string;

    const ownerPrivate = await login('owner.reviewer@klien.test');
    const ownerPrivateProjects = await request(app.getHttpServer())
      .get('/api/v1/projects')
      .set('Cookie', ownerPrivate.cookie);
    expect(ownerPrivateProjects.status).toBe(200);
    expect(ownerPrivateProjects.body).toHaveLength(1);
    expect(ownerPrivateProjects.body[0].code).toBe('PRJ-SWASTA-01');
    const ownerActivity = await request(app.getHttpServer())
      .get('/api/v1/portal/activity')
      .set('Cookie', ownerPrivate.cookie);
    expect(ownerActivity.status).toBe(200);
    expect(ownerActivity.body.length).toBeGreaterThanOrEqual(6);
    const ownerNotifications = await request(app.getHttpServer())
      .get('/api/v1/notifications')
      .set('Cookie', ownerPrivate.cookie);
    expect(ownerNotifications.status).toBe(200);
    expect(ownerNotifications.body.unreadCount).toBe(1);
    const ownerCertificates = await request(app.getHttpServer())
      .get(`/api/v1/contracts/${privateContractId}/certificates`)
      .set('Cookie', ownerPrivate.cookie);
    expect(ownerCertificates.status).toBe(200);
    expect(ownerCertificates.body).toHaveLength(2);
    expect(ownerCertificates.body[0].paymentStatus).toBe('PAID');
    expect(ownerCertificates.body[0].outstanding).toBe(0);
    expect(ownerCertificates.body[1].paymentStatus).toBe('UNPAID');
    expect(ownerCertificates.body[1].outstanding).toBe(ownerCertificates.body[1].netPayable);

    const ownerGovernment = await login('owner.reviewer@pemerintah.test');
    const ownerGovernmentProjects = await request(app.getHttpServer())
      .get('/api/v1/projects')
      .set('Cookie', ownerGovernment.cookie);
    expect(ownerGovernmentProjects.body).toHaveLength(1);
    expect(ownerGovernmentProjects.body[0].code).toBe('PRJ-PEMERINTAH-01');
    const governmentContractId = ownerGovernmentProjects.body[0].contracts[0].id as string;
    const ownerHandovers = await request(app.getHttpServer())
      .get(`/api/v1/contracts/${governmentContractId}/handover-events`)
      .set('Cookie', ownerGovernment.cookie);
    expect(ownerHandovers.status).toBe(200);
    expect(ownerHandovers.body).toHaveLength(1);
    expect(ownerHandovers.body[0]).toMatchObject({ kind: 'PHO', status: 'PENDING_OWNER' });

    // Owner can certify the seeded OWNER_REVIEW application without manual setup.
    const ownerPendingApps = await request(app.getHttpServer())
      .get(`/api/v1/contracts/${privateContractId}/payment-applications?status=OWNER_REVIEW`)
      .set('Cookie', ownerPrivate.cookie);
    expect(ownerPendingApps.status).toBe(200);
    expect(ownerPendingApps.body).toHaveLength(1);
    const pendingApp = ownerPendingApps.body[0] as {
      id: string;
      number: string;
      currentRevision: {
        lines: {
          sovItemId: string;
          measurementMode: 'QUANTITY' | 'WEIGHT';
          claimedCumQty: string | null;
          claimedCumBp: number | null;
        }[];
      };
    };
    expect(pendingApp.number).toBe('PA-KTR-SWASTA-01-3');
    const certifiedLines = pendingApp.currentRevision.lines.map((line) =>
      line.measurementMode === 'QUANTITY'
        ? { sovItemId: line.sovItemId, certifiedCumQty: line.claimedCumQty }
        : { sovItemId: line.sovItemId, certifiedCumBp: line.claimedCumBp },
    );
    const certify = await request(app.getHttpServer())
      .post(`/api/v1/payment-applications/${pendingApp.id}/owner-decision`)
      .set(WEB_HEADERS)
      .set('Cookie', ownerPrivate.cookie)
      .set('Idempotency-Key', `idem-seed-certify-${randomUUID()}`)
      .send({ decision: 'CERTIFY', comment: 'Disetujui pada data demo', certifiedLines });
    expect(certify.status).toBe(200);
    expect(certify.body.status).toBe('CERTIFIED');
    expect(certify.body.certificate).toMatchObject({
      certificateNo: 'PC-KTR-SWASTA-01-3',
      invoiceNo: 'INV-KTR-SWASTA-01-3',
    });
    const newCertificateId = certify.body.certificate.id as string;
    const certificateDocuments = await prisma.document.findMany({
      where: { entityType: 'PaymentCertificate', entityId: newCertificateId },
    });
    expect(certificateDocuments).toHaveLength(2);
    expect(certificateDocuments.every((document) => document.status === 'PENDING')).toBe(true);
    const certificateJobs = await prisma.job.count({
      where: { type: 'DOCUMENT_RENDER', status: 'PENDING' },
    });
    expect(certificateJobs).toBe(2);

    // Seeded tax rule set, numbering, ledger and policy allow the worker to finish the flow.
    for (let processed = 0; processed < 20; processed += 1) {
      if ((await worker.runOnce()) === 0) {
        break;
      }
    }
    const rendered = await prisma.document.findMany({
      where: { entityType: 'PaymentCertificate', entityId: newCertificateId },
    });
    expect(rendered.every((document) => document.status === 'READY')).toBe(true);
    const renderedDoc = rendered[0];
    expect(renderedDoc).toBeTruthy();
    const download = await request(app.getHttpServer())
      .get(`/api/v1/documents/${renderedDoc?.id ?? ''}/download`)
      .set('Cookie', ownerPrivate.cookie);
    expect(download.status).toBe(302);
    expect(String(download.headers.location)).toContain('expires=');
  });

  it('refuses to seed over non-demo data without reset, and replaces a bare auto-created tax seed', async () => {
    await resetDatabase(prisma);
    await prisma.organization.create({
      data: { type: 'CONTRACTOR', name: 'PT Non Seed' },
    });
    await expect(runSeed(prisma, { reset: false })).rejects.toThrow(/non-seed/);

    await resetDatabase(prisma);
    await prisma.taxRuleSet.create({
      data: {
        code: 'ID_2026_V1',
        name: 'Auto seed',
        effectiveFrom: new Date('2026-01-01T00:00:00.000Z'),
        effectiveTo: null,
        ppnRateBp: 1200,
        ppnDppFactorNum: 11,
        ppnDppFactorDen: 12,
        pphRatesBp: { SMALL_SBU: 175, OTHER_SBU: 265, NO_SBU: 400, INTEGRATED_SBU: 265 },
      },
    });
    const seeded = await runSeed(prisma, { reset: false });
    expect(seeded.seeded).toBe(true);
    expect(await prisma.organization.count()).toBe(3);
    const tax = await prisma.taxRuleSet.findUniqueOrThrow({ where: { code: 'ID_2026_V1' } });
    expect(tax.name).toBe('Indonesia 2026 — PPN 12% DPP 11/12, PPh PP 9/2022');
  });
});
