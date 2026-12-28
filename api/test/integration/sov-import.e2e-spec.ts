import { randomUUID } from 'node:crypto';
import ExcelJS from 'exceljs';
import type { NestExpressApplication } from '@nestjs/platform-express';
import request from 'supertest';
import { RateLimitService } from '../../src/platform/http/rate-limit.service';
import { PrismaService } from '../../src/platform/prisma/prisma.service';
import { createTestApp, extractSessionCookie, resetDatabase, WEB_HEADERS } from '../test-app';

describe('SOV CSV/XLSX import (e2e)', () => {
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

  async function setupContract(admin?: { cookie: string; orgId: string }) {
    let cookie: string;
    let orgId: string;
    if (admin) {
      cookie = admin.cookie;
      orgId = admin.orgId;
    } else {
      const email = `imp-${suffix()}@situpay.test`;
      const reg = await request(app.getHttpServer())
        .post('/api/v1/auth/register-contractor')
        .set(WEB_HEADERS)
        .send({ orgName: 'PT Impor', name: 'Admin Impor', email, password: 'SitupayDemo123!' });
      expect(reg.status).toBe(201);
      cookie = extractSessionCookie(reg.headers['set-cookie']);
      const me = await request(app.getHttpServer()).get('/api/v1/auth/me').set('Cookie', cookie);
      orgId = me.body.activeOrganization.id as string;
    }
    const owner = await prisma.organization.create({
      data: { type: 'OWNER', name: `PT Owner ${suffix().slice(-4)}` },
    });
    const project = await request(app.getHttpServer())
      .post('/api/v1/projects')
      .set(WEB_HEADERS)
      .set('Cookie', cookie)
      .send({ code: `IMP-${suffix().slice(-6)}`, name: 'Proyek Impor', ownerOrgId: owner.id });
    expect(project.status).toBe(201);
    const contract = await request(app.getHttpServer())
      .post(`/api/v1/projects/${project.body.id as string}/contracts`)
      .set(WEB_HEADERS)
      .set('Cookie', cookie)
      .send({
        number: `KTR-IMP-${suffix().slice(-6)}`,
        title: 'Kontrak Impor',
        startDate: '2026-01-01',
        plannedCompletionDate: '2026-12-31',
        baselineContractSum: 1_000_000_000,
        policy: { advance: { percentBp: 2000, recoveryMethod: 'PROPORTIONAL' } },
      });
    expect(contract.status).toBe(201);
    return {
      cookie,
      orgId,
      projectId: project.body.id as string,
      contractId: contract.body.id as string,
    };
  }

  const validCsv = [
    'code;description;measurement_mode;unit;quantity;unit_rate;amount;category;sort_order',
    '1.1;Galian tanah;QUANTITY;m3;1.250,5000;87.500,00;;Tanah;1',
    '2.1;Struktur lump sum;WEIGHT;ls;;;890.581.250;Struktur;2',
  ].join('\n');

  function uploadCsv(
    cookie: string,
    contractId: string,
    content: string | Buffer,
    filename = 'sov.csv',
  ) {
    return request(app.getHttpServer())
      .post(`/api/v1/contracts/${contractId}/draft/sov-import`)
      .set(WEB_HEADERS)
      .set('Cookie', cookie)
      .field('locale', 'id')
      .attach('file', Buffer.isBuffer(content) ? content : Buffer.from(content, 'utf8'), {
        filename,
        contentType: 'text/csv',
      });
  }

  it('previews CSV with id locale, rejects duplicate, commits atomically, then locks contract', async () => {
    const { cookie, contractId } = await setupContract();
    const preview = await uploadCsv(cookie, contractId, validCsv);
    expect(preview.status).toBe(201);
    expect(preview.body.totalRows).toBe(2);
    expect(preview.body.validRows).toBe(2);
    expect(preview.body.errorRows).toBe(0);
    expect(preview.body.errors).toEqual([]);
    expect(preview.body.totalAmount).toBe(1_000_000_000);
    expect(preview.body.rows[0]).toMatchObject({
      code: '1.1',
      quantity: '1250.5000',
      unitRate: '87500.00',
      amount: 109_418_750,
      measurementMode: 'QUANTITY',
    });
    expect(preview.body.rows[1]).toMatchObject({
      code: '2.1',
      amount: 890_581_250,
      measurementMode: 'WEIGHT',
    });
    const importId = preview.body.importId as string;
    expect(importId).toBeTruthy();

    expect(await prisma.sovItem.count({ where: { contractId } })).toBe(0);
    const stored = await prisma.sovImport.findUniqueOrThrow({ where: { id: importId } });
    expect(stored.status).toBe('PREVIEWED');

    const duplicate = await uploadCsv(cookie, contractId, validCsv);
    expect(duplicate.status).toBe(409);
    expect(duplicate.body.error.code).toBe('IMPORT_DUPLICATE');

    const commit = await request(app.getHttpServer())
      .post(`/api/v1/contracts/${contractId}/draft/sov-import/${importId}/commit`)
      .set(WEB_HEADERS)
      .set('Cookie', cookie);
    expect(commit.status).toBe(200);
    expect(commit.body).toMatchObject({ importId, imported: 2, totalAmount: 1_000_000_000 });

    const items = await prisma.sovItem.findMany({
      where: { contractId },
      orderBy: { sortOrder: 'asc' },
    });
    expect(items).toHaveLength(2);
    expect(items[0]?.amount).toBe(109_418_750n);
    expect(items[1]?.amount).toBe(890_581_250n);
    expect(items[1]?.measurementMode).toBe('WEIGHT');
    expect((await prisma.sovImport.findUniqueOrThrow({ where: { id: importId } })).status).toBe(
      'COMMITTED',
    );
    expect(
      await prisma.auditEvent.count({
        where: { entityType: 'Contract', entityId: contractId, action: 'sov.imported' },
      }),
    ).toBe(1);

    const secondCommit = await request(app.getHttpServer())
      .post(`/api/v1/contracts/${contractId}/draft/sov-import/${importId}/commit`)
      .set(WEB_HEADERS)
      .set('Cookie', cookie);
    expect(secondCommit.status).toBe(409);
    expect(secondCommit.body.error.code).toBe('SOV_IMPORT_EXPIRED');

    const activate = await request(app.getHttpServer())
      .post(`/api/v1/contracts/${contractId}/activate`)
      .set(WEB_HEADERS)
      .set('Cookie', cookie)
      .set('Idempotency-Key', `idem-import-${randomUUID()}`)
      .send({ expectedContractSum: 1_000_000_000 });
    expect(activate.status).toBe(201);
    expect(activate.body.status).toBe('ACTIVE');

    const onActive = await uploadCsv(cookie, contractId, validCsv.replace('1.1', '9.1'));
    expect(onActive.status).toBe(409);
    expect(onActive.body.error.code).toBe('CONTRACT_NOT_DRAFT');
  });

  it('returns row-level errors in preview and blocks commit until fixed', async () => {
    const { cookie, contractId } = await setupContract();
    const invalidCsv = [
      'code;description;measurement_mode;unit;quantity;unit_rate;amount;category;sort_order',
      '3.1;Item valid;WEIGHT;ls;;;100.000;;1',
      '3.2;Tanpa harga;QUANTITY;m3;10,0000;;;;1',
      '3.3;Kode ganda;WEIGHT;ls;;;10.000;;2',
      '3.3;Kode ganda lagi;WEIGHT;ls;;;10.000;;3',
    ].join('\n');
    const preview = await uploadCsv(cookie, contractId, invalidCsv);
    expect(preview.status).toBe(201);
    expect(preview.body.totalRows).toBe(4);
    expect(preview.body.validRows).toBe(2);
    expect(preview.body.errorRows).toBe(2);
    expect(preview.body.errors).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ rowNumber: 3, field: 'unitRate', code: 'SOV_ITEM_INVALID' }),
        expect.objectContaining({ rowNumber: 5, field: 'code', code: 'SOV_CODE_CONFLICT' }),
      ]),
    );

    const commit = await request(app.getHttpServer())
      .post(
        `/api/v1/contracts/${contractId}/draft/sov-import/${preview.body.importId as string}/commit`,
      )
      .set(WEB_HEADERS)
      .set('Cookie', cookie);
    expect(commit.status).toBe(409);
    expect(commit.body.error.code).toBe('IMPORT_VALIDATION_FAILED');
    expect(await prisma.sovItem.count({ where: { contractId } })).toBe(0);
  });

  it('supports XLSX upload and rejects PDF/oversized row count and cross-tenant access', async () => {
    const { cookie, contractId } = await setupContract();
    const workbook = new ExcelJS.Workbook();
    const sheet = workbook.addWorksheet('SOV');
    sheet.addRow([
      'code',
      'description',
      'measurement_mode',
      'unit',
      'quantity',
      'unit_rate',
      'amount',
      'category',
      'sort_order',
    ]);
    sheet.addRow(['X.1', 'Beton K-300', 'QUANTITY', 'm3', 200, 1_250_000, '', 'Struktur', 1]);
    sheet.addRow(['X.2', 'Mobilisasi', 'WEIGHT', 'ls', '', '', 750_000_000, 'Umum', 2]);
    const xlsxBuffer = Buffer.from(await workbook.xlsx.writeBuffer());

    const preview = await request(app.getHttpServer())
      .post(`/api/v1/contracts/${contractId}/draft/sov-import`)
      .set(WEB_HEADERS)
      .set('Cookie', cookie)
      .field('locale', 'en')
      .attach('file', xlsxBuffer, {
        filename: 'sov.xlsx',
        contentType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      });
    expect(preview.status).toBe(201);
    expect(preview.body.validRows).toBe(2);
    expect(preview.body.rows[0]).toMatchObject({ code: 'X.1', amount: 250_000_000 });
    expect(preview.body.rows[1]).toMatchObject({ code: 'X.2', amount: 750_000_000 });

    const commit = await request(app.getHttpServer())
      .post(
        `/api/v1/contracts/${contractId}/draft/sov-import/${preview.body.importId as string}/commit`,
      )
      .set(WEB_HEADERS)
      .set('Cookie', cookie);
    expect(commit.status).toBe(200);
    expect(commit.body.imported).toBe(2);

    const pdf = await request(app.getHttpServer())
      .post(`/api/v1/contracts/${contractId}/draft/sov-import`)
      .set(WEB_HEADERS)
      .set('Cookie', cookie)
      .field('locale', 'id')
      .attach('file', Buffer.from('%PDF-1.4\n%dummy'), {
        filename: 'sov.pdf',
        contentType: 'application/pdf',
      });
    expect(pdf.status).toBe(400);
    expect(pdf.body.error.code).toBe('IMPORT_UNSUPPORTED_FILE');

    const tooManyLines = ['code,description,measurement_mode,amount'];
    for (let index = 0; index < 5_001; index += 1) {
      tooManyLines.push(`R${index},Item ${index},WEIGHT,1000`);
    }
    const other = await setupContract();
    const tooMany = await request(app.getHttpServer())
      .post(`/api/v1/contracts/${other.contractId}/draft/sov-import`)
      .set(WEB_HEADERS)
      .set('Cookie', other.cookie)
      .field('locale', 'en')
      .attach('file', Buffer.from(tooManyLines.join('\n')), {
        filename: 'many.csv',
        contentType: 'text/csv',
      });
    expect(tooMany.status).toBe(409);
    expect(tooMany.body.error.code).toBe('IMPORT_TOO_MANY_ROWS');

    const crossTenant = await uploadCsv(cookie, other.contractId, validCsv);
    expect(crossTenant.status).toBe(404);
  });
});
