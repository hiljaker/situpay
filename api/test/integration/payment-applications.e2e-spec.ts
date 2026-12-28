import { randomUUID } from 'node:crypto';
import { Prisma } from '@prisma/client';
import type { NestExpressApplication } from '@nestjs/platform-express';
import request from 'supertest';
import { RateLimitService } from '../../src/platform/http/rate-limit.service';
import { PrismaService } from '../../src/platform/prisma/prisma.service';
import { PasswordService } from '../../src/platform/security/password.service';
import { createTestApp, extractSessionCookie, resetDatabase, WEB_HEADERS } from '../test-app';

type MemberRole = 'QS_ENGINEER' | 'PROJECT_MANAGER' | 'FINANCE_AR';

describe('Payment application draft, adjustments & preview (e2e)', () => {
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
  const todayGmt7 = () => new Date(Date.now() + 7 * 60 * 60 * 1000).toISOString().slice(0, 10);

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

  async function setup(options: { withMeasurement?: boolean } = {}) {
    const admin = await registerAdmin('Pengajuan');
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
        name: 'Proyek Pengajuan',
        ownerOrgId: ownerOrg.id,
      });
    expect(project.status).toBe(201);
    const contractNumber = `KTR-PA-${suffix().slice(-6)}`;
    const contract = await request(app.getHttpServer())
      .post(`/api/v1/projects/${project.body.id as string}/contracts`)
      .set(WEB_HEADERS)
      .set('Cookie', admin.cookie)
      .send({
        number: contractNumber,
        title: 'Kontrak Pengajuan',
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
    const version0 = activate.body.versions[0] as {
      id: string;
      contractSum: number;
      policy: unknown;
    };
    const period = await request(app.getHttpServer())
      .post(`/api/v1/contracts/${contractId}/periods`)
      .set(WEB_HEADERS)
      .set('Cookie', fin.cookie)
      .send({ label: 'Termin 1 — Januari 2026', startDate: '2026-01-01', endDate: '2026-01-31' });
    expect(period.status).toBe(201);
    const periodId = period.body.id as string;

    let measurementId: string | null = null;
    if (options.withMeasurement !== false) {
      const measurement = await request(app.getHttpServer())
        .post(`/api/v1/periods/${periodId}/measurements`)
        .set(WEB_HEADERS)
        .set('Cookie', qs.cookie)
        .send({});
      expect(measurement.status).toBe(201);
      measurementId = measurement.body.id as string;
      const saved = await request(app.getHttpServer())
        .put(`/api/v1/measurements/${measurementId}/lines`)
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
        .post(`/api/v1/measurements/${measurementId}/confirm`)
        .set(WEB_HEADERS)
        .set('Cookie', pm.cookie)
        .set('Idempotency-Key', `idem-conf-${randomUUID()}`)
        .send({});
      expect(confirmed.status).toBe(200);
    }

    const certificate = await prisma.paymentCertificate.create({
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

    return {
      admin,
      qs,
      pm,
      fin,
      contractId,
      contractNumber,
      periodId,
      measurementId,
      version0,
      certificateId: certificate.id,
      quantityItemId: quantityItem.body.id as string,
      weightItemId: weightItem.body.id as string,
    };
  }

  function createDraft(cookie: string, periodId: string) {
    return request(app.getHttpServer())
      .post(`/api/v1/periods/${periodId}/payment-applications`)
      .set(WEB_HEADERS)
      .set('Cookie', cookie)
      .send({});
  }

  function updateDraft(cookie: string, applicationId: string, body: Record<string, unknown>) {
    return request(app.getHttpServer())
      .put(`/api/v1/payment-applications/${applicationId}/draft`)
      .set(WEB_HEADERS)
      .set('Cookie', cookie)
      .send(body);
  }

  it('creates a draft prefilled from CONFIRMED measurement and previous certificate, with claim bounds', async () => {
    const ctx = await setup();

    const finCreate = await createDraft(ctx.fin.cookie, ctx.periodId);
    expect(finCreate.status).toBe(403);

    const created = await createDraft(ctx.qs.cookie, ctx.periodId);
    expect(created.status).toBe(201);
    expect(created.body).toMatchObject({
      contractId: ctx.contractId,
      periodId: ctx.periodId,
      number: `PA-${ctx.contractNumber}-1`,
      kind: 'PROGRESS',
      status: 'DRAFT',
      currentRevisionNo: 1,
      submittedAt: null,
    });
    expect(created.body.currentRevision).toMatchObject({
      revisionNo: 1,
      contractVersionId: ctx.version0.id,
      contractVersionNo: 0,
      measurementId: ctx.measurementId,
      measurementRevisionNo: 1,
      staleFlags: [],
      isStale: false,
      adjustments: [],
    });
    const applicationId = created.body.id as string;

    expect(created.body.currentRevision.lines).toEqual([
      expect.objectContaining({
        code: '1.1',
        claimedCumQty: '60',
        claimedCumBp: null,
        claimedCumValue: 600_000_000,
        prevCertifiedCumQty: '20',
        prevCertifiedCumBp: null,
        prevCertifiedCumValue: 200_000_000,
      }),
      expect.objectContaining({
        code: '2.1',
        claimedCumQty: null,
        claimedCumBp: 3000,
        claimedCumValue: -30_000_000,
        prevCertifiedCumQty: null,
        prevCertifiedCumBp: 1000,
        prevCertifiedCumValue: -10_000_000,
      }),
    ]);
    expect(created.body.totals).toEqual({
      claimedCumValue: 570_000_000,
      prevCertifiedCumValue: 190_000_000,
      claimedCurrentValue: 380_000_000,
    });

    const duplicate = await createDraft(ctx.pm.cookie, ctx.periodId);
    expect(duplicate.status).toBe(409);
    expect(duplicate.body.error.code).toBe('APPLICATION_ACTIVE_EXISTS');

    const partialUpdate = await updateDraft(ctx.qs.cookie, applicationId, {
      lines: [
        { sovItemId: ctx.quantityItemId, claimedCumQty: '50' },
        { sovItemId: ctx.weightItemId, claimedCumBp: 2500 },
      ],
    });
    expect(partialUpdate.status).toBe(200);
    expect(partialUpdate.body.currentRevision.lines[0]).toMatchObject({
      claimedCumQty: '50',
      claimedCumValue: 500_000_000,
    });
    expect(partialUpdate.body.currentRevision.lines[1]).toMatchObject({
      claimedCumBp: 2500,
      claimedCumValue: -25_000_000,
    });

    const aboveEarned = await updateDraft(ctx.qs.cookie, applicationId, {
      lines: [{ sovItemId: ctx.quantityItemId, claimedCumQty: '60.0001' }],
    });
    expect(aboveEarned.status).toBe(409);
    expect(aboveEarned.body.error.code).toBe('CLAIM_ABOVE_EARNED');
    expect(aboveEarned.body.error.details).toEqual([
      expect.objectContaining({
        field: 'lines.0.claimedCumQty',
        reason: 'above_earned',
        code: '1.1',
        earnedProgress: '60',
      }),
    ]);

    const aboveEarnedWeight = await updateDraft(ctx.qs.cookie, applicationId, {
      lines: [{ sovItemId: ctx.weightItemId, claimedCumBp: 3001 }],
    });
    expect(aboveEarnedWeight.status).toBe(409);
    expect(aboveEarnedWeight.body.error.code).toBe('CLAIM_ABOVE_EARNED');
    expect(aboveEarnedWeight.body.error.details).toEqual([
      expect.objectContaining({
        field: 'lines.0.claimedCumBp',
        reason: 'above_earned',
        earnedProgress: 3000,
      }),
    ]);

    const belowCertified = await updateDraft(ctx.qs.cookie, applicationId, {
      lines: [{ sovItemId: ctx.quantityItemId, claimedCumQty: '19.9999' }],
    });
    expect(belowCertified.status).toBe(409);
    expect(belowCertified.body.error.code).toBe('CLAIM_BELOW_CERTIFIED');
    expect(belowCertified.body.error.details).toEqual([
      expect.objectContaining({
        field: 'lines.0.claimedCumQty',
        reason: 'below_certified',
        certifiedProgress: '20',
      }),
    ]);

    const belowCertifiedWeight = await updateDraft(ctx.qs.cookie, applicationId, {
      lines: [{ sovItemId: ctx.weightItemId, claimedCumBp: 999 }],
    });
    expect(belowCertifiedWeight.status).toBe(409);
    expect(belowCertifiedWeight.body.error.code).toBe('CLAIM_BELOW_CERTIFIED');

    const wrongMode = await updateDraft(ctx.qs.cookie, applicationId, {
      lines: [{ sovItemId: ctx.quantityItemId, claimedCumBp: 100 }],
    });
    expect(wrongMode.status).toBe(409);
    expect(wrongMode.body.error.code).toBe('CLAIM_VALUE_INVALID');

    const outOfRange = await updateDraft(ctx.qs.cookie, applicationId, {
      lines: [{ sovItemId: ctx.weightItemId, claimedCumBp: 10001 }],
    });
    expect(outOfRange.status).toBe(409);
    expect(outOfRange.body.error.code).toBe('CLAIM_VALUE_INVALID');

    const atPrevBoundary = await updateDraft(ctx.qs.cookie, applicationId, {
      lines: [
        { sovItemId: ctx.quantityItemId, claimedCumQty: '20' },
        { sovItemId: ctx.weightItemId, claimedCumBp: 1000 },
      ],
    });
    expect(atPrevBoundary.status).toBe(200);
    expect(atPrevBoundary.body.totals).toMatchObject({
      claimedCumValue: 190_000_000,
      claimedCurrentValue: 0,
    });

    const atEarnedBoundary = await updateDraft(ctx.qs.cookie, applicationId, {
      lines: [
        { sovItemId: ctx.quantityItemId, claimedCumQty: '60' },
        { sovItemId: ctx.weightItemId, claimedCumBp: 3000 },
      ],
    });
    expect(atEarnedBoundary.status).toBe(200);

    const emptyPatch = await updateDraft(ctx.qs.cookie, applicationId, {});
    expect(emptyPatch.status).toBe(400);

    const finUpdate = await updateDraft(ctx.fin.cookie, applicationId, {
      lines: [{ sovItemId: ctx.quantityItemId, claimedCumQty: '50' }],
    });
    expect(finUpdate.status).toBe(403);

    const list = await request(app.getHttpServer())
      .get(`/api/v1/contracts/${ctx.contractId}/payment-applications`)
      .set('Cookie', ctx.fin.cookie);
    expect(list.status).toBe(200);
    expect(list.body).toHaveLength(1);
    const filtered = await request(app.getHttpServer())
      .get(
        `/api/v1/contracts/${ctx.contractId}/payment-applications?periodId=${ctx.periodId}&status=DRAFT`,
      )
      .set('Cookie', ctx.admin.cookie);
    expect(filtered.status).toBe(200);
    expect(filtered.body).toHaveLength(1);
    const invalidQuery = await request(app.getHttpServer())
      .get(`/api/v1/contracts/${ctx.contractId}/payment-applications?status=UNKNOWN`)
      .set('Cookie', ctx.admin.cookie);
    expect(invalidQuery.status).toBe(400);

    const detail = await request(app.getHttpServer())
      .get(`/api/v1/payment-applications/${applicationId}`)
      .set('Cookie', ctx.admin.cookie);
    expect(detail.status).toBe(200);
    expect(detail.body.number).toBe(`PA-${ctx.contractNumber}-1`);

    const other = await registerAdmin('PengajuanLain');
    const otherQs = await loginAs(other.orgId, ['QS_ENGINEER']);
    for (const response of [
      await request(app.getHttpServer())
        .get(`/api/v1/payment-applications/${applicationId}`)
        .set('Cookie', otherQs.cookie),
      await request(app.getHttpServer())
        .get(`/api/v1/contracts/${ctx.contractId}/payment-applications`)
        .set('Cookie', otherQs.cookie),
      await updateDraft(otherQs.cookie, applicationId, {
        lines: [{ sovItemId: ctx.quantityItemId, claimedCumQty: '50' }],
      }),
    ]) {
      expect(response.status).toBe(404);
    }
  });

  it('validates and replaces adjustments then previews the engine estimate without side effects', async () => {
    const ctx = await setup();
    const created = await createDraft(ctx.qs.cookie, ctx.periodId);
    expect(created.status).toBe(201);
    const applicationId = created.body.id as string;

    await updateDraft(ctx.qs.cookie, applicationId, {
      lines: [
        { sovItemId: ctx.quantityItemId, claimedCumQty: '50' },
        { sovItemId: ctx.weightItemId, claimedCumBp: 2500 },
      ],
    });

    const shortDescription = await request(app.getHttpServer())
      .put(`/api/v1/payment-applications/${applicationId}/draft`)
      .set(WEB_HEADERS)
      .set('Cookie', ctx.qs.cookie)
      .send({
        adjustments: [
          {
            category: 'PENALTY',
            description: 'pendek',
            amount: -1_000_000,
            affectsInvoiceDpp: false,
          },
        ],
      });
    expect(shortDescription.status).toBe(400);

    const whitespaceDescription = await updateDraft(ctx.qs.cookie, applicationId, {
      adjustments: [
        {
          category: 'PENALTY',
          description: '       abc',
          amount: -1_000_000,
          affectsInvoiceDpp: false,
        },
      ],
    });
    expect(whitespaceDescription.status).toBe(400);
    expect(whitespaceDescription.body.error.details).toEqual([
      expect.objectContaining({ field: 'adjustments.0.description', reason: 'invalid_length' }),
    ]);

    const zeroAmount = await updateDraft(ctx.qs.cookie, applicationId, {
      adjustments: [
        {
          category: 'OTHER',
          description: 'Adjustment nol rupiah',
          amount: 0,
          affectsInvoiceDpp: true,
        },
      ],
    });
    expect(zeroAmount.status).toBe(400);
    expect(zeroAmount.body.error.details).toEqual([
      expect.objectContaining({ field: 'adjustments.0.amount', reason: 'must_not_be_zero' }),
    ]);

    const badReference = await updateDraft(ctx.qs.cookie, applicationId, {
      adjustments: [
        {
          category: 'CORRECTION',
          description: 'Koreksi dengan referensi salah',
          amount: 1_000_000,
          affectsInvoiceDpp: true,
          referenceCertificateId: randomUUID(),
        },
      ],
    });
    expect(badReference.status).toBe(400);
    expect(badReference.body.error.details).toEqual([
      expect.objectContaining({
        field: 'adjustments.0.referenceCertificateId',
        reason: 'not_found_on_contract',
      }),
    ]);

    const tooMany = await updateDraft(ctx.qs.cookie, applicationId, {
      adjustments: Array.from({ length: 51 }, (_, index) => ({
        category: 'OTHER',
        description: `Adjustment nomor ${index + 1}`,
        amount: 1_000,
        affectsInvoiceDpp: true,
      })),
    });
    expect(tooMany.status).toBe(400);

    const withAdjustments = await updateDraft(ctx.qs.cookie, applicationId, {
      adjustments: [
        {
          category: 'CORRECTION',
          description: 'Koreksi volume opname periode lalu',
          amount: 10_000_000,
          affectsInvoiceDpp: true,
          referenceCertificateId: ctx.certificateId,
          metadata: { note: 'koreksi' },
          sortOrder: 1,
        },
        {
          category: 'PENALTY',
          description: 'Denda keterlambatan lima hari',
          amount: -5_000_000,
          affectsInvoiceDpp: false,
          sortOrder: 2,
        },
      ],
    });
    expect(withAdjustments.status).toBe(200);
    expect(withAdjustments.body.currentRevision.adjustments).toEqual([
      expect.objectContaining({
        category: 'CORRECTION',
        description: 'Koreksi volume opname periode lalu',
        amount: 10_000_000,
        affectsInvoiceDpp: true,
        referenceCertificateId: ctx.certificateId,
        metadata: { note: 'koreksi' },
      }),
      expect.objectContaining({
        category: 'PENALTY',
        description: 'Denda keterlambatan lima hari',
        amount: -5_000_000,
        affectsInvoiceDpp: false,
        referenceCertificateId: null,
      }),
    ]);

    const certificateCountBefore = await prisma.paymentCertificate.count();
    const advanceCountBefore = await prisma.advanceLedgerEntry.count();
    const retentionCountBefore = await prisma.retentionLedgerEntry.count();
    const jobCountBefore = await prisma.job.count();
    const preview = await request(app.getHttpServer())
      .get(`/api/v1/payment-applications/${applicationId}/preview`)
      .set('Cookie', ctx.qs.cookie);
    expect(preview.status).toBe(200);
    expect(preview.body).toMatchObject({
      applicationId,
      revisionNo: 1,
      status: 'DRAFT',
      isEstimate: true,
      taxPointDate: todayGmt7(),
      taxRuleSet: expect.objectContaining({ code: 'ID_2026_V1', ppnRateBp: 1200 }),
      staleFlags: [],
      isStale: false,
      currentWorkValue: 285_000_000,
      advanceRecovery: 57_000_000,
      retentionWithheld: 14_250_000,
      retentionCapBasisContractSum: 900_000_000,
      retentionCapAmount: 45_000_000,
      adjustmentsInDpp: 10_000_000,
      adjustmentsPostTax: -5_000_000,
      invoiceDpp: 223_750_000,
      ppnBase: 223_750_000,
      ppnAmount: 24_612_500,
      ppnChargedToOwner: 24_612_500,
      pphRateBp: 265,
      pphAmount: 5_929_375,
      pphDeducted: 5_929_375,
      netPayable: 237_433_125,
    });
    expect(preview.body.estimateLabel).toContain('Estimasi');
    expect(preview.body.lines).toEqual([
      expect.objectContaining({
        code: '1.1',
        previousCertifiedCumValue: 200_000_000,
        claimedCumValue: 500_000_000,
        currentValue: 300_000_000,
      }),
      expect.objectContaining({
        code: '2.1',
        previousCertifiedCumValue: -10_000_000,
        claimedCumValue: -25_000_000,
        currentValue: -15_000_000,
      }),
    ]);
    expect(await prisma.paymentCertificate.count()).toBe(certificateCountBefore);
    expect(await prisma.advanceLedgerEntry.count()).toBe(advanceCountBefore);
    expect(await prisma.retentionLedgerEntry.count()).toBe(retentionCountBefore);
    expect(await prisma.job.count()).toBe(jobCountBefore);

    const finPreview = await request(app.getHttpServer())
      .get(`/api/v1/payment-applications/${applicationId}/preview`)
      .set('Cookie', ctx.fin.cookie);
    expect(finPreview.status).toBe(403);

    // Replace adjustments: only the penalty remains.
    const replaced = await updateDraft(ctx.qs.cookie, applicationId, {
      adjustments: [
        {
          category: 'PENALTY',
          description: 'Denda keterlambatan lima hari',
          amount: -5_000_000,
          affectsInvoiceDpp: false,
        },
      ],
    });
    expect(replaced.status).toBe(200);
    expect(replaced.body.currentRevision.adjustments).toHaveLength(1);
    const previewAfterReplace = await request(app.getHttpServer())
      .get(`/api/v1/payment-applications/${applicationId}/preview`)
      .set('Cookie', ctx.qs.cookie);
    expect(previewAfterReplace.body).toMatchObject({
      adjustmentsInDpp: 0,
      adjustmentsPostTax: -5_000_000,
      invoiceDpp: 213_750_000,
    });

    const negativeDpp = await updateDraft(ctx.qs.cookie, applicationId, {
      adjustments: [
        {
          category: 'CORRECTION',
          description: 'Koreksi negatif berlebihan',
          amount: -300_000_000,
          affectsInvoiceDpp: true,
        },
      ],
    });
    expect(negativeDpp.status).toBe(200);
    const guardedPreview = await request(app.getHttpServer())
      .get(`/api/v1/payment-applications/${applicationId}/preview`)
      .set('Cookie', ctx.qs.cookie);
    expect(guardedPreview.status).toBe(409);
    expect(guardedPreview.body.error.code).toBe('INVOICE_DPP_NEGATIVE');
  });

  it('flags stale revisions after measurement revision and contract version change, and rejects draft creation without CONFIRMED measurement', async () => {
    const ctx = await setup();
    const created = await createDraft(ctx.qs.cookie, ctx.periodId);
    expect(created.status).toBe(201);
    const applicationId = created.body.id as string;

    const revision2 = await request(app.getHttpServer())
      .post(`/api/v1/periods/${ctx.periodId}/measurements`)
      .set(WEB_HEADERS)
      .set('Cookie', ctx.qs.cookie)
      .send({});
    expect(revision2.status).toBe(201);
    expect(revision2.body.revisionNo).toBe(2);
    const lines = await request(app.getHttpServer())
      .put(`/api/v1/measurements/${revision2.body.id as string}/lines`)
      .set(WEB_HEADERS)
      .set('Cookie', ctx.qs.cookie)
      .send({
        lines: [
          { sovItemId: ctx.quantityItemId, cumQty: '60' },
          { sovItemId: ctx.weightItemId, cumPercentBp: 3000 },
        ],
      });
    expect(lines.status).toBe(200);
    const confirmed = await request(app.getHttpServer())
      .post(`/api/v1/measurements/${revision2.body.id as string}/confirm`)
      .set(WEB_HEADERS)
      .set('Cookie', ctx.pm.cookie)
      .set('Idempotency-Key', `idem-conf-${randomUUID()}`)
      .send({});
    expect(confirmed.status).toBe(200);

    const staleDetail = await request(app.getHttpServer())
      .get(`/api/v1/payment-applications/${applicationId}`)
      .set('Cookie', ctx.qs.cookie);
    expect(staleDetail.status).toBe(200);
    expect(staleDetail.body.currentRevision).toMatchObject({
      staleFlags: ['MEASUREMENT_STALE'],
      isStale: true,
    });
    const stalePreview = await request(app.getHttpServer())
      .get(`/api/v1/payment-applications/${applicationId}/preview`)
      .set('Cookie', ctx.qs.cookie);
    expect(stalePreview.status).toBe(200);
    expect(stalePreview.body).toMatchObject({
      staleFlags: ['MEASUREMENT_STALE'],
      isStale: true,
    });

    const updateStale = await updateDraft(ctx.qs.cookie, applicationId, {
      lines: [{ sovItemId: ctx.quantityItemId, claimedCumQty: '55' }],
    });
    expect(updateStale.status).toBe(200);
    expect(updateStale.body.currentRevision.staleFlags).toEqual(['MEASUREMENT_STALE']);

    // Simulate addendum contract version bump: current version differs from revision's version.
    const version1 = await prisma.contractVersion.create({
      data: {
        contractId: ctx.contractId,
        versionNo: 1,
        contractSum: 900_000_000n,
        policy: ctx.version0.policy as Prisma.InputJsonValue,
        effectiveDate: new Date('2026-02-01T00:00:00.000Z'),
        approvedAt: new Date(),
      },
    });
    await prisma.contract.update({
      where: { id: ctx.contractId },
      data: { currentVersionId: version1.id, currentVersionNo: 1 },
    });
    const doubleStale = await updateDraft(ctx.qs.cookie, applicationId, {
      lines: [{ sovItemId: ctx.weightItemId, claimedCumBp: 2600 }],
    });
    expect(doubleStale.status).toBe(200);
    expect(doubleStale.body.currentRevision.staleFlags).toEqual([
      'MEASUREMENT_STALE',
      'SOV_VERSION_STALE',
    ]);
    const stalePreviewAgain = await request(app.getHttpServer())
      .get(`/api/v1/payment-applications/${applicationId}/preview`)
      .set('Cookie', ctx.qs.cookie);
    expect(stalePreviewAgain.body.staleFlags).toEqual(['MEASUREMENT_STALE', 'SOV_VERSION_STALE']);

    const noMeasurement = await setup({ withMeasurement: false });
    const beforeConfirm = await createDraft(noMeasurement.qs.cookie, noMeasurement.periodId);
    expect(beforeConfirm.status).toBe(409);
    expect(beforeConfirm.body.error.code).toBe('MEASUREMENT_NOT_CONFIRMED');
  });
});
