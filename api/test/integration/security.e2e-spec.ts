import { createHash, randomUUID } from 'node:crypto';
import type { NestExpressApplication } from '@nestjs/platform-express';
import request from 'supertest';
import { DEMO_PASSWORD, runSeed } from '../../prisma/seed';
import { snapshotSha256 } from '../../src/modules/documents/canonical-json';
import { RateLimitService } from '../../src/platform/http/rate-limit.service';
import { PrismaService } from '../../src/platform/prisma/prisma.service';
import { PasswordService } from '../../src/platform/security/password.service';
import { createTestApp, extractSessionCookie, WEB_HEADERS } from '../test-app';

type HttpMethod = 'get' | 'post' | 'put' | 'patch' | 'delete';

interface MinimalResponse {
  status: number;
  body: { error?: { code?: string; message?: string } };
  headers: Record<string, string | string[] | undefined>;
}

const ATTACKER_PASSWORD = 'AttackerDemo123!';

describe('Security suite: IDOR matrix, CSRF, rate limit, session & public verification (e2e)', () => {
  let app: NestExpressApplication;
  let prisma: PrismaService;
  let rateLimit: RateLimitService;
  let passwords: PasswordService;
  let attackerHash: string;

  beforeAll(async () => {
    const created = await createTestApp();
    app = created.app;
    prisma = created.prisma;
    rateLimit = app.get(RateLimitService);
    passwords = app.get(PasswordService);
    attackerHash = await passwords.hash(ATTACKER_PASSWORD);
  });

  beforeEach(async () => {
    await runSeed(prisma, { reset: true });
    rateLimit.reset();
  });

  afterAll(async () => {
    await app.close();
  });

  const http = () => request(app.getHttpServer());

  function get(path: string, cookie?: string) {
    const builder = http().get(path);
    return cookie ? builder.set('Cookie', cookie) : builder;
  }

  function mutate(
    method: Exclude<HttpMethod, 'get'>,
    path: string,
    cookie: string | null,
    options: { body?: object; idempotent?: boolean; webHeaders?: boolean } = {},
  ) {
    let builder = http()[method](path);
    if (options.webHeaders !== false) {
      builder = builder.set(WEB_HEADERS);
    }
    if (cookie) {
      builder = builder.set('Cookie', cookie);
    }
    if (options.idempotent) {
      builder = builder.set('Idempotency-Key', `idem-sec-${randomUUID()}`);
    }
    if (options.body !== undefined) {
      builder = builder.send(options.body);
    }
    return builder;
  }

  function expectApiError(
    response: MinimalResponse,
    label: string,
    status: number,
    code: string,
  ): void {
    const actualCode = response.body.error?.code ?? 'none';
    if (response.status !== status || actualCode !== code) {
      throw new Error(`${label}: expected ${status}/${code}, got ${response.status}/${actualCode}`);
    }
  }

  function expectNotFound(response: MinimalResponse, label: string): void {
    expectApiError(response, label, 404, 'NOT_FOUND');
  }

  function expectForbidden(response: MinimalResponse, label: string): void {
    expectApiError(response, label, 403, 'FORBIDDEN_ROLE');
  }

  function expectUnauthenticated(response: MinimalResponse, label: string): void {
    expectApiError(response, label, 401, 'UNAUTHENTICATED');
  }

  function expectRateLimited(response: MinimalResponse, label: string): void {
    expectApiError(response, label, 429, 'RATE_LIMITED');
    expect(response.headers['retry-after']).toMatch(/^\d+$/);
  }

  function sha256Hex(value: string): string {
    return createHash('sha256').update(value).digest('hex');
  }

  async function login(email: string, password: string): Promise<string> {
    rateLimit.reset();
    const response = await mutate('post', '/api/v1/auth/login', null, {
      body: { email, password },
    });
    expect(response.status).toBe(200);
    return extractSessionCookie(response.headers['set-cookie']);
  }

  async function createUser(
    organizationId: string,
    role: 'CONTRACTOR_ADMIN' | 'QS_ENGINEER' | 'PROJECT_MANAGER' | 'FINANCE_AR' | 'OWNER_VIEWER',
    email: string,
    name: string,
    passwordHash: string,
  ) {
    const user = await prisma.user.create({
      data: { email, name, passwordHash },
    });
    await prisma.membership.create({
      data: { userId: user.id, organizationId, roles: { create: [{ role }] } },
    });
    return user;
  }

  async function buildAttackContext() {
    const contractorOrg = await prisma.organization.findFirstOrThrow({
      where: { type: 'CONTRACTOR' },
    });
    const privateProject = await prisma.project.findFirstOrThrow({
      where: { code: 'PRJ-SWASTA-01' },
    });
    const governmentProject = await prisma.project.findFirstOrThrow({
      where: { code: 'PRJ-PEMERINTAH-01' },
    });
    const privateContract = await prisma.contract.findFirstOrThrow({
      where: { number: 'KTR-SWASTA-01' },
    });
    const governmentContract = await prisma.contract.findFirstOrThrow({
      where: { number: 'KTR-PEMERINTAH-01' },
    });
    const privateOpenPeriod = await prisma.billingPeriod.findFirstOrThrow({
      where: { contractId: privateContract.id, sequence: 3 },
    });
    const privateMeasurement = await prisma.progressMeasurement.findFirstOrThrow({
      where: { periodId: privateOpenPeriod.id },
    });
    const privatePendingApp = await prisma.paymentApplication.findFirstOrThrow({
      where: { number: 'PA-KTR-SWASTA-01-3' },
    });
    const privateCertificate = await prisma.paymentCertificate.findFirstOrThrow({
      where: { certificateNo: 'PC-KTR-SWASTA-01-1' },
    });
    const privatePayment = await prisma.payment.findFirstOrThrow({
      where: { contractId: privateContract.id },
    });
    const privateAllocation = await prisma.paymentAllocation.findFirstOrThrow({
      where: { paymentId: privatePayment.id },
    });
    const governmentHandover = await prisma.handoverEvent.findFirstOrThrow({
      where: { contractId: governmentContract.id },
    });
    const privateApproval = await prisma.approvalRequest.findFirstOrThrow({
      where: { entityType: 'PAYMENT_APPLICATION', entityId: privatePendingApp.id },
    });
    const ownerNotification = await prisma.notification.findFirstOrThrow({
      where: {
        organizationId: privateProject.ownerOrgId ?? '',
        entityType: 'PaymentApplication',
      },
    });
    const privateAdmin = await prisma.user.findFirstOrThrow({
      where: { email: 'admin@situpay.test' },
      include: { memberships: true },
    });
    const privateAdminMembership = privateAdmin.memberships[0];
    if (!privateAdminMembership) {
      throw new Error('Membership admin tidak ditemukan');
    }
    const ownerPrivateOrgId = privateProject.ownerOrgId;
    if (!ownerPrivateOrgId) {
      throw new Error('Owner org proyek swasta tidak ditemukan');
    }

    const attackerOrg = await prisma.organization.create({
      data: { type: 'CONTRACTOR', name: 'PT Kontraktor Penyerang' },
    });
    const attackerAdmin = await createUser(
      attackerOrg.id,
      'CONTRACTOR_ADMIN',
      'attacker-admin@situpay.test',
      'Attacker Admin',
      attackerHash,
    );
    await createUser(
      attackerOrg.id,
      'QS_ENGINEER',
      'attacker-qs@situpay.test',
      'Attacker QS',
      attackerHash,
    );
    await createUser(
      attackerOrg.id,
      'PROJECT_MANAGER',
      'attacker-pm@situpay.test',
      'Attacker PM',
      attackerHash,
    );
    await createUser(
      attackerOrg.id,
      'FINANCE_AR',
      'attacker-finance@situpay.test',
      'Attacker Finance',
      attackerHash,
    );
    await createUser(
      ownerPrivateOrgId,
      'OWNER_VIEWER',
      'owner.noaccess@klien.test',
      'Owner No Access',
      attackerHash,
    );

    const cookies = {
      attackerAdmin: await login('attacker-admin@situpay.test', ATTACKER_PASSWORD),
      attackerQs: await login('attacker-qs@situpay.test', ATTACKER_PASSWORD),
      attackerPm: await login('attacker-pm@situpay.test', ATTACKER_PASSWORD),
      attackerFin: await login('attacker-finance@situpay.test', ATTACKER_PASSWORD),
      ownerNoAccess: await login('owner.noaccess@klien.test', ATTACKER_PASSWORD),
      ownerGovernment: await login('owner.reviewer@pemerintah.test', DEMO_PASSWORD),
      ownerPrivate: await login('owner.reviewer@klien.test', DEMO_PASSWORD),
      ownerPrivateViewer: await login('owner.viewer@klien.test', DEMO_PASSWORD),
    };

    const privateOrder = await prisma.changeOrder.create({
      data: {
        contractId: privateContract.id,
        number: 'CO-SEC-1',
        title: 'Addendum rahasia',
        reason: 'Alasan internal',
        status: 'OWNER_REVIEW',
        lines: {
          create: [
            {
              sovCode: 'SEC-1',
              description: 'Tambahan rahasia',
              measurementMode: 'WEIGHT',
              unit: 'ls',
              amount: 1_000_000n,
              sortOrder: 0,
            },
          ],
        },
      },
    });
    const privateDocument = await prisma.document.create({
      data: {
        organizationId: contractorOrg.id,
        contractId: privateContract.id,
        documentType: 'PAYMENT_CERTIFICATE',
        documentNumber: 'PC-SEC-DOC-1',
        revision: 1,
        entityType: 'PaymentCertificate',
        entityId: privateCertificate.id,
        snapshot: { sensitive: 'rahasia' },
        snapshotSha256: 'a'.repeat(64),
        status: 'PENDING',
        verificationCode: 'SECURITYDOC00001',
      },
    });
    const verifySnapshot = {
      snapshotVersion: 1,
      documentType: 'PAYMENT_CERTIFICATE',
      documentNumber: 'PC-VERIFY-SEC-1',
      revision: 1,
      contract: { id: privateContract.id, number: privateContract.number, title: 'Rahasia' },
      project: { code: 'PRJ-RAHASIA', name: 'Proyek Verifikasi Aman', location: null },
      contractorOrg: { name: 'PT Kontraktor Aman', address: null, taxId: null },
      ownerOrg: { name: 'PT Owner Aman', address: null, taxId: null },
      certificate: {
        kind: 'PROGRESS',
        certificateNo: 'PC-VERIFY-SEC-1',
        invoiceNo: 'INV-VERIFY-SEC-1',
        issueDate: '2026-12-31',
        dueDate: '2027-01-30',
        contractVersionNo: 0,
        applicationNumber: 'PA-RAHASIA-1',
        applicationRevisionNo: 1,
      },
      lines: [{ code: '1.1', description: 'Item rahasia', value: 987_654_321 }],
      adjustments: [],
      summary: { netPayable: 987_654_321, ppnAmount: 105_820_000 },
      taxRuleSet: { code: 'ID_2026_V1', name: 'Indonesia 2026' },
      actors: { approvals: [], certifiedBy: { name: 'Nama Internal Rahasia' }, issuedBy: null },
    };
    const verifyDocument = await prisma.document.create({
      data: {
        organizationId: contractorOrg.id,
        contractId: privateContract.id,
        documentType: 'PAYMENT_CERTIFICATE',
        documentNumber: 'PC-VERIFY-SEC-1',
        revision: 1,
        entityType: 'PaymentCertificate',
        entityId: privateCertificate.id,
        snapshot: verifySnapshot,
        snapshotSha256: snapshotSha256(verifySnapshot),
        pdfSha256: 'b'.repeat(64),
        status: 'READY',
        verificationCode: 'SECVERIFY0000001',
      },
    });
    const invitation = await prisma.invitation.create({
      data: {
        contractorOrgId: contractorOrg.id,
        ownerOrgId: ownerPrivateOrgId,
        projectId: privateProject.id,
        email: 'undangan.serangan@klien.test',
        role: 'OWNER_VIEWER',
        tokenHash: 'c'.repeat(64),
        expiresAt: new Date(Date.now() + 24 * 60 * 60 * 1000),
        invitedByUserId: privateAdmin.id,
      },
    });

    return {
      contractorOrg,
      privateProject,
      governmentProject,
      privateContract,
      governmentContract,
      privateOpenPeriod,
      privateMeasurement,
      privatePendingApp,
      privateCertificate,
      privatePayment,
      privateAllocation,
      governmentHandover,
      privateApproval,
      ownerNotification,
      privateAdmin,
      privateAdminMembership,
      ownerPrivateOrgId,
      attackerOrg,
      attackerAdmin,
      privateOrder,
      privateDocument,
      verifyDocument,
      invitation,
      cookies,
    };
  }

  it('enforces tenant scoping (404) across resource endpoints for foreign contractors, foreign owners and owner users without project access', async () => {
    const ctx = await buildAttackContext();
    const { cookies } = ctx;
    const idem = { idempotent: true };
    const notFoundCases: [string, PromiseLike<MinimalResponse>][] = [
      // Projects & contracts
      [
        'attacker GET project',
        get(`/api/v1/projects/${ctx.privateProject.id}`, cookies.attackerAdmin),
      ],
      [
        'attacker PATCH project',
        mutate('patch', `/api/v1/projects/${ctx.privateProject.id}`, cookies.attackerAdmin, {
          body: { name: 'Diambil alih' },
        }),
      ],
      [
        'attacker GET contract',
        get(`/api/v1/contracts/${ctx.privateContract.id}`, cookies.attackerAdmin),
      ],
      [
        'attacker PATCH contract',
        mutate('patch', `/api/v1/contracts/${ctx.privateContract.id}`, cookies.attackerQs, {
          body: { title: 'Diubah' },
        }),
      ],
      [
        'attacker GET contract versions',
        get(`/api/v1/contracts/${ctx.privateContract.id}/versions`, cookies.attackerAdmin),
      ],
      [
        'attacker GET contract version',
        get(`/api/v1/contracts/${ctx.privateContract.id}/versions/0`, cookies.attackerAdmin),
      ],
      [
        'attacker GET contract version SOV',
        get(`/api/v1/contracts/${ctx.privateContract.id}/versions/0/sov`, cookies.attackerAdmin),
      ],
      [
        'attacker GET draft SOV',
        get(`/api/v1/contracts/${ctx.privateContract.id}/draft/sov-items`, cookies.attackerQs),
      ],
      [
        'attacker activate contract',
        mutate(
          'post',
          `/api/v1/contracts/${ctx.privateContract.id}/activate`,
          cookies.attackerAdmin,
          {
            ...idem,
            body: { expectedContractSum: 50_000_000_000 },
          },
        ),
      ],
      [
        'attacker close contract',
        mutate(
          'post',
          `/api/v1/contracts/${ctx.privateContract.id}/close`,
          cookies.attackerAdmin,
          idem,
        ),
      ],
      // Periods & measurements
      [
        'attacker GET contract periods',
        get(`/api/v1/contracts/${ctx.privateContract.id}/periods`, cookies.attackerFin),
      ],
      [
        'attacker GET period',
        get(`/api/v1/periods/${ctx.privateOpenPeriod.id}`, cookies.attackerFin),
      ],
      [
        'attacker PATCH period',
        mutate('patch', `/api/v1/periods/${ctx.privateOpenPeriod.id}`, cookies.attackerFin, {
          body: { label: 'Diubah' },
        }),
      ],
      [
        'attacker close period',
        mutate('post', `/api/v1/periods/${ctx.privateOpenPeriod.id}/close`, cookies.attackerFin, {
          ...idem,
          body: { confirm: true },
        }),
      ],
      [
        'attacker GET period measurements',
        get(`/api/v1/periods/${ctx.privateOpenPeriod.id}/measurements`, cookies.attackerQs),
      ],
      [
        'attacker create measurement',
        mutate(
          'post',
          `/api/v1/periods/${ctx.privateOpenPeriod.id}/measurements`,
          cookies.attackerQs,
          {
            body: {},
          },
        ),
      ],
      [
        'attacker GET measurement',
        get(`/api/v1/measurements/${ctx.privateMeasurement.id}`, cookies.attackerQs),
      ],
      [
        'attacker PUT measurement lines',
        mutate(
          'put',
          `/api/v1/measurements/${ctx.privateMeasurement.id}/lines`,
          cookies.attackerQs,
          {
            body: {
              lines: [{ sovItemId: '00000000-0000-4000-8000-000000000000', cumQty: '1' }],
            },
          },
        ),
      ],
      [
        'attacker confirm measurement',
        mutate(
          'post',
          `/api/v1/measurements/${ctx.privateMeasurement.id}/confirm`,
          cookies.attackerPm,
          idem,
        ),
      ],
      // Payment applications & approvals
      [
        'attacker GET applications',
        get(`/api/v1/contracts/${ctx.privateContract.id}/payment-applications`, cookies.attackerQs),
      ],
      [
        'attacker create application',
        mutate(
          'post',
          `/api/v1/periods/${ctx.privateOpenPeriod.id}/payment-applications`,
          cookies.attackerQs,
          { body: {} },
        ),
      ],
      [
        'attacker GET application',
        get(`/api/v1/payment-applications/${ctx.privatePendingApp.id}`, cookies.attackerQs),
      ],
      [
        'attacker GET application revisions',
        get(
          `/api/v1/payment-applications/${ctx.privatePendingApp.id}/revisions`,
          cookies.attackerQs,
        ),
      ],
      [
        'attacker GET application preview',
        get(`/api/v1/payment-applications/${ctx.privatePendingApp.id}/preview`, cookies.attackerQs),
      ],
      [
        'attacker PUT application draft',
        mutate(
          'put',
          `/api/v1/payment-applications/${ctx.privatePendingApp.id}/draft`,
          cookies.attackerQs,
          { body: { adjustments: [] } },
        ),
      ],
      [
        'attacker submit application',
        mutate(
          'post',
          `/api/v1/payment-applications/${ctx.privatePendingApp.id}/submit`,
          cookies.attackerQs,
          idem,
        ),
      ],
      [
        'attacker create application revision',
        mutate(
          'post',
          `/api/v1/payment-applications/${ctx.privatePendingApp.id}/revisions`,
          cookies.attackerQs,
          { ...idem, body: { reason: 'Alasan serangan lintas tenant' } },
        ),
      ],
      [
        'attacker cancel application',
        mutate(
          'post',
          `/api/v1/payment-applications/${ctx.privatePendingApp.id}/cancel`,
          cookies.attackerQs,
          idem,
        ),
      ],
      [
        'attacker GET approval',
        get(`/api/v1/approvals/${ctx.privateApproval.id}`, cookies.attackerPm),
      ],
      [
        'attacker decide approval',
        mutate(
          'post',
          `/api/v1/approvals/${ctx.privateApproval.id}/steps/1/decision`,
          cookies.attackerPm,
          { ...idem, body: { decision: 'APPROVE' } },
        ),
      ],
      // Certificates, position, reports, ledgers, payments
      [
        'attacker GET certificates',
        get(`/api/v1/contracts/${ctx.privateContract.id}/certificates`, cookies.attackerAdmin),
      ],
      [
        'attacker GET certificate',
        get(`/api/v1/certificates/${ctx.privateCertificate.id}`, cookies.attackerAdmin),
      ],
      [
        'attacker GET position',
        get(`/api/v1/contracts/${ctx.privateContract.id}/position`, cookies.attackerFin),
      ],
      [
        'attacker GET billing summary',
        get(`/api/v1/contracts/${ctx.privateContract.id}/billing-summary`, cookies.attackerFin),
      ],
      [
        'attacker GET underbilling',
        get(
          `/api/v1/contracts/${ctx.privateContract.id}/reports/underbilling`,
          cookies.attackerFin,
        ),
      ],
      [
        'attacker GET summary report',
        get(`/api/v1/contracts/${ctx.privateContract.id}/reports/summary`, cookies.attackerFin),
      ],
      [
        'attacker GET advance ledger',
        get(`/api/v1/contracts/${ctx.privateContract.id}/advance-ledger`, cookies.attackerFin),
      ],
      [
        'attacker GET retention ledger',
        get(`/api/v1/contracts/${ctx.privateContract.id}/retention-ledger`, cookies.attackerFin),
      ],
      [
        'attacker issue retention release',
        mutate(
          'post',
          `/api/v1/contracts/${ctx.privateContract.id}/retention-releases`,
          cookies.attackerFin,
          { ...idem, body: { milestone: 'PHO' } },
        ),
      ],
      [
        'attacker GET receivables',
        get(`/api/v1/contracts/${ctx.privateContract.id}/receivables`, cookies.attackerFin),
      ],
      [
        'attacker GET ar aging',
        get(`/api/v1/contracts/${ctx.privateContract.id}/ar-aging`, cookies.attackerFin),
      ],
      [
        'attacker GET payments',
        get(`/api/v1/contracts/${ctx.privateContract.id}/payments`, cookies.attackerFin),
      ],
      [
        'attacker GET payment',
        get(`/api/v1/payments/${ctx.privatePayment.id}`, cookies.attackerFin),
      ],
      [
        'attacker record payment',
        mutate(
          'post',
          `/api/v1/contracts/${ctx.privateContract.id}/payments`,
          cookies.attackerFin,
          {
            ...idem,
            body: {
              amount: 1_000_000,
              paidAt: '2026-12-01',
              reference: 'TRF-SERANGAN',
              method: 'BANK_TRANSFER',
            },
          },
        ),
      ],
      [
        'attacker allocate payment',
        mutate(
          'post',
          `/api/v1/payments/${ctx.privatePayment.id}/allocations`,
          cookies.attackerFin,
          {
            ...idem,
            body: {
              allocations: [{ certificateId: ctx.privateCertificate.id, amount: 1_000_000 }],
            },
          },
        ),
      ],
      [
        'attacker void payment',
        mutate('post', `/api/v1/payments/${ctx.privatePayment.id}/void`, cookies.attackerFin, idem),
      ],
      [
        'attacker reverse allocation',
        mutate(
          'post',
          `/api/v1/payment-allocations/${ctx.privateAllocation.id}/reverse`,
          cookies.attackerFin,
          { ...idem, body: { reason: 'Serangan' } },
        ),
      ],
      // Addendum & handover
      [
        'attacker GET change orders',
        get(`/api/v1/contracts/${ctx.privateContract.id}/change-orders`, cookies.attackerPm),
      ],
      [
        'attacker GET change order',
        get(`/api/v1/change-orders/${ctx.privateOrder.id}`, cookies.attackerPm),
      ],
      [
        'attacker GET change order preview',
        get(`/api/v1/change-orders/${ctx.privateOrder.id}/preview`, cookies.attackerPm),
      ],
      [
        'attacker PATCH change order',
        mutate('patch', `/api/v1/change-orders/${ctx.privateOrder.id}`, cookies.attackerPm, {
          body: { title: 'Diubah' },
        }),
      ],
      [
        'attacker submit change order',
        mutate(
          'post',
          `/api/v1/change-orders/${ctx.privateOrder.id}/submit`,
          cookies.attackerPm,
          idem,
        ),
      ],
      [
        'attacker cancel change order',
        mutate(
          'post',
          `/api/v1/change-orders/${ctx.privateOrder.id}/cancel`,
          cookies.attackerPm,
          idem,
        ),
      ],
      [
        'attacker GET handover events',
        get(`/api/v1/contracts/${ctx.privateContract.id}/handover-events`, cookies.attackerPm),
      ],
      [
        'attacker create handover event',
        mutate(
          'post',
          `/api/v1/contracts/${ctx.privateContract.id}/handover-events`,
          cookies.attackerPm,
          { ...idem, body: { kind: 'PHO', eventDate: '2026-12-01' } },
        ),
      ],
      // Documents
      [
        'attacker GET document',
        get(`/api/v1/documents/${ctx.privateDocument.id}`, cookies.attackerAdmin),
      ],
      [
        'attacker download document',
        get(`/api/v1/documents/${ctx.privateDocument.id}/download`, cookies.attackerAdmin),
      ],
      [
        'attacker reissue document',
        mutate(
          'post',
          `/api/v1/documents/${ctx.privateDocument.id}/revisions`,
          cookies.attackerAdmin,
          {
            ...idem,
            body: { reason: 'Serangan revisi dokumen' },
          },
        ),
      ],
      // Notifications, members, invitations
      [
        'attacker mark owner notification read',
        mutate(
          'post',
          `/api/v1/notifications/${ctx.ownerNotification.id}/read`,
          cookies.attackerAdmin,
        ),
      ],
      [
        'owner without access mark notification read',
        mutate(
          'post',
          `/api/v1/notifications/${ctx.ownerNotification.id}/read`,
          cookies.ownerNoAccess,
        ),
      ],
      [
        'attacker update victim member roles',
        mutate(
          'patch',
          `/api/v1/members/${ctx.privateAdminMembership.id}/roles`,
          cookies.attackerAdmin,
          { body: { roles: ['QS_ENGINEER'] } },
        ),
      ],
      [
        'attacker remove victim member',
        mutate('delete', `/api/v1/members/${ctx.privateAdminMembership.id}`, cookies.attackerAdmin),
      ],
      [
        'attacker revoke victim invitation',
        mutate('delete', `/api/v1/invitations/${ctx.invitation.id}`, cookies.attackerAdmin),
      ],
      // Owner with no access / owner from another org
      [
        'owner no-access GET project',
        get(`/api/v1/projects/${ctx.privateProject.id}`, cookies.ownerNoAccess),
      ],
      [
        'owner other org GET project',
        get(`/api/v1/projects/${ctx.privateProject.id}`, cookies.ownerGovernment),
      ],
      [
        'owner no-access GET contract',
        get(`/api/v1/contracts/${ctx.privateContract.id}`, cookies.ownerNoAccess),
      ],
      [
        'owner other org GET contract',
        get(`/api/v1/contracts/${ctx.privateContract.id}`, cookies.ownerGovernment),
      ],
      [
        'owner other org GET versions',
        get(`/api/v1/contracts/${ctx.privateContract.id}/versions`, cookies.ownerGovernment),
      ],
      [
        'owner other org GET application',
        get(`/api/v1/payment-applications/${ctx.privatePendingApp.id}`, cookies.ownerGovernment),
      ],
      [
        'owner no-access GET certificates',
        get(`/api/v1/contracts/${ctx.privateContract.id}/certificates`, cookies.ownerNoAccess),
      ],
      [
        'owner other org GET certificate',
        get(`/api/v1/certificates/${ctx.privateCertificate.id}`, cookies.ownerGovernment),
      ],
      [
        'owner other org GET billing summary',
        get(`/api/v1/contracts/${ctx.privateContract.id}/billing-summary`, cookies.ownerGovernment),
      ],
      [
        'owner other org GET ar aging',
        get(`/api/v1/contracts/${ctx.privateContract.id}/ar-aging`, cookies.ownerGovernment),
      ],
      [
        'owner other org GET handover events',
        get(`/api/v1/contracts/${ctx.privateContract.id}/handover-events`, cookies.ownerGovernment),
      ],
      [
        'owner other org GET change orders',
        get(`/api/v1/contracts/${ctx.privateContract.id}/change-orders`, cookies.ownerGovernment),
      ],
      [
        'owner other org GET change order',
        get(`/api/v1/change-orders/${ctx.privateOrder.id}`, cookies.ownerGovernment),
      ],
      [
        'owner other org GET document',
        get(`/api/v1/documents/${ctx.privateDocument.id}`, cookies.ownerGovernment),
      ],
      [
        'owner no-access GET document',
        get(`/api/v1/documents/${ctx.privateDocument.id}`, cookies.ownerNoAccess),
      ],
      [
        'owner no-access portal activity for contract',
        get(`/api/v1/portal/activity?contractId=${ctx.privateContract.id}`, cookies.ownerNoAccess),
      ],
      [
        'owner government portal activity for private contract',
        get(
          `/api/v1/portal/activity?contractId=${ctx.privateContract.id}`,
          cookies.ownerGovernment,
        ),
      ],
      // Owner decisions from wrong owner
      [
        'owner government decide private application',
        mutate(
          'post',
          `/api/v1/payment-applications/${ctx.privatePendingApp.id}/owner-decision`,
          cookies.ownerGovernment,
          { ...idem, body: { decision: 'REJECT', comment: 'Serangan' } },
        ),
      ],
      [
        'owner government decide private change order',
        mutate(
          'post',
          `/api/v1/change-orders/${ctx.privateOrder.id}/owner-decision`,
          cookies.ownerGovernment,
          {
            ...idem,
            body: { decision: 'APPROVE' },
          },
        ),
      ],
      [
        'owner private decide government handover',
        mutate(
          'post',
          `/api/v1/handover-events/${ctx.governmentHandover.id}/owner-decision`,
          cookies.ownerPrivate,
          { ...idem, body: { decision: 'APPROVE' } },
        ),
      ],
    ];

    for (const [label, promise] of notFoundCases) {
      expectNotFound(await promise, label);
    }

    // Scoped list endpoints return only the caller's own data, never victim data.
    const attackerAudit = await get(
      `/api/v1/audit-events?entityType=Contract&entityId=${ctx.privateContract.id}`,
      cookies.attackerAdmin,
    );
    expect(attackerAudit.status).toBe(200);
    expect(attackerAudit.body).toEqual({ items: [], nextCursor: null });
    const attackerProjects = await get('/api/v1/projects', cookies.attackerAdmin);
    expect(attackerProjects.status).toBe(200);
    expect(attackerProjects.body).toEqual([]);
    const attackerNotifications = await get('/api/v1/notifications', cookies.attackerAdmin);
    expect(attackerNotifications.status).toBe(200);
    expect(attackerNotifications.body).toEqual({ items: [], unreadCount: 0 });
    const attackerInvitations = await get('/api/v1/invitations', cookies.attackerAdmin);
    expect(attackerInvitations.status).toBe(200);
    expect(attackerInvitations.body).toEqual([]);
    const noAccessActivity = await get('/api/v1/portal/activity', cookies.ownerNoAccess);
    expect(noAccessActivity.status).toBe(200);
    expect(noAccessActivity.body).toEqual([]);
    const ownerOrg = await get('/api/v1/organizations/current', cookies.attackerAdmin);
    expect(ownerOrg.status).toBe(200);
    expect(ownerOrg.body.id).toBe(ctx.attackerOrg.id);

    // Owner cannot perform contractor-only actions; contractor cannot perform owner-only actions.
    const forbiddenCases: [string, PromiseLike<MinimalResponse>][] = [
      [
        'owner create project',
        mutate('post', '/api/v1/projects', cookies.ownerPrivate, {
          body: { code: 'PRJ-OWNER', name: 'Proyek Owner' },
        }),
      ],
      [
        'owner create period',
        mutate(
          'post',
          `/api/v1/contracts/${ctx.privateContract.id}/periods`,
          cookies.ownerPrivate,
          {
            body: { label: 'Termin X', startDate: '2026-04-01', endDate: '2026-04-30' },
          },
        ),
      ],
      [
        'owner record payment',
        mutate(
          'post',
          `/api/v1/contracts/${ctx.privateContract.id}/payments`,
          cookies.ownerPrivate,
          {
            ...idem,
            body: {
              amount: 1_000,
              paidAt: '2026-12-01',
              reference: 'TRF-OWNER',
              method: 'BANK_TRANSFER',
            },
          },
        ),
      ],
      [
        'owner reissue document',
        mutate(
          'post',
          `/api/v1/documents/${ctx.privateDocument.id}/revisions`,
          cookies.ownerPrivate,
          {
            ...idem,
            body: { reason: 'Owner tidak berhak' },
          },
        ),
      ],
      [
        'owner viewer decide application',
        mutate(
          'post',
          `/api/v1/payment-applications/${ctx.privatePendingApp.id}/owner-decision`,
          cookies.ownerPrivateViewer,
          { ...idem, body: { decision: 'REJECT', comment: 'Viewer tidak berhak' } },
        ),
      ],
      [
        'contractor decide application as owner',
        mutate(
          'post',
          `/api/v1/payment-applications/${ctx.privatePendingApp.id}/owner-decision`,
          cookies.attackerAdmin,
          { ...idem, body: { decision: 'REJECT', comment: 'Kontraktor tidak berhak' } },
        ),
      ],
      [
        'contractor decide change order as owner',
        mutate(
          'post',
          `/api/v1/change-orders/${ctx.privateOrder.id}/owner-decision`,
          cookies.attackerPm,
          {
            ...idem,
            body: { decision: 'APPROVE' },
          },
        ),
      ],
      [
        'contractor decide handover as owner',
        mutate(
          'post',
          `/api/v1/handover-events/${ctx.governmentHandover.id}/owner-decision`,
          cookies.attackerPm,
          { ...idem, body: { decision: 'APPROVE' } },
        ),
      ],
      ['contractor GET portal activity', get('/api/v1/portal/activity', cookies.attackerAdmin)],
      ['owner GET dashboard', get('/api/v1/dashboard', cookies.ownerPrivate)],
      ['owner GET audit events', get('/api/v1/audit-events', cookies.ownerPrivate)],
    ];
    for (const [label, promise] of forbiddenCases) {
      expectForbidden(await promise, label);
    }
  });

  it('enforces CSRF/Origin on mutations, session rotation/revocation/expiry, cookie flags and authentication', async () => {
    const ctx = await buildAttackContext();
    const { cookies } = ctx;

    // Cookie flags & opaque token storage.
    rateLimit.reset();
    const loginResponse = await mutate('post', '/api/v1/auth/login', null, {
      body: { email: 'admin@situpay.test', password: DEMO_PASSWORD },
    });
    expect(loginResponse.status).toBe(200);
    const setCookie = (loginResponse.headers['set-cookie'] as unknown as string[])[0] ?? '';
    expect(setCookie).toContain('situpay_session=');
    expect(setCookie).toContain('HttpOnly');
    expect(setCookie).toContain('Path=/');
    expect(setCookie).toContain('SameSite=Lax');
    expect(setCookie).toMatch(/Max-Age=\d+/);
    expect(setCookie).not.toContain('Secure');
    expect(JSON.stringify(loginResponse.body)).not.toContain('password');
    const loginCookie = extractSessionCookie(loginResponse.headers['set-cookie']);
    const rawToken = loginCookie.replace('situpay_session=', '');
    expect(rawToken.length).toBeGreaterThanOrEqual(43);
    const sessions = await prisma.session.findMany({
      where: { user: { email: 'admin@situpay.test' } },
      orderBy: { createdAt: 'desc' },
    });
    expect(sessions.length).toBeGreaterThan(0);
    expect(sessions.some((session) => session.tokenHash === rawToken)).toBe(false);
    expect(sessions.some((session) => session.tokenHash === sha256Hex(rawToken))).toBe(true);

    // Login rotates token.
    const secondLogin = await mutate('post', '/api/v1/auth/login', null, {
      body: { email: 'admin@situpay.test', password: DEMO_PASSWORD },
    });
    const secondCookie = extractSessionCookie(secondLogin.headers['set-cookie']);
    expect(secondCookie).not.toBe(loginCookie);

    // CSRF: missing headers, missing custom header, bad origin all rejected before state change.
    const notificationBefore = await get('/api/v1/notifications', cookies.ownerPrivate);
    expect(notificationBefore.body.unreadCount).toBe(1);
    const noHeaders = await http()
      .post('/api/v1/notifications/read-all')
      .set('Cookie', cookies.ownerPrivate);
    expect(noHeaders.status).toBe(403);
    expect(noHeaders.body.error.code).toBe('CSRF_FAILED');
    const missingCustom = await http()
      .post('/api/v1/notifications/read-all')
      .set('Origin', 'http://localhost:3000')
      .set('Cookie', cookies.ownerPrivate);
    expect(missingCustom.status).toBe(403);
    expect(missingCustom.body.error.code).toBe('CSRF_FAILED');
    const badOrigin = await http()
      .post('/api/v1/notifications/read-all')
      .set('Origin', 'https://evil.example')
      .set('X-Requested-With', 'situpay-web')
      .set('Cookie', cookies.ownerPrivate);
    expect(badOrigin.status).toBe(403);
    expect(badOrigin.body.error.code).toBe('CSRF_FAILED');
    const afterFailedCsrf = await get('/api/v1/notifications', cookies.ownerPrivate);
    expect(afterFailedCsrf.body.unreadCount).toBe(1);
    // Allowed Referer (without Origin) + custom header passes CSRF.
    const byReferer = await http()
      .post('/api/v1/notifications/read-all')
      .set('Referer', 'http://localhost:3000/portal/notifications')
      .set('X-Requested-With', 'situpay-web')
      .set('Cookie', cookies.ownerPrivate);
    expect(byReferer.status).toBe(200);
    expect(byReferer.body).toEqual({ updated: 1, unreadCount: 0 });
    // Safe GET works without CSRF headers.
    const safeGet = await http().get('/api/v1/auth/me').set('Cookie', loginCookie);
    expect(safeGet.status).toBe(200);

    // Session revocation on logout.
    const logout = await mutate('post', '/api/v1/auth/logout', loginCookie);
    expect(logout.status).toBe(204);
    expectUnauthenticated(await get('/api/v1/auth/me', loginCookie), 'session after logout');
    // Expired session rejected.
    const sessionRow = await prisma.session.findFirstOrThrow({
      where: { tokenHash: sha256Hex(secondCookie.replace('situpay_session=', '')) },
    });
    await prisma.session.update({
      where: { id: sessionRow.id },
      data: { expiresAt: new Date(Date.now() - 1000) },
    });
    expectUnauthenticated(await get('/api/v1/auth/me', secondCookie), 'expired session');
    // Revoked session rejected even before expiry.
    const liveCookie = await login('admin@situpay.test', DEMO_PASSWORD);
    const liveRow = await prisma.session.findFirstOrThrow({
      where: { tokenHash: sha256Hex(liveCookie.replace('situpay_session=', '')) },
    });
    await prisma.session.update({
      where: { id: liveRow.id },
      data: { revokedAt: new Date() },
    });
    expectUnauthenticated(await get('/api/v1/auth/me', liveCookie), 'revoked session');
    // Garbage cookie rejected.
    expectUnauthenticated(
      await get('/api/v1/auth/me', 'situpay_session=not-a-real-token'),
      'garbage cookie',
    );

    // Protected endpoints require authentication and return specific error code.
    const protectedCases = [
      '/api/v1/auth/me',
      '/api/v1/projects',
      '/api/v1/notifications',
      '/api/v1/dashboard',
      '/api/v1/portal/activity',
      '/api/v1/audit-events',
      `/api/v1/contracts/${ctx.privateContract.id}`,
      `/api/v1/certificates/${ctx.privateCertificate.id}`,
      `/api/v1/documents/${ctx.privateDocument.id}`,
      `/api/v1/documents/${ctx.privateDocument.id}/download`,
      `/api/v1/contracts/${ctx.privateContract.id}/billing-summary`,
      `/api/v1/payment-applications/${ctx.privatePendingApp.id}`,
    ];
    for (const path of protectedCases) {
      expectUnauthenticated(await get(path), `unauthenticated GET ${path}`);
    }
    const unauthMutation = await mutate('post', '/api/v1/notifications/read-all', null);
    expectUnauthenticated(unauthMutation, 'unauthenticated mutation');
  });

  it('rate limits login, registration, invitations and public verification with Retry-After', async () => {
    const ctx = await buildAttackContext();

    // Login: 5 attempts per email+IP, 6th blocked.
    rateLimit.reset();
    for (let attempt = 0; attempt < 5; attempt += 1) {
      const response = await mutate('post', '/api/v1/auth/login', null, {
        body: { email: 'admin@situpay.test', password: 'SalahTerus123!' },
      });
      expect(response.status).toBe(401);
      expect(response.body.error.code).toBe('INVALID_CREDENTIALS');
    }
    expectRateLimited(
      await mutate('post', '/api/v1/auth/login', null, {
        body: { email: 'admin@situpay.test', password: 'SalahTerus123!' },
      }),
      'login rate limit',
    );

    // Registration: 10 attempts per email+IP.
    rateLimit.reset();
    const email = 'rate-limit-register@situpay.test';
    for (let attempt = 0; attempt < 10; attempt += 1) {
      const response = await mutate('post', '/api/v1/auth/register-contractor', null, {
        body: {
          orgName: 'PT Rate Limit',
          name: 'Rate Limit',
          email,
          password: 'SitupayDemo123!',
        },
      });
      expect([201, 409]).toContain(response.status);
    }
    expectRateLimited(
      await mutate('post', '/api/v1/auth/register-contractor', null, {
        body: {
          orgName: 'PT Rate Limit',
          name: 'Rate Limit',
          email,
          password: 'SitupayDemo123!',
        },
      }),
      'register rate limit',
    );

    // Invitation preview (public): 30 attempts per IP.
    rateLimit.reset();
    for (let attempt = 0; attempt < 30; attempt += 1) {
      const response = await get(`/api/v1/invitations/token-palsu-${attempt}/preview`);
      expectNotFound(response, `invitation preview ${attempt}`);
    }
    expectRateLimited(
      await get('/api/v1/invitations/token-palsu-akhir/preview'),
      'invitation preview rate limit',
    );

    // Invitation accept (public): 10 attempts per IP.
    rateLimit.reset();
    for (let attempt = 0; attempt < 10; attempt += 1) {
      const response = await mutate('post', '/api/v1/invitations/accept', null, {
        body: {
          token: `token-palsu-${String(attempt).padStart(4, '0')}`,
          name: 'Xy',
          password: 'SitupayDemo123!',
        },
      });
      expectNotFound(response, `invitation accept ${attempt}`);
    }
    expectRateLimited(
      await mutate('post', '/api/v1/invitations/accept', null, {
        body: { token: 'token-palsu-akhir', name: 'Xy', password: 'SitupayDemo123!' },
      }),
      'invitation accept rate limit',
    );

    // Invitation create (authenticated): 20 attempts per IP+email.
    const adminCookie = await login('admin@situpay.test', DEMO_PASSWORD);
    rateLimit.reset();
    const invitationBody = {
      email: 'target-undangan@klien.test',
      projectId: ctx.privateProject.id,
      role: 'OWNER_VIEWER',
    };
    for (let attempt = 0; attempt < 20; attempt += 1) {
      const response = await mutate('post', '/api/v1/invitations', adminCookie, {
        idempotent: true,
        body: invitationBody,
      });
      expect([201, 409]).toContain(response.status);
    }
    expectRateLimited(
      await mutate('post', '/api/v1/invitations', adminCookie, {
        idempotent: true,
        body: invitationBody,
      }),
      'invitation create rate limit',
    );

    // Public verification: 30 attempts per IP.
    rateLimit.reset();
    for (let attempt = 0; attempt < 30; attempt += 1) {
      const response = await get(`/api/v1/verify/NONEXISTENT${String(attempt).padStart(5, '0')}`);
      expectNotFound(response, `verify ${attempt}`);
    }
    expectRateLimited(await get('/api/v1/verify/NONEXISTENTFINAL'), 'verify rate limit');
  });

  it('public verification returns only metadata and hashes without leaking amounts, items or internal users', async () => {
    const ctx = await buildAttackContext();
    const valid = await get(`/api/v1/verify/${ctx.verifyDocument.verificationCode}`);
    expect(valid.status).toBe(200);
    expect(valid.body).toEqual({
      status: 'VALID',
      documentType: 'PAYMENT_CERTIFICATE',
      documentNumber: 'PC-VERIFY-SEC-1',
      revision: 1,
      projectName: 'Proyek Verifikasi Aman',
      contractorOrgName: 'PT Kontraktor Aman',
      ownerOrgName: 'PT Owner Aman',
      issuedAt: '2026-12-31',
      snapshotSha256: ctx.verifyDocument.snapshotSha256,
      pdfSha256: 'b'.repeat(64),
    });
    const serialized = JSON.stringify(valid.body);
    for (const secret of [
      '987654321',
      '987.654.321',
      '105820000',
      'Item rahasia',
      'Nama Internal Rahasia',
      'PA-RAHASIA-1',
      'ID_2026_V1',
      'lines',
      'netPayable',
      'adjustments',
      'actors',
    ]) {
      expect(serialized).not.toContain(secret);
    }
    // Lowercase code resolves; unknown code returns generic NOT_FOUND.
    const lower = await get(`/api/v1/verify/${ctx.verifyDocument.verificationCode.toLowerCase()}`);
    expect(lower.status).toBe(200);
    expect(lower.body.documentNumber).toBe('PC-VERIFY-SEC-1');
    expectNotFound(await get(`/api/v1/verify/${'Z'.repeat(16)}`), 'unknown verification code');
    expectNotFound(await get('/api/v1/verify/SHORT'), 'short verification code');
  });
});
