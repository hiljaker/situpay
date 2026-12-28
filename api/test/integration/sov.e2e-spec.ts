import { randomUUID } from 'node:crypto';
import type { NestExpressApplication } from '@nestjs/platform-express';
import request from 'supertest';
import { RateLimitService } from '../../src/platform/http/rate-limit.service';
import { PrismaService } from '../../src/platform/prisma/prisma.service';
import { createTestApp, extractSessionCookie, resetDatabase, WEB_HEADERS } from '../test-app';

describe('SOV draft manual editor & validation (e2e)', () => {
  let app: NestExpressApplication;
  let prisma: PrismaService;
  let rateLimit: RateLimitService;

  beforeAll(async () => {
    const created = await createTestApp();
    app = created.app;
    prisma = created.prisma;
    rateLimit = app.get(RateLimitService);
  });

  beforeEach(async () => {
    await resetDatabase(prisma);
    rateLimit.reset();
  });

  afterAll(async () => {
    await app.close();
  });

  const suffix = () => `${Date.now()}-${Math.random().toString(36).slice(2)}`;

  async function setupContract() {
    const email = `sov-${suffix()}@situpay.test`;
    const reg = await request(app.getHttpServer())
      .post('/api/v1/auth/register-contractor')
      .set(WEB_HEADERS)
      .send({ orgName: 'PT SOV', name: 'Admin SOV', email, password: 'SitupayDemo123!' });
    expect(reg.status).toBe(201);
    const cookie = extractSessionCookie(reg.headers['set-cookie']);
    const owner = await prisma.organization.create({
      data: { type: 'OWNER', name: 'PT Owner SOV' },
    });
    const project = await request(app.getHttpServer())
      .post('/api/v1/projects')
      .set(WEB_HEADERS)
      .set('Cookie', cookie)
      .send({ code: `SOV-${suffix().slice(-6)}`, name: 'Proyek SOV', ownerOrgId: owner.id });
    expect(project.status).toBe(201);
    const contract = await request(app.getHttpServer())
      .post(`/api/v1/projects/${project.body.id as string}/contracts`)
      .set(WEB_HEADERS)
      .set('Cookie', cookie)
      .send({
        number: `KTR-SOV-${suffix().slice(-6)}`,
        title: 'Kontrak SOV',
        startDate: '2026-01-01',
        plannedCompletionDate: '2026-12-31',
        baselineContractSum: 1_000_000_000,
        policy: { advance: { percentBp: 2000, recoveryMethod: 'PROPORTIONAL' } },
      });
    expect(contract.status).toBe(201);
    return { cookie, contractId: contract.body.id as string };
  }

  async function addItem(cookie: string, contractId: string, body: Record<string, unknown>) {
    return request(app.getHttpServer())
      .post(`/api/v1/contracts/${contractId}/draft/sov-items`)
      .set(WEB_HEADERS)
      .set('Cookie', cookie)
      .send(body);
  }

  it('creates QUANTITY and WEIGHT items with derived amount & weight', async () => {
    const { cookie, contractId } = await setupContract();

    const quantityItem = await addItem(cookie, contractId, {
      code: '1.1',
      description: 'Galian tanah',
      measurementMode: 'QUANTITY',
      unit: 'm3',
      quantity: '1250.5000',
      unitRate: '87500.00',
    });
    expect(quantityItem.status).toBe(201);
    expect(quantityItem.body.amount).toBe(109_418_750);
    expect(quantityItem.body.quantity).toBe('1250.5');
    expect(quantityItem.body.weightBp).toBe(1094);

    const weightItem = await addItem(cookie, contractId, {
      code: '2.1',
      description: 'Pekerjaan struktur lump sum',
      measurementMode: 'WEIGHT',
      unit: 'ls',
      amount: 500_000_000,
    });
    expect(weightItem.status).toBe(201);
    expect(weightItem.body.amount).toBe(500_000_000);
    expect(weightItem.body.weightBp).toBe(5000);
    expect(weightItem.body.quantity).toBeNull();
    expect(weightItem.body.unitRate).toBeNull();

    const negativeWeight = await addItem(cookie, contractId, {
      code: '2.2',
      description: 'Kurangi lingkup',
      measurementMode: 'WEIGHT',
      amount: -50_000_000,
    });
    expect(negativeWeight.status).toBe(201);
    expect(negativeWeight.body.amount).toBe(-50_000_000);
    expect(negativeWeight.body.weightBp).toBe(-500);

    const draft = await request(app.getHttpServer())
      .get(`/api/v1/contracts/${contractId}/draft/sov-items`)
      .set('Cookie', cookie);
    expect(draft.status).toBe(200);
    expect(draft.body.itemCount).toBe(3);
    expect(draft.body.totalAmount).toBe(109_418_750 + 500_000_000 - 50_000_000);
    expect(draft.body.difference).toBe(1_000_000_000 - draft.body.totalAmount);

    const duplicate = await addItem(cookie, contractId, {
      code: '1.1',
      description: 'Kode duplikat',
      measurementMode: 'WEIGHT',
      amount: 1_000,
    });
    expect(duplicate.status).toBe(409);
    expect(duplicate.body.error.code).toBe('SOV_CODE_CONFLICT');
  });

  it('rejects invalid SOV items (amount mismatch, negative quantity mode, missing fields)', async () => {
    const { cookie, contractId } = await setupContract();

    const mismatch = await addItem(cookie, contractId, {
      code: '1.1',
      description: 'Salah hitung',
      measurementMode: 'QUANTITY',
      quantity: '10',
      unitRate: '1000.00',
      amount: 9_999,
    });
    expect(mismatch.status).toBe(409);
    expect(mismatch.body.error.code).toBe('SOV_ITEM_INVALID');

    const negativeQuantity = await addItem(cookie, contractId, {
      code: '1.2',
      description: 'Negatif',
      measurementMode: 'QUANTITY',
      quantity: '-5',
      unitRate: '1000.00',
    });
    expect(negativeQuantity.status).toBe(400);

    const missingQuantity = await addItem(cookie, contractId, {
      code: '1.3',
      description: 'Tanpa qty',
      measurementMode: 'QUANTITY',
      unitRate: '1000.00',
    });
    expect(missingQuantity.status).toBe(409);
    expect(missingQuantity.body.error.code).toBe('SOV_ITEM_INVALID');

    const weightWithQuantity = await addItem(cookie, contractId, {
      code: '2.1',
      description: 'Weight dengan qty',
      measurementMode: 'WEIGHT',
      quantity: '1',
      amount: 100,
    });
    expect(weightWithQuantity.status).toBe(409);

    const zeroWeight = await addItem(cookie, contractId, {
      code: '2.2',
      description: 'Nol',
      measurementMode: 'WEIGHT',
      amount: 0,
    });
    expect(zeroWeight.status).toBe(409);
  });

  it('updates and deletes draft items, then locks SOV after contract activation', async () => {
    const { cookie, contractId } = await setupContract();

    const first = await addItem(cookie, contractId, {
      code: '1.1',
      description: 'Galian',
      measurementMode: 'QUANTITY',
      unit: 'm3',
      quantity: '100',
      unitRate: '10000.00',
    });
    expect(first.status).toBe(201);
    const itemId = first.body.id as string;

    const patchedDescription = await request(app.getHttpServer())
      .patch(`/api/v1/contracts/${contractId}/draft/sov-items/${itemId}`)
      .set(WEB_HEADERS)
      .set('Cookie', cookie)
      .send({ description: 'Galian tanah diperbarui' });
    expect(patchedDescription.status).toBe(200);
    expect(patchedDescription.body.description).toBe('Galian tanah diperbarui');
    expect(patchedDescription.body.amount).toBe(1_000_000);

    const patchedQuantity = await request(app.getHttpServer())
      .patch(`/api/v1/contracts/${contractId}/draft/sov-items/${itemId}`)
      .set(WEB_HEADERS)
      .set('Cookie', cookie)
      .send({ quantity: '200.5000', unitRate: '10000.00' });
    expect(patchedQuantity.status).toBe(200);
    expect(patchedQuantity.body.amount).toBe(2_005_000);

    const extra = await addItem(cookie, contractId, {
      code: '2.1',
      description: 'Lump sum',
      measurementMode: 'WEIGHT',
      amount: 997_995_000,
    });
    expect(extra.status).toBe(201);
    const extraId = extra.body.id as string;

    // Delete then re-add with adjusted amount so total equals baseline before activation.
    const deleted = await request(app.getHttpServer())
      .delete(`/api/v1/contracts/${contractId}/draft/sov-items/${extraId}`)
      .set(WEB_HEADERS)
      .set('Cookie', cookie);
    expect(deleted.status).toBe(204);

    const replaced = await addItem(cookie, contractId, {
      code: '2.1',
      description: 'Lump sum final',
      measurementMode: 'WEIGHT',
      amount: 997_995_000,
    });
    expect(replaced.status).toBe(201);

    const activate = await request(app.getHttpServer())
      .post(`/api/v1/contracts/${contractId}/activate`)
      .set(WEB_HEADERS)
      .set('Cookie', cookie)
      .set('Idempotency-Key', `idem-sov-${randomUUID()}`)
      .send({ expectedContractSum: 1_000_000_000 });
    expect(activate.status).toBe(201);
    expect(activate.body.status).toBe('ACTIVE');

    const createAfterActive = await addItem(cookie, contractId, {
      code: '3.1',
      description: 'Tidak boleh',
      measurementMode: 'WEIGHT',
      amount: 1,
    });
    expect(createAfterActive.status).toBe(409);
    expect(createAfterActive.body.error.code).toBe('CONTRACT_NOT_DRAFT');

    const updateAfterActive = await request(app.getHttpServer())
      .patch(`/api/v1/contracts/${contractId}/draft/sov-items/${itemId}`)
      .set(WEB_HEADERS)
      .set('Cookie', cookie)
      .send({ description: 'Tidak boleh' });
    expect(updateAfterActive.status).toBe(409);

    const deleteAfterActive = await request(app.getHttpServer())
      .delete(`/api/v1/contracts/${contractId}/draft/sov-items/${itemId}`)
      .set(WEB_HEADERS)
      .set('Cookie', cookie);
    expect(deleteAfterActive.status).toBe(409);
  });
});
