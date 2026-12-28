import { randomUUID } from 'node:crypto';
import type { NestExpressApplication } from '@nestjs/platform-express';
import request from 'supertest';
import { WorkerService } from '../../src/modules/jobs/worker.service';
import { MailService } from '../../src/platform/mail/mail.service';
import { RateLimitService } from '../../src/platform/http/rate-limit.service';
import { PrismaService } from '../../src/platform/prisma/prisma.service';
import { PasswordService } from '../../src/platform/security/password.service';
import { createTestApp, extractSessionCookie, resetDatabase, WEB_HEADERS } from '../test-app';

const suffix = () => `${Date.now()}-${Math.random().toString(36).slice(2)}`;

type MemberRole = 'QS_ENGINEER' | 'PROJECT_MANAGER' | 'FINANCE_AR';

describe('In-app notifications & optional email jobs (e2e)', () => {
  let app: NestExpressApplication;
  let prisma: PrismaService;
  let rateLimit: RateLimitService;
  let passwords: PasswordService;
  let worker: WorkerService;

  beforeAll(async () => {
    const created = await createTestApp();
    app = created.app;
    prisma = created.prisma;
    rateLimit = app.get(RateLimitService);
    passwords = app.get(PasswordService);
    worker = app.get(WorkerService);
  });

  beforeEach(async () => {
    await resetDatabase(prisma);
    rateLimit.reset();
  });

  afterAll(async () => {
    await app.close();
  });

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
      email,
    };
  }

  async function createUser(
    organizationId: string,
    roles: (MemberRole | 'OWNER_REVIEWER' | 'OWNER_VIEWER')[],
    label: string,
  ) {
    const email = `${label}-${suffix()}@situpay.test`.toLowerCase();
    const user = await prisma.user.create({
      data: { email, name: label, passwordHash: await passwords.hash('NotifDemo123!') },
    });
    await prisma.membership.create({
      data: { userId: user.id, organizationId, roles: { create: roles.map((role) => ({ role })) } },
    });
    return { userId: user.id, email };
  }

  async function login(email: string) {
    const response = await request(app.getHttpServer())
      .post('/api/v1/auth/login')
      .set(WEB_HEADERS)
      .send({ email, password: 'NotifDemo123!' });
    expect(response.status).toBe(200);
    return extractSessionCookie(response.headers['set-cookie']);
  }

  async function listNotifications(cookie: string, query = '') {
    return request(app.getHttpServer()).get(`/api/v1/notifications${query}`).set('Cookie', cookie);
  }

  it('notifies the right owner/contractor recipients across the billing flow, without tenant leaks, and supports idempotent read', async () => {
    const admin = await registerAdmin('Notif');
    const qs = await createUser(admin.orgId, ['QS_ENGINEER'], 'qs');
    const pm = await createUser(admin.orgId, ['PROJECT_MANAGER'], 'pm');
    const fin = await createUser(admin.orgId, ['FINANCE_AR'], 'fin');
    const qsCookie = await login(qs.email);
    const pmCookie = await login(pm.email);
    const finCookie = await login(fin.email);
    const ownerOrg = await prisma.organization.create({
      data: { type: 'OWNER', name: `PT Owner Notif ${suffix().slice(-4)}` },
    });
    const otherOwnerOrg = await prisma.organization.create({
      data: { type: 'OWNER', name: `PT Owner Notif Lain ${suffix().slice(-4)}` },
    });
    const otherContractor = await registerAdmin('NotifLain');

    const project = await request(app.getHttpServer())
      .post('/api/v1/projects')
      .set(WEB_HEADERS)
      .set('Cookie', admin.cookie)
      .send({
        code: `PRJ-NOTIF-${suffix().slice(-6)}`,
        name: 'Proyek Notifikasi',
        ownerOrgId: ownerOrg.id,
      });
    expect(project.status).toBe(201);
    const projectId = project.body.id as string;

    const ownerReviewer = await createUser(ownerOrg.id, ['OWNER_REVIEWER'], 'owner-reviewer');
    const ownerViewer = await createUser(ownerOrg.id, ['OWNER_VIEWER'], 'owner-viewer');
    const ownerNoAccess = await createUser(ownerOrg.id, ['OWNER_REVIEWER'], 'owner-noaccess');
    const otherOwner = await createUser(otherOwnerOrg.id, ['OWNER_REVIEWER'], 'owner-other');
    for (const userId of [ownerReviewer.userId, ownerViewer.userId]) {
      await prisma.projectOwnerAccess.create({ data: { projectId, userId } });
    }
    const ownerReviewerCookie = await login(ownerReviewer.email);
    const ownerViewerCookie = await login(ownerViewer.email);
    const ownerNoAccessCookie = await login(ownerNoAccess.email);
    const otherOwnerCookie = await login(otherOwner.email);

    const contractNumber = `KTR-NOTIF-${suffix().slice(-5)}`;
    const contract = await request(app.getHttpServer())
      .post(`/api/v1/projects/${projectId}/contracts`)
      .set(WEB_HEADERS)
      .set('Cookie', admin.cookie)
      .send({
        number: contractNumber,
        title: 'Kontrak Notifikasi',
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
        description: 'Pekerjaan utama',
        measurementMode: 'QUANTITY',
        unit: 'ls',
        quantity: '100',
        unitRate: '1000000',
        sortOrder: 0,
      });
    expect(item.status).toBe(201);
    const sovItemId = item.body.id as string;
    const activated = await request(app.getHttpServer())
      .post(`/api/v1/contracts/${contractId}/activate`)
      .set(WEB_HEADERS)
      .set('Cookie', admin.cookie)
      .set('Idempotency-Key', `idem-act-${randomUUID()}`)
      .send({ expectedContractSum: 100_000_000 });
    expect(activated.status).toBe(201);

    // Period, confirmed measurement, draft and submit application.
    const period = await request(app.getHttpServer())
      .post(`/api/v1/contracts/${contractId}/periods`)
      .set(WEB_HEADERS)
      .set('Cookie', finCookie)
      .send({ label: 'Termin 1', startDate: '2026-01-01', endDate: '2026-01-31' });
    expect(period.status).toBe(201);
    const periodId = period.body.id as string;
    const measurement = await request(app.getHttpServer())
      .post(`/api/v1/periods/${periodId}/measurements`)
      .set(WEB_HEADERS)
      .set('Cookie', qsCookie)
      .send({});
    expect(measurement.status).toBe(201);
    const savedLines = await request(app.getHttpServer())
      .put(`/api/v1/measurements/${measurement.body.id as string}/lines`)
      .set(WEB_HEADERS)
      .set('Cookie', qsCookie)
      .send({ lines: [{ sovItemId, cumQty: '50' }] });
    expect(savedLines.status).toBe(200);
    const confirmed = await request(app.getHttpServer())
      .post(`/api/v1/measurements/${measurement.body.id as string}/confirm`)
      .set(WEB_HEADERS)
      .set('Cookie', pmCookie)
      .set('Idempotency-Key', `idem-conf-${randomUUID()}`)
      .send({});
    expect(confirmed.status).toBe(200);
    const draft = await request(app.getHttpServer())
      .post(`/api/v1/periods/${periodId}/payment-applications`)
      .set(WEB_HEADERS)
      .set('Cookie', qsCookie)
      .send({});
    expect(draft.status).toBe(201);
    const applicationId = draft.body.id as string;
    const applicationNumber = draft.body.number as string;
    const submitted = await request(app.getHttpServer())
      .post(`/api/v1/payment-applications/${applicationId}/submit`)
      .set(WEB_HEADERS)
      .set('Cookie', qsCookie)
      .set('Idempotency-Key', `idem-submit-${randomUUID()}`)
      .send({});
    expect(submitted.status).toBe(201);

    // Internal submit notifies contractor org only.
    const pmAfterSubmit = await listNotifications(pmCookie);
    expect(pmAfterSubmit.status).toBe(200);
    expect(pmAfterSubmit.body.unreadCount).toBe(1);
    expect(pmAfterSubmit.body.items[0]).toMatchObject({
      type: 'PAYMENT_APPLICATION_SUBMITTED',
      entityType: 'PaymentApplication',
      entityId: applicationId,
      contractId,
      readAt: null,
      title: `Pengajuan ${applicationNumber} disubmit`,
    });
    expect(pmAfterSubmit.body.items[0].body).toContain('Proyek Notifikasi');
    expect(pmAfterSubmit.body.items[0].body).not.toContain('Rp');
    expect((await listNotifications(finCookie)).body.items).toHaveLength(1);
    expect((await listNotifications(admin.cookie)).body.items).toHaveLength(1);
    expect((await listNotifications(qsCookie)).body.items).toHaveLength(1);
    expect((await listNotifications(ownerReviewerCookie)).body.items).toEqual([]);
    expect((await listNotifications(otherContractor.cookie)).body.items).toEqual([]);
    expect((await listNotifications(otherOwnerCookie)).body.items).toEqual([]);

    // Internal approvals: PM then Finance (four-eyes).
    const requestId = await prisma.approvalRequest
      .findFirstOrThrow({
        where: {
          entityType: 'PAYMENT_APPLICATION',
          entityId: applicationId,
          status: 'IN_PROGRESS',
        },
      })
      .then((request) => request.id);
    for (const [stepNo, cookie] of [
      [1, pmCookie],
      [2, finCookie],
    ] as const) {
      const decision = await request(app.getHttpServer())
        .post(`/api/v1/approvals/${requestId}/steps/${stepNo}/decision`)
        .set(WEB_HEADERS)
        .set('Cookie', cookie)
        .set('Idempotency-Key', `idem-step-${stepNo}-${randomUUID()}`)
        .send({ decision: 'APPROVE' });
      expect(decision.status).toBe(200);
    }

    const ownerReviewerList = await listNotifications(ownerReviewerCookie);
    expect(ownerReviewerList.status).toBe(200);
    expect(ownerReviewerList.body.unreadCount).toBe(1);
    expect(ownerReviewerList.body.items[0]).toMatchObject({
      type: 'PAYMENT_APPLICATION_OWNER_REVIEW',
      entityType: 'PaymentApplication',
      entityId: applicationId,
      contractId,
      title: `Pengajuan ${applicationNumber} menunggu review owner`,
    });
    expect((await listNotifications(ownerViewerCookie)).body.items).toHaveLength(1);
    expect((await listNotifications(ownerNoAccessCookie)).body.items).toEqual([]);
    expect((await listNotifications(otherOwnerCookie)).body.items).toEqual([]);
    expect((await listNotifications(pmCookie)).body.items).toHaveLength(1);

    // Owner certifies: contractor gets CERTIFICATE_ISSUED; owner does not get a new notification.
    const certify = await request(app.getHttpServer())
      .post(`/api/v1/payment-applications/${applicationId}/owner-decision`)
      .set(WEB_HEADERS)
      .set('Cookie', ownerReviewerCookie)
      .set('Idempotency-Key', `idem-owner-${randomUUID()}`)
      .send({
        decision: 'CERTIFY',
        comment: 'Disetujui sesuai opname',
        certifiedLines: [{ sovItemId, certifiedCumQty: '50' }],
      });
    expect(certify.status).toBe(200);
    expect(certify.body.status).toBe('CERTIFIED');

    const pmAfterCertify = await listNotifications(pmCookie);
    const certifiedNotifications = pmAfterCertify.body.items.filter(
      (item: { type: string }) => item.type === 'CERTIFICATE_ISSUED',
    );
    expect(certifiedNotifications).toHaveLength(1);
    expect(certifiedNotifications[0]).toMatchObject({
      entityType: 'PaymentCertificate',
      contractId,
    });
    expect(certifiedNotifications[0].body).toContain(applicationNumber);
    expect(certifiedNotifications[0].body).not.toContain('Rp');
    expect((await listNotifications(ownerReviewerCookie)).body.items).toHaveLength(1);
    expect((await listNotifications(ownerViewerCookie)).body.items).toHaveLength(1);

    // Addendum: submit -> owner review -> approve.
    const order = await request(app.getHttpServer())
      .post(`/api/v1/contracts/${contractId}/change-orders`)
      .set(WEB_HEADERS)
      .set('Cookie', pmCookie)
      .send({
        title: 'Tambahan pekerjaan',
        reason: 'Permintaan owner',
        lines: [
          {
            sovCode: 'ADD-1',
            description: 'Pekerjaan tambahan',
            measurementMode: 'WEIGHT',
            unit: 'ls',
            amount: 5_000_000,
            sortOrder: 0,
          },
        ],
      });
    expect(order.status).toBe(201);
    const orderId = order.body.id as string;
    const orderNumber = order.body.number as string;
    const orderSubmit = await request(app.getHttpServer())
      .post(`/api/v1/change-orders/${orderId}/submit`)
      .set(WEB_HEADERS)
      .set('Cookie', pmCookie)
      .set('Idempotency-Key', `idem-co-submit-${randomUUID()}`)
      .send({});
    expect(orderSubmit.status).toBe(201);
    expect(
      (await listNotifications(pmCookie)).body.items.some(
        (item: { type: string }) => item.type === 'CHANGE_ORDER_SUBMITTED',
      ),
    ).toBe(true);
    const orderRequestId = await prisma.approvalRequest
      .findFirstOrThrow({
        where: { entityType: 'CHANGE_ORDER', entityId: orderId, status: 'IN_PROGRESS' },
      })
      .then((request) => request.id);
    for (const [stepNo, cookie] of [
      [1, pmCookie],
      [2, finCookie],
    ] as const) {
      const decision = await request(app.getHttpServer())
        .post(`/api/v1/approvals/${orderRequestId}/steps/${stepNo}/decision`)
        .set(WEB_HEADERS)
        .set('Cookie', cookie)
        .set('Idempotency-Key', `idem-co-step-${stepNo}-${randomUUID()}`)
        .send({ decision: 'APPROVE' });
      expect(decision.status).toBe(200);
    }
    const ownerBeforeApprove = await listNotifications(ownerReviewerCookie);
    expect(
      ownerBeforeApprove.body.items.some(
        (item: { type: string; entityId: string }) =>
          item.type === 'CHANGE_ORDER_OWNER_REVIEW' && item.entityId === orderId,
      ),
    ).toBe(true);
    const approveOrder = await request(app.getHttpServer())
      .post(`/api/v1/change-orders/${orderId}/owner-decision`)
      .set(WEB_HEADERS)
      .set('Cookie', ownerReviewerCookie)
      .set('Idempotency-Key', `idem-co-approve-${randomUUID()}`)
      .send({ decision: 'APPROVE', comment: 'Disetujui' });
    expect(approveOrder.status).toBe(200);
    expect(
      (await listNotifications(pmCookie)).body.items.some(
        (item: { type: string; entityId: string; title: string }) =>
          item.type === 'CHANGE_ORDER_APPROVED' &&
          item.entityId === orderId &&
          item.title.includes(orderNumber),
      ),
    ).toBe(true);

    // PHO event pending owner -> confirmed.
    const handover = await request(app.getHttpServer())
      .post(`/api/v1/contracts/${contractId}/handover-events`)
      .set(WEB_HEADERS)
      .set('Cookie', pmCookie)
      .set('Idempotency-Key', `idem-pho-${randomUUID()}`)
      .send({ kind: 'PHO', eventDate: '2026-12-01' });
    expect(handover.status).toBe(201);
    expect(
      (await listNotifications(ownerViewerCookie)).body.items.some(
        (item: { type: string; entityId: string }) =>
          item.type === 'HANDOVER_PENDING_OWNER' && item.entityId === handover.body.id,
      ),
    ).toBe(true);
    const confirmHandover = await request(app.getHttpServer())
      .post(`/api/v1/handover-events/${handover.body.id as string}/owner-decision`)
      .set(WEB_HEADERS)
      .set('Cookie', ownerReviewerCookie)
      .set('Idempotency-Key', `idem-pho-ok-${randomUUID()}`)
      .send({ decision: 'APPROVE' });
    expect(confirmHandover.status).toBe(200);
    expect(
      (await listNotifications(finCookie)).body.items.some(
        (item: { type: string; entityId: string }) =>
          item.type === 'HANDOVER_CONFIRMED' && item.entityId === handover.body.id,
      ),
    ).toBe(true);

    // Payment recorded notifies contractor users.
    const payment = await request(app.getHttpServer())
      .post(`/api/v1/contracts/${contractId}/payments`)
      .set(WEB_HEADERS)
      .set('Cookie', finCookie)
      .set('Idempotency-Key', `idem-pay-${randomUUID()}`)
      .send({
        amount: 50_000_000,
        paidAt: '2026-12-20',
        reference: 'TRF-NOTIF-1',
        method: 'BANK_TRANSFER',
      });
    expect(payment.status).toBe(201);
    expect(
      (await listNotifications(finCookie)).body.items.some(
        (item: { type: string; entityId: string }) =>
          item.type === 'PAYMENT_RECORDED' && item.entityId === payment.body.id,
      ),
    ).toBe(true);
    expect((await listNotifications(otherContractor.cookie)).body.items).toEqual([]);

    // Read / read-all semantics & cross-user isolation.
    const pmList = await listNotifications(pmCookie);
    const unreadBefore = pmList.body.unreadCount as number;
    const target = pmList.body.items.find(
      (item: { readAt: string | null }) => item.readAt === null,
    );
    expect(target).toBeTruthy();
    const notifId = target.id as string;
    const mark = await request(app.getHttpServer())
      .post(`/api/v1/notifications/${notifId}/read`)
      .set(WEB_HEADERS)
      .set('Cookie', pmCookie);
    expect(mark.status).toBe(200);
    expect(mark.body.readAt).not.toBeNull();
    const markAgain = await request(app.getHttpServer())
      .post(`/api/v1/notifications/${notifId}/read`)
      .set(WEB_HEADERS)
      .set('Cookie', pmCookie);
    expect(markAgain.status).toBe(200);
    expect(markAgain.body.readAt).toBe(mark.body.readAt);
    expect((await listNotifications(pmCookie)).body.unreadCount).toBe(unreadBefore - 1);

    const otherUserMark = await request(app.getHttpServer())
      .post(`/api/v1/notifications/${notifId}/read`)
      .set(WEB_HEADERS)
      .set('Cookie', finCookie);
    expect(otherUserMark.status).toBe(404);
    const otherOrgMark = await request(app.getHttpServer())
      .post(`/api/v1/notifications/${notifId}/read`)
      .set(WEB_HEADERS)
      .set('Cookie', otherContractor.cookie);
    expect(otherOrgMark.status).toBe(404);
    const invalidId = await request(app.getHttpServer())
      .post('/api/v1/notifications/not-a-uuid/read')
      .set(WEB_HEADERS)
      .set('Cookie', pmCookie);
    expect(invalidId.status).toBe(400);

    const readAll = await request(app.getHttpServer())
      .post('/api/v1/notifications/read-all')
      .set(WEB_HEADERS)
      .set('Cookie', pmCookie);
    expect(readAll.status).toBe(200);
    expect(readAll.body).toEqual({ updated: unreadBefore - 1, unreadCount: 0 });
    const readAllAgain = await request(app.getHttpServer())
      .post('/api/v1/notifications/read-all')
      .set(WEB_HEADERS)
      .set('Cookie', pmCookie);
    expect(readAllAgain.status).toBe(200);
    expect(readAllAgain.body).toEqual({ updated: 0, unreadCount: 0 });
    const unreadOnly = await listNotifications(pmCookie, '?unreadOnly=true');
    expect(unreadOnly.body.items).toEqual([]);
    expect(unreadOnly.body.unreadCount).toBe(0);
    const limited = await listNotifications(pmCookie, '?limit=2');
    expect(limited.body.items).toHaveLength(2);
    expect(limited.body.unreadCount).toBe(0);
    const badLimit = await listNotifications(pmCookie, '?limit=0');
    expect(badLimit.status).toBe(400);
    const anonymous = await request(app.getHttpServer()).get('/api/v1/notifications');
    expect(anonymous.status).toBe(401);

    // Notification emails are queued as jobs and processed without RESEND_API_KEY (logged).
    const emailJobs = await prisma.job.findMany({ where: { type: 'EMAIL_SEND' } });
    expect(emailJobs.length).toBeGreaterThan(0);
    const notificationJob = emailJobs.find(
      (job) => (job.payload as Record<string, unknown>).kind === 'notification',
    );
    expect(notificationJob?.payload).toMatchObject({
      kind: 'notification',
      subject: expect.stringContaining('Situpay — '),
    });
    expect(JSON.stringify(notificationJob?.payload)).not.toContain('"amount"');
    for (let processed = 0; processed < 40; processed += 1) {
      if ((await worker.runOnce()) === 0) {
        break;
      }
    }
    const emailJobsAfter = await prisma.job.findMany({ where: { type: 'EMAIL_SEND' } });
    expect(
      emailJobsAfter.every((job) => job.status === 'SUCCEEDED' && job.lastError === null),
    ).toBe(true);
  });

  it('retries a failed notification email job with backoff without rolling back the notification', async () => {
    const admin = await registerAdmin('Retry');
    const pm = await createUser(admin.orgId, ['PROJECT_MANAGER'], 'pm-retry');
    const pmCookie = await login(pm.email);
    const ownerOrg = await prisma.organization.create({
      data: { type: 'OWNER', name: `PT Owner Retry ${suffix().slice(-4)}` },
    });
    const project = await request(app.getHttpServer())
      .post('/api/v1/projects')
      .set(WEB_HEADERS)
      .set('Cookie', admin.cookie)
      .send({
        code: `PRJ-RETRY-${suffix().slice(-6)}`,
        name: 'Proyek Retry',
        ownerOrgId: ownerOrg.id,
      });
    expect(project.status).toBe(201);
    const ownerReviewer = await createUser(ownerOrg.id, ['OWNER_REVIEWER'], 'owner-retry');
    await prisma.projectOwnerAccess.create({
      data: { projectId: project.body.id as string, userId: ownerReviewer.userId },
    });
    const ownerCookie = await login(ownerReviewer.email);
    const contract = await request(app.getHttpServer())
      .post(`/api/v1/projects/${project.body.id as string}/contracts`)
      .set(WEB_HEADERS)
      .set('Cookie', admin.cookie)
      .send({
        number: `KTR-RETRY-${suffix().slice(-5)}`,
        title: 'Kontrak Retry',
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
    const handover = await request(app.getHttpServer())
      .post(`/api/v1/contracts/${contractId}/handover-events`)
      .set(WEB_HEADERS)
      .set('Cookie', pmCookie)
      .set('Idempotency-Key', `idem-pho-${randomUUID()}`)
      .send({ kind: 'PHO', eventDate: '2026-12-01' });
    expect(handover.status).toBe(201);

    const ownerNotifications = await listNotifications(ownerCookie);
    expect(ownerNotifications.body.items).toHaveLength(1);
    const job = await prisma.job.findFirstOrThrow({
      where: { type: 'EMAIL_SEND' },
      orderBy: { id: 'asc' },
    });
    expect(job.status).toBe('PENDING');
    const now = new Date();
    await prisma.job.update({
      where: { id: job.id },
      data: { maxAttempts: 2 },
    });
    // First attempt fails permanently at adapter level -> retry scheduled, notification stays.
    const mail = app.get(MailService);
    const spy = jest
      .spyOn(mail, 'sendNotification')
      .mockResolvedValueOnce('failed')
      .mockResolvedValueOnce('logged');
    expect(await worker.runOnce()).toBe(1);
    const afterFirst = await prisma.job.findUniqueOrThrow({ where: { id: job.id } });
    expect(afterFirst.status).toBe('PENDING');
    expect(afterFirst.attempts).toBe(1);
    expect(afterFirst.lastError).toContain('Email adapter failed');
    expect(afterFirst.runAt.getTime()).toBeGreaterThan(now.getTime() - 1000);
    expect((await listNotifications(ownerCookie)).body.items).toHaveLength(1);
    await prisma.job.update({
      where: { id: job.id },
      data: { runAt: new Date(Date.now() - 2_000) },
    });
    expect(await worker.runOnce()).toBe(1);
    const afterSecond = await prisma.job.findUniqueOrThrow({ where: { id: job.id } });
    expect(afterSecond.status).toBe('SUCCEEDED');
    expect(afterSecond.attempts).toBe(2);
    expect(afterSecond.lastError).toBeNull();
    spy.mockRestore();
  });
});
