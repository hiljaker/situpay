import { randomUUID } from 'node:crypto';
import type { NestExpressApplication } from '@nestjs/platform-express';
import request from 'supertest';
import { RateLimitService } from '../../src/platform/http/rate-limit.service';
import { PrismaService } from '../../src/platform/prisma/prisma.service';
import { PasswordService } from '../../src/platform/security/password.service';
import { createTestApp, extractSessionCookie, resetDatabase, WEB_HEADERS } from '../test-app';

describe('Change orders draft & variation preview (e2e)', () => {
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
    return { email, cookie, orgId: me.body.activeOrganization.id as string };
  }

  async function loginAs(orgId: string, role: 'QS_ENGINEER' | 'PROJECT_MANAGER' | 'FINANCE_AR') {
    const email = `${role.toLowerCase()}-${suffix()}@situpay.test`;
    const user = await prisma.user.create({
      data: { email, name: role, passwordHash: await passwords.hash('MemberDemo123!') },
    });
    await prisma.membership.create({
      data: { userId: user.id, organizationId: orgId, roles: { create: [{ role }] } },
    });
    const login = await request(app.getHttpServer())
      .post('/api/v1/auth/login')
      .set(WEB_HEADERS)
      .send({ email, password: 'MemberDemo123!' });
    expect(login.status).toBe(200);
    return extractSessionCookie(login.headers['set-cookie']);
  }

  async function setupActiveContract(
    options: {
      policy?: Record<string, unknown>;
      baselineContractSum?: number;
      activate?: boolean;
    } = {},
  ) {
    const admin = await registerAdmin('Addendum');
    const qsCookie = await loginAs(admin.orgId, 'QS_ENGINEER');
    const owner = await prisma.organization.create({
      data: { type: 'OWNER', name: `PT Owner ${suffix().slice(-4)}` },
    });
    const project = await request(app.getHttpServer())
      .post('/api/v1/projects')
      .set(WEB_HEADERS)
      .set('Cookie', admin.cookie)
      .send({ code: `PRJ-${suffix().slice(-6)}`, name: 'Proyek Addendum', ownerOrgId: owner.id });
    expect(project.status).toBe(201);
    const baselineContractSum = options.baselineContractSum ?? 1_000_000_000;
    const contractNumber = `KTR-CO-${suffix().slice(-6)}`;
    const contract = await request(app.getHttpServer())
      .post(`/api/v1/projects/${project.body.id as string}/contracts`)
      .set(WEB_HEADERS)
      .set('Cookie', admin.cookie)
      .send({
        number: contractNumber,
        title: 'Kontrak Addendum',
        startDate: '2026-01-01',
        plannedCompletionDate: '2026-12-31',
        baselineContractSum,
        policy: options.policy ?? {
          advance: { percentBp: 2000, recoveryMethod: 'PROPORTIONAL' },
        },
      });
    expect(contract.status).toBe(201);
    const contractId = contract.body.id as string;

    const quantity = (baselineContractSum / 10_000_000).toString();
    const item = await request(app.getHttpServer())
      .post(`/api/v1/contracts/${contractId}/draft/sov-items`)
      .set(WEB_HEADERS)
      .set('Cookie', admin.cookie)
      .send({
        code: '1.1',
        description: 'Pekerjaan dasar',
        measurementMode: 'QUANTITY',
        unit: 'ls',
        quantity,
        unitRate: '10000000',
      });
    expect(item.status).toBe(201);

    if (options.activate !== false) {
      const activate = await request(app.getHttpServer())
        .post(`/api/v1/contracts/${contractId}/activate`)
        .set(WEB_HEADERS)
        .set('Cookie', admin.cookie)
        .set('Idempotency-Key', `idem-co-${randomUUID()}`)
        .send({ expectedContractSum: baselineContractSum });
      expect(activate.status).toBe(201);
      expect(activate.body.status).toBe('ACTIVE');
    }
    return { admin, qsCookie, contractId, contractNumber };
  }

  function createChangeOrder(cookie: string, contractId: string, payload: Record<string, unknown>) {
    return request(app.getHttpServer())
      .post(`/api/v1/contracts/${contractId}/change-orders`)
      .set(WEB_HEADERS)
      .set('Cookie', cookie)
      .send(payload);
  }

  const basePayload = {
    title: 'Pekerjaan tambahan area timur',
    reason: 'Perluasan area kerja sesuai instruksi owner',
    effectiveDate: '2026-06-01',
  };

  const lineQuantity = {
    sovCode: '2.1',
    description: 'Beton tambahan',
    measurementMode: 'QUANTITY',
    unit: 'm3',
    quantity: '10',
    unitRate: '1000000',
    sortOrder: 0,
  };

  const lineReduction = {
    sovCode: '2.2',
    description: 'Pengurangan scope pekerjaan',
    measurementMode: 'WEIGHT',
    unit: 'ls',
    amount: -50_000_000,
    sortOrder: 1,
  };

  it('creates a draft addendum with add/reduce lines, sequence numbers and role checks', async () => {
    const { admin, qsCookie, contractId, contractNumber } = await setupActiveContract();

    const created = await createChangeOrder(qsCookie, contractId, {
      ...basePayload,
      lines: [lineQuantity, lineReduction],
    });
    expect(created.status).toBe(201);
    expect(created.body).toMatchObject({
      contractId,
      number: `CO-${contractNumber}-1`,
      title: basePayload.title,
      reason: basePayload.reason,
      status: 'DRAFT',
      revisionNo: 1,
      effectiveDate: '2026-06-01',
      totalAmount: -40_000_000,
    });
    expect(created.body.lines).toHaveLength(2);
    expect(created.body.lines[0]).toMatchObject({
      sovCode: '2.1',
      measurementMode: 'QUANTITY',
      quantity: '10',
      unitRate: '1000000',
      amount: 10_000_000,
    });
    expect(created.body.lines[1]).toMatchObject({
      sovCode: '2.2',
      measurementMode: 'WEIGHT',
      quantity: null,
      unitRate: null,
      amount: -50_000_000,
    });

    const second = await createChangeOrder(qsCookie, contractId, {
      title: 'Addendum kosong',
      reason: 'Draft awal tanpa baris',
    });
    expect(second.status).toBe(201);
    expect(second.body.number).toBe(`CO-${contractNumber}-2`);
    expect(second.body.lines).toEqual([]);
    expect(second.body.totalAmount).toBe(0);

    const forbiddenCreate = await createChangeOrder(admin.cookie, contractId, basePayload);
    expect(forbiddenCreate.status).toBe(403);
    const finCookie = await loginAs(admin.orgId, 'FINANCE_AR');
    const finCreate = await createChangeOrder(finCookie, contractId, basePayload);
    expect(finCreate.status).toBe(403);

    const list = await request(app.getHttpServer())
      .get(`/api/v1/contracts/${contractId}/change-orders`)
      .set('Cookie', finCookie);
    expect(list.status).toBe(200);
    expect(list.body).toHaveLength(2);
    expect(list.body[0].number).toBe(`CO-${contractNumber}-1`);

    const detail = await request(app.getHttpServer())
      .get(`/api/v1/change-orders/${created.body.id as string}`)
      .set('Cookie', admin.cookie);
    expect(detail.status).toBe(200);
    expect(detail.body.lines).toHaveLength(2);

    const audit = await prisma.auditEvent.count({
      where: { entityType: 'ChangeOrder', action: 'change_order.created' },
    });
    expect(audit).toBe(2);

    const other = await registerAdmin('LainAddendum');
    const crossTenant = await request(app.getHttpServer())
      .get(`/api/v1/change-orders/${created.body.id as string}`)
      .set('Cookie', other.cookie);
    expect(crossTenant.status).toBe(404);
    const otherQsCookie = await loginAs(other.orgId, 'QS_ENGINEER');
    const crossCreate = await createChangeOrder(otherQsCookie, contractId, basePayload);
    expect(crossCreate.status).toBe(404);
  });

  it('rejects code conflicts, invalid line amounts and non-active contracts', async () => {
    const { qsCookie, admin, contractId } = await setupActiveContract();

    const duplicateWithin = await createChangeOrder(qsCookie, contractId, {
      ...basePayload,
      lines: [lineQuantity, { ...lineQuantity, description: 'Duplikat' }],
    });
    expect(duplicateWithin.status).toBe(409);
    expect(duplicateWithin.body.error.code).toBe('SOV_CODE_CONFLICT');
    expect(duplicateWithin.body.error.details).toEqual([
      expect.objectContaining({ reason: 'duplicate_within_addendum', code: '2.1' }),
    ]);

    const existingCode = await createChangeOrder(qsCookie, contractId, {
      ...basePayload,
      lines: [{ ...lineQuantity, sovCode: '1.1' }],
    });
    expect(existingCode.status).toBe(409);
    expect(existingCode.body.error.code).toBe('SOV_CODE_CONFLICT');
    expect(existingCode.body.error.details).toEqual([
      expect.objectContaining({ reason: 'already_used_in_contract', code: '1.1' }),
    ]);

    const quantityWithoutRate = await createChangeOrder(qsCookie, contractId, {
      ...basePayload,
      lines: [{ ...lineQuantity, unitRate: undefined }],
    });
    expect(quantityWithoutRate.status).toBe(409);
    expect(quantityWithoutRate.body.error.code).toBe('SOV_ITEM_INVALID');

    const quantityMismatch = await createChangeOrder(qsCookie, contractId, {
      ...basePayload,
      lines: [{ ...lineQuantity, amount: 9_999_999 }],
    });
    expect(quantityMismatch.status).toBe(409);
    expect(quantityMismatch.body.error.code).toBe('SOV_ITEM_INVALID');
    expect(quantityMismatch.body.error.details).toEqual([
      expect.objectContaining({ reason: 'must_equal_quantity_times_rate' }),
    ]);

    const weightZero = await createChangeOrder(qsCookie, contractId, {
      ...basePayload,
      lines: [{ ...lineReduction, amount: 0 }],
    });
    expect(weightZero.status).toBe(409);
    expect(weightZero.body.error.code).toBe('SOV_ITEM_INVALID');
    expect(weightZero.body.error.details).toEqual([
      expect.objectContaining({ reason: 'must_not_be_zero' }),
    ]);

    const weightWithQuantity = await createChangeOrder(qsCookie, contractId, {
      ...basePayload,
      lines: [{ ...lineReduction, quantity: '1' }],
    });
    expect(weightWithQuantity.status).toBe(409);
    expect(weightWithQuantity.body.error.details).toEqual([
      expect.objectContaining({ reason: 'forbidden_for_weight_mode' }),
    ]);

    const negativeQuantity = await createChangeOrder(qsCookie, contractId, {
      ...basePayload,
      lines: [{ ...lineQuantity, quantity: '-5' }],
    });
    expect(negativeQuantity.status).toBe(400);

    expect(await prisma.changeOrder.count({ where: { contractId } })).toBe(0);

    const draft = await setupActiveContract({ activate: false });
    const onDraft = await createChangeOrder(draft.qsCookie, draft.contractId, basePayload);
    expect(onDraft.status).toBe(409);
    expect(onDraft.body.error.code).toBe('CONTRACT_NOT_ACTIVE');

    const nonQs = await loginAs(admin.orgId, 'PROJECT_MANAGER');
    const pmCreate = await createChangeOrder(nonQs, contractId, {
      ...basePayload,
      lines: [lineQuantity],
    });
    expect(pmCreate.status).toBe(201);
    const pmCancel = await request(app.getHttpServer())
      .post(`/api/v1/change-orders/${pmCreate.body.id as string}/cancel`)
      .set(WEB_HEADERS)
      .set('Cookie', nonQs);
    expect(pmCancel.status).toBe(200);
    expect(pmCancel.body.status).toBe('CANCELLED');
  });

  it('increments revision_no on edits, preserves lines on partial patch and cancels', async () => {
    const { qsCookie, contractId } = await setupActiveContract();
    const created = await createChangeOrder(qsCookie, contractId, {
      ...basePayload,
      lines: [lineQuantity],
    });
    expect(created.status).toBe(201);
    const changeOrderId = created.body.id as string;

    const titlePatch = await request(app.getHttpServer())
      .patch(`/api/v1/change-orders/${changeOrderId}`)
      .set(WEB_HEADERS)
      .set('Cookie', qsCookie)
      .send({ title: 'Judul revisi 2' });
    expect(titlePatch.status).toBe(200);
    expect(titlePatch.body.revisionNo).toBe(2);
    expect(titlePatch.body.title).toBe('Judul revisi 2');
    expect(titlePatch.body.lines).toHaveLength(1);
    expect(titlePatch.body.lines[0].sovCode).toBe('2.1');

    const linesPatch = await request(app.getHttpServer())
      .patch(`/api/v1/change-orders/${changeOrderId}`)
      .set(WEB_HEADERS)
      .set('Cookie', qsCookie)
      .send({
        effectiveDate: null,
        lines: [
          { ...lineReduction, sovCode: '2.3' },
          { ...lineQuantity, sovCode: '2.4', sortOrder: 0 },
        ],
      });
    expect(linesPatch.status).toBe(200);
    expect(linesPatch.body.revisionNo).toBe(3);
    expect(linesPatch.body.effectiveDate).toBeNull();
    expect(linesPatch.body.lines).toHaveLength(2);
    expect(linesPatch.body.lines.map((line: { sovCode: string }) => line.sovCode)).toEqual([
      '2.4',
      '2.3',
    ]);

    const emptyPatch = await request(app.getHttpServer())
      .patch(`/api/v1/change-orders/${changeOrderId}`)
      .set(WEB_HEADERS)
      .set('Cookie', qsCookie)
      .send({});
    expect(emptyPatch.status).toBe(400);

    const conflictPatch = await request(app.getHttpServer())
      .patch(`/api/v1/change-orders/${changeOrderId}`)
      .set(WEB_HEADERS)
      .set('Cookie', qsCookie)
      .send({ lines: [{ ...lineQuantity, sovCode: '1.1' }] });
    expect(conflictPatch.status).toBe(409);
    expect(conflictPatch.body.error.code).toBe('SOV_CODE_CONFLICT');

    // Simulate owner requesting changes (full flow lands in STP-23).
    await prisma.changeOrder.update({
      where: { id: changeOrderId },
      data: { status: 'CHANGES_REQUESTED' },
    });
    const revision = await request(app.getHttpServer())
      .patch(`/api/v1/change-orders/${changeOrderId}`)
      .set(WEB_HEADERS)
      .set('Cookie', qsCookie)
      .send({ reason: 'Alasan diperbarui setelah permintaan perubahan owner' });
    expect(revision.status).toBe(200);
    expect(revision.body.status).toBe('DRAFT');
    expect(revision.body.revisionNo).toBe(4);

    const cancelled = await request(app.getHttpServer())
      .post(`/api/v1/change-orders/${changeOrderId}/cancel`)
      .set(WEB_HEADERS)
      .set('Cookie', qsCookie);
    expect(cancelled.status).toBe(200);
    expect(cancelled.body.status).toBe('CANCELLED');
    expect(cancelled.body.cancelledAt).not.toBeNull();

    const patchCancelled = await request(app.getHttpServer())
      .patch(`/api/v1/change-orders/${changeOrderId}`)
      .set(WEB_HEADERS)
      .set('Cookie', qsCookie)
      .send({ title: 'Tidak boleh' });
    expect(patchCancelled.status).toBe(409);
    expect(patchCancelled.body.error.code).toBe('CHANGE_ORDER_NOT_EDITABLE');

    const cancelAgain = await request(app.getHttpServer())
      .post(`/api/v1/change-orders/${changeOrderId}/cancel`)
      .set(WEB_HEADERS)
      .set('Cookie', qsCookie);
    expect(cancelAgain.status).toBe(409);
    expect(cancelAgain.body.error.code).toBe('CHANGE_ORDER_NOT_CANCELLABLE');

    const actions = await prisma.auditEvent.findMany({
      where: { entityType: 'ChangeOrder', entityId: changeOrderId },
      orderBy: { occurredAt: 'asc' },
    });
    expect(actions.map((event) => event.action)).toEqual([
      'change_order.created',
      'change_order.updated',
      'change_order.updated',
      'change_order.updated',
      'change_order.cancelled',
    ]);
  });

  it('previews contract sum impact and cumulative variation against the policy cap', async () => {
    const { qsCookie, contractId } = await setupActiveContract();
    const add = await createChangeOrder(qsCookie, contractId, {
      ...basePayload,
      lines: [
        {
          sovCode: '3.1',
          description: 'Tambahan pekerjaan 150 juta',
          measurementMode: 'WEIGHT',
          unit: 'ls',
          amount: 150_000_000,
        },
      ],
    });
    expect(add.status).toBe(201);

    const previewAdd = await request(app.getHttpServer())
      .get(`/api/v1/change-orders/${add.body.id as string}/preview`)
      .set('Cookie', qsCookie);
    expect(previewAdd.status).toBe(200);
    expect(previewAdd.body).toMatchObject({
      changeOrderId: add.body.id,
      contractId,
      contractVersionNo: 0,
      baselineContractSum: 1_000_000_000,
      currentContractSum: 1_000_000_000,
      addendumAmount: 150_000_000,
      proposedContractSum: 1_150_000_000,
      approvedVariationAmount: 0,
      cumulativeVariationAmount: 150_000_000,
      variationRatioBp: 1500,
      variationCap: { capPercentBp: 1000, enforcement: 'WARN' },
      exceedsCap: true,
      outcome: 'WARN',
    });
    expect(previewAdd.body.warning).toContain('peringatan');

    const reduce = await createChangeOrder(qsCookie, contractId, {
      ...basePayload,
      title: 'Pengurangan lingkup',
      lines: [
        {
          sovCode: '3.2',
          description: 'Kurangi pekerjaan 200 juta',
          measurementMode: 'WEIGHT',
          unit: 'ls',
          amount: -200_000_000,
        },
      ],
    });
    expect(reduce.status).toBe(201);
    const previewReduce = await request(app.getHttpServer())
      .get(`/api/v1/change-orders/${reduce.body.id as string}/preview`)
      .set('Cookie', qsCookie);
    expect(previewReduce.status).toBe(200);
    expect(previewReduce.body).toMatchObject({
      addendumAmount: -200_000_000,
      proposedContractSum: 800_000_000,
      cumulativeVariationAmount: -200_000_000,
      variationRatioBp: 0,
      exceedsCap: false,
      outcome: 'OK',
      warning: null,
    });

    // Approved addenda count toward the cumulative variation of a later draft.
    await prisma.changeOrder.update({ where: { id: add.body.id }, data: { status: 'APPROVED' } });
    const later = await createChangeOrder(qsCookie, contractId, {
      ...basePayload,
      lines: [
        {
          sovCode: '3.3',
          description: 'Tambahan 60 juta',
          measurementMode: 'WEIGHT',
          unit: 'ls',
          amount: 60_000_000,
        },
      ],
    });
    expect(later.status).toBe(201);
    const previewLater = await request(app.getHttpServer())
      .get(`/api/v1/change-orders/${later.body.id as string}/preview`)
      .set('Cookie', qsCookie);
    expect(previewLater.status).toBe(200);
    expect(previewLater.body).toMatchObject({
      addendumAmount: 60_000_000,
      approvedVariationAmount: 150_000_000,
      cumulativeVariationAmount: 210_000_000,
      variationRatioBp: 2100,
      exceedsCap: true,
      outcome: 'WARN',
    });

    const government = await setupActiveContract({
      policy: {
        presetCode: 'GOVERNMENT_PERPRE46_2025',
        providerCategory: 'NON_UMK',
        advance: { percentBp: 2000 },
      },
    });
    const govExceed = await createChangeOrder(government.qsCookie, government.contractId, {
      ...basePayload,
      lines: [
        {
          sovCode: '4.1',
          description: 'Tambahan 15%',
          measurementMode: 'WEIGHT',
          unit: 'ls',
          amount: 150_000_000,
        },
      ],
    });
    expect(govExceed.status).toBe(201);
    const govPreview = await request(app.getHttpServer())
      .get(`/api/v1/change-orders/${govExceed.body.id as string}/preview`)
      .set('Cookie', government.qsCookie);
    expect(govPreview.status).toBe(200);
    expect(govPreview.body).toMatchObject({
      variationCap: { capPercentBp: 1000, enforcement: 'BLOCK' },
      variationRatioBp: 1500,
      exceedsCap: true,
      outcome: 'BLOCK',
    });
    expect(govPreview.body.warning).toContain('ditolak');

    const govAtCap = await createChangeOrder(government.qsCookie, government.contractId, {
      ...basePayload,
      lines: [
        {
          sovCode: '4.2',
          description: 'Tambahan 10%',
          measurementMode: 'WEIGHT',
          unit: 'ls',
          amount: 100_000_000,
        },
      ],
    });
    expect(govAtCap.status).toBe(201);
    const govAtCapPreview = await request(app.getHttpServer())
      .get(`/api/v1/change-orders/${govAtCap.body.id as string}/preview`)
      .set('Cookie', government.qsCookie);
    expect(govAtCapPreview.status).toBe(200);
    expect(govAtCapPreview.body).toMatchObject({
      variationRatioBp: 1000,
      exceedsCap: false,
      outcome: 'OK',
      warning: null,
    });
  });
});
