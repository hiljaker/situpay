import type { NestExpressApplication } from '@nestjs/platform-express';
import request from 'supertest';
import { PrismaService } from '../../src/platform/prisma/prisma.service';
import { PasswordService } from '../../src/platform/security/password.service';
import { createTestApp, extractSessionCookie, resetDatabase, WEB_HEADERS } from '../test-app';

const suffix = () => `${Date.now()}-${Math.random().toString(36).slice(2)}`;
const dateOnly = (value: string) => new Date(`${value}T00:00:00.000Z`);
const at = (value: string) => new Date(`${value}T00:00:00.000Z`);

describe('Owner portal activity feed & visibility (e2e)', () => {
  let app: NestExpressApplication;
  let prisma: PrismaService;
  let passwords: PasswordService;

  beforeAll(async () => {
    const created = await createTestApp();
    app = created.app;
    prisma = created.prisma;
    passwords = app.get(PasswordService);
  });

  beforeEach(async () => {
    await resetDatabase(prisma);
  });

  afterAll(async () => {
    await app.close();
  });

  async function loginUser(
    organizationId: string,
    role: 'CONTRACTOR_ADMIN' | 'OWNER_REVIEWER' | 'OWNER_VIEWER',
    label: string,
  ) {
    const email = `${label}-${suffix()}@situpay.test`.toLowerCase();
    const user = await prisma.user.create({
      data: { email, name: label, passwordHash: await passwords.hash('PortalDemo123!') },
    });
    await prisma.membership.create({
      data: { userId: user.id, organizationId, roles: { create: [{ role }] } },
    });
    const login = await request(app.getHttpServer())
      .post('/api/v1/auth/login')
      .set(WEB_HEADERS)
      .send({ email, password: 'PortalDemo123!' });
    expect(login.status).toBe(200);
    return { cookie: extractSessionCookie(login.headers['set-cookie']), userId: user.id };
  }

  it('lists only owner-visible activity for accessible active/closed contracts and rejects foreign contracts', async () => {
    const contractorOrg = await prisma.organization.create({
      data: { type: 'CONTRACTOR', name: 'PT Kontraktor Portal' },
    });
    const ownerOrg = await prisma.organization.create({
      data: { type: 'OWNER', name: 'PT Owner Portal' },
    });
    const otherOwnerOrg = await prisma.organization.create({
      data: { type: 'OWNER', name: 'PT Owner Portal Lain' },
    });
    const admin = await loginUser(contractorOrg.id, 'CONTRACTOR_ADMIN', 'admin');

    const projectA = await prisma.project.create({
      data: {
        contractorOrgId: contractorOrg.id,
        ownerOrgId: ownerOrg.id,
        code: `PRJ-ACT-${suffix().slice(-5)}`,
        name: 'Proyek Aktivitas',
      },
    });
    const projectB = await prisma.project.create({
      data: {
        contractorOrgId: contractorOrg.id,
        ownerOrgId: ownerOrg.id,
        code: `PRJ-NOACC-${suffix().slice(-5)}`,
        name: 'Proyek Tanpa Akses',
      },
    });
    const projectC = await prisma.project.create({
      data: {
        contractorOrgId: contractorOrg.id,
        ownerOrgId: otherOwnerOrg.id,
        code: `PRJ-OTHER-${suffix().slice(-5)}`,
        name: 'Proyek Owner Lain',
      },
    });
    const makeContract = (
      projectId: string,
      number: string,
      status: 'ACTIVE' | 'DRAFT' = 'ACTIVE',
    ) =>
      prisma.contract.create({
        data: {
          projectId,
          contractorOrgId: contractorOrg.id,
          number,
          title: `Kontrak ${number}`,
          status,
          baselineContractSum: 100_000_000n,
          startDate: dateOnly('2026-01-01'),
          plannedCompletionDate: dateOnly('2027-12-31'),
        },
      });
    const contractA = await makeContract(projectA.id, `KTR-ACT-${suffix().slice(-5)}`);
    const contractB = await makeContract(projectB.id, `KTR-NOACC-${suffix().slice(-5)}`);
    const contractC = await makeContract(projectC.id, `KTR-OTHER-${suffix().slice(-5)}`);
    const draftContract = await makeContract(
      projectA.id,
      `KTR-DRAFT-${suffix().slice(-5)}`,
      'DRAFT',
    );

    const ownerReviewer = await loginUser(ownerOrg.id, 'OWNER_REVIEWER', 'owner-reviewer');
    await prisma.projectOwnerAccess.create({
      data: { projectId: projectA.id, userId: ownerReviewer.userId },
    });
    const ownerViewer = await loginUser(ownerOrg.id, 'OWNER_VIEWER', 'owner-viewer');
    await prisma.projectOwnerAccess.create({
      data: { projectId: projectA.id, userId: ownerViewer.userId },
    });
    const ownerNoAccess = await loginUser(ownerOrg.id, 'OWNER_REVIEWER', 'owner-noaccess');
    const otherOwner = await loginUser(otherOwnerOrg.id, 'OWNER_REVIEWER', 'owner-other');
    await prisma.projectOwnerAccess.create({
      data: { projectId: projectC.id, userId: otherOwner.userId },
    });

    const audit = (
      entityType: string,
      entityId: string,
      action: string,
      summary: string,
      contractId: string,
      occurredAt: string,
    ) =>
      prisma.auditEvent.create({
        data: {
          organizationId: contractorOrg.id,
          entityType,
          entityId,
          action,
          summary,
          metadata: { contractId },
          occurredAt: at(occurredAt),
        },
      });
    await audit(
      'PaymentApplication',
      'app-1',
      'payment_application.internal_approved',
      `Pengajuan lolos approval internal`,
      contractA.id,
      '2026-02-01',
    );
    await audit(
      'PaymentCertificate',
      'cert-1',
      'certificate.issued',
      `Sertifikat diterbitkan`,
      contractA.id,
      '2026-02-10',
    );
    await audit(
      'Payment',
      'pay-1',
      'payment.recorded',
      `Pembayaran dicatat`,
      contractA.id,
      '2026-02-20',
    );
    await audit(
      'HandoverEvent',
      'evt-1',
      'handover_event.owner_confirmed',
      `Owner mengonfirmasi PHO`,
      contractA.id,
      '2026-03-01',
    );
    // Internal-only actions must never appear in the owner feed.
    await audit(
      'PaymentApplication',
      'app-1',
      'payment_application.submitted',
      'Internal submit',
      contractA.id,
      '2026-01-30',
    );
    await audit(
      'ChangeOrder',
      'co-1',
      'change_order.created',
      'Draft addendum',
      contractA.id,
      '2026-01-31',
    );
    await audit(
      'ProgressMeasurement',
      'meas-1',
      'measurement.confirmed',
      'Pengukuran internal',
      contractA.id,
      '2026-01-29',
    );
    await audit(
      'ApprovalRequest',
      'req-1',
      'approval.step_decided',
      'Keputusan approval internal',
      contractA.id,
      '2026-01-30',
    );
    await audit(
      'PaymentApplication',
      'app-b',
      'payment_application.internal_approved',
      'Proyek tanpa akses',
      contractB.id,
      '2026-02-15',
    );
    await audit(
      'PaymentCertificate',
      'cert-c',
      'certificate.issued',
      'Owner lain',
      contractC.id,
      '2026-02-16',
    );
    await audit(
      'PaymentApplication',
      'app-draft-contract',
      'payment_application.internal_approved',
      'Kontrak draft',
      draftContract.id,
      '2026-02-17',
    );

    const list = await request(app.getHttpServer())
      .get('/api/v1/portal/activity')
      .set('Cookie', ownerReviewer.cookie);
    expect(list.status).toBe(200);
    expect(list.body).toHaveLength(4);
    expect(list.body.map((item: { action: string }) => item.action)).toEqual([
      'handover_event.owner_confirmed',
      'payment.recorded',
      'certificate.issued',
      'payment_application.internal_approved',
    ]);
    expect(list.body[0]).toEqual({
      id: expect.any(String),
      occurredAt: '2026-03-01T00:00:00.000Z',
      action: 'handover_event.owner_confirmed',
      summary: 'Owner mengonfirmasi PHO',
      entityType: 'HandoverEvent',
      entityId: 'evt-1',
      contractId: contractA.id,
      contractNumber: contractA.number,
    });
    const serialized = JSON.stringify(list.body);
    expect(serialized).not.toContain('actorUserId');
    expect(serialized).not.toContain('ownerOrgId');
    expect(serialized).not.toContain('Internal submit');
    expect(serialized).not.toContain('Draft addendum');
    expect(serialized).not.toContain('Proyek tanpa akses');
    expect(serialized).not.toContain('Owner lain');

    const limited = await request(app.getHttpServer())
      .get('/api/v1/portal/activity?limit=2')
      .set('Cookie', ownerReviewer.cookie);
    expect(limited.status).toBe(200);
    expect(limited.body).toHaveLength(2);
    expect(limited.body[0].action).toBe('handover_event.owner_confirmed');
    expect(limited.body[1].action).toBe('payment.recorded');

    const filtered = await request(app.getHttpServer())
      .get(`/api/v1/portal/activity?contractId=${contractA.id}`)
      .set('Cookie', ownerReviewer.cookie);
    expect(filtered.status).toBe(200);
    expect(filtered.body).toHaveLength(4);

    for (const forbiddenContractId of [contractB.id, contractC.id, draftContract.id]) {
      const forbidden = await request(app.getHttpServer())
        .get(`/api/v1/portal/activity?contractId=${forbiddenContractId}`)
        .set('Cookie', ownerReviewer.cookie);
      expect(forbidden.status).toBe(404);
    }

    const viewerList = await request(app.getHttpServer())
      .get('/api/v1/portal/activity')
      .set('Cookie', ownerViewer.cookie);
    expect(viewerList.status).toBe(200);
    expect(viewerList.body).toHaveLength(4);

    const noAccessList = await request(app.getHttpServer())
      .get('/api/v1/portal/activity')
      .set('Cookie', ownerNoAccess.cookie);
    expect(noAccessList.status).toBe(200);
    expect(noAccessList.body).toEqual([]);
    const noAccessContract = await request(app.getHttpServer())
      .get(`/api/v1/portal/activity?contractId=${contractA.id}`)
      .set('Cookie', ownerNoAccess.cookie);
    expect(noAccessContract.status).toBe(404);

    const otherOwnerList = await request(app.getHttpServer())
      .get('/api/v1/portal/activity')
      .set('Cookie', otherOwner.cookie);
    expect(otherOwnerList.status).toBe(200);
    expect(otherOwnerList.body).toHaveLength(1);
    expect(otherOwnerList.body[0].contractId).toBe(contractC.id);

    const invalidLimit = await request(app.getHttpServer())
      .get('/api/v1/portal/activity?limit=0')
      .set('Cookie', ownerReviewer.cookie);
    expect(invalidLimit.status).toBe(400);
    const invalidContractId = await request(app.getHttpServer())
      .get('/api/v1/portal/activity?contractId=bukan-uuid')
      .set('Cookie', ownerReviewer.cookie);
    expect(invalidContractId.status).toBe(400);

    const contractorCall = await request(app.getHttpServer())
      .get('/api/v1/portal/activity')
      .set('Cookie', admin.cookie);
    expect(contractorCall.status).toBe(403);
    const anonymous = await request(app.getHttpServer()).get('/api/v1/portal/activity');
    expect(anonymous.status).toBe(401);
  });
});
