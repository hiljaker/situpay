import { randomUUID } from 'node:crypto';
import type { NestExpressApplication } from '@nestjs/platform-express';
import request from 'supertest';
import { RateLimitService } from '../../src/platform/http/rate-limit.service';
import { PrismaService } from '../../src/platform/prisma/prisma.service';
import { PasswordService } from '../../src/platform/security/password.service';
import { createTestApp, extractSessionCookie, resetDatabase, WEB_HEADERS } from '../test-app';

type MemberRole = 'QS_ENGINEER' | 'PROJECT_MANAGER' | 'FINANCE_AR';

describe('Handover events PHO/FHO (e2e)', () => {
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

  async function createOwnerUser(
    ownerOrgId: string,
    role: 'OWNER_REVIEWER' | 'OWNER_VIEWER',
    projectId?: string,
  ) {
    const email = `${role.toLowerCase()}-${suffix()}@situpay.test`;
    const user = await prisma.user.create({
      data: { email, name: role, passwordHash: await passwords.hash('OwnerDemo123!') },
    });
    await prisma.membership.create({
      data: { userId: user.id, organizationId: ownerOrgId, roles: { create: [{ role }] } },
    });
    if (projectId) {
      await prisma.projectOwnerAccess.create({ data: { projectId, userId: user.id } });
    }
    const login = await request(app.getHttpServer())
      .post('/api/v1/auth/login')
      .set(WEB_HEADERS)
      .send({ email, password: 'OwnerDemo123!' });
    expect(login.status).toBe(200);
    return { cookie: extractSessionCookie(login.headers['set-cookie']), userId: user.id };
  }

  async function createProjectContract(
    admin: { cookie: string },
    ownerOrgId: string,
    options: { activate?: boolean } = {},
  ) {
    const project = await request(app.getHttpServer())
      .post('/api/v1/projects')
      .set(WEB_HEADERS)
      .set('Cookie', admin.cookie)
      .send({
        code: `PRJ-${suffix().slice(-6)}`,
        name: 'Proyek Handover',
        ownerOrgId,
      });
    expect(project.status).toBe(201);
    const projectId = project.body.id as string;
    const contract = await request(app.getHttpServer())
      .post(`/api/v1/projects/${projectId}/contracts`)
      .set(WEB_HEADERS)
      .set('Cookie', admin.cookie)
      .send({
        number: `KTR-HO-${suffix().slice(-6)}`,
        title: 'Kontrak Handover',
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
        description: 'Pekerjaan sipil',
        measurementMode: 'QUANTITY',
        unit: 'ls',
        quantity: '100',
        unitRate: '1000000',
        sortOrder: 0,
      });
    expect(item.status).toBe(201);
    if (options.activate !== false) {
      const activate = await request(app.getHttpServer())
        .post(`/api/v1/contracts/${contractId}/activate`)
        .set(WEB_HEADERS)
        .set('Cookie', admin.cookie)
        .set('Idempotency-Key', `idem-act-${randomUUID()}`)
        .send({ expectedContractSum: 100_000_000 });
      expect(activate.status).toBe(201);
    }
    return { projectId, contractId };
  }

  function createEvent(
    cookie: string,
    contractId: string,
    body: Record<string, unknown>,
    key = `idem-ho-${randomUUID()}`,
  ) {
    return request(app.getHttpServer())
      .post(`/api/v1/contracts/${contractId}/handover-events`)
      .set(WEB_HEADERS)
      .set('Cookie', cookie)
      .set('Idempotency-Key', key)
      .send(body);
  }

  function decide(
    cookie: string,
    eventId: string,
    body: Record<string, unknown>,
    key = `idem-hod-${randomUUID()}`,
  ) {
    return request(app.getHttpServer())
      .post(`/api/v1/handover-events/${eventId}/owner-decision`)
      .set(WEB_HEADERS)
      .set('Cookie', cookie)
      .set('Idempotency-Key', key)
      .send(body);
  }

  it('records PHO/FHO with sequence validation, owner confirmation/rejection and immutable confirmed events', async () => {
    const admin = await registerAdmin('Handover');
    const qs = await loginAs(admin.orgId, ['QS_ENGINEER']);
    const pm = await loginAs(admin.orgId, ['PROJECT_MANAGER']);
    const fin = await loginAs(admin.orgId, ['FINANCE_AR']);
    const ownerOrg = await prisma.organization.create({
      data: { type: 'OWNER', name: `PT Owner HO ${suffix().slice(-4)}` },
    });
    const { projectId, contractId } = await createProjectContract(admin, ownerOrg.id);
    const ownerReviewer = await createOwnerUser(ownerOrg.id, 'OWNER_REVIEWER', projectId);
    const ownerViewer = await createOwnerUser(ownerOrg.id, 'OWNER_VIEWER', projectId);
    const ownerNoAccess = await createOwnerUser(ownerOrg.id, 'OWNER_REVIEWER');
    const otherOwnerOrg = await prisma.organization.create({
      data: { type: 'OWNER', name: `PT Owner Lain HO ${suffix().slice(-4)}` },
    });
    const ownerOtherOrg = await createOwnerUser(otherOwnerOrg.id, 'OWNER_REVIEWER', projectId);
    const otherContractor = await registerAdmin('HandoverLain');

    const emptyList = await request(app.getHttpServer())
      .get(`/api/v1/contracts/${contractId}/handover-events`)
      .set('Cookie', pm.cookie);
    expect(emptyList.status).toBe(200);
    expect(emptyList.body).toEqual([]);

    const fhoWithoutPho = await createEvent(fin.cookie, contractId, {
      kind: 'FHO',
      eventDate: '2026-12-01',
    });
    expect(fhoWithoutPho.status).toBe(409);
    expect(fhoWithoutPho.body.error.code).toBe('HANDOVER_SEQUENCE_INVALID');
    expect(fhoWithoutPho.body.error.details).toEqual([
      expect.objectContaining({ field: 'kind', reason: 'pho_required' }),
    ]);

    const qsForbidden = await createEvent(qs.cookie, contractId, {
      kind: 'PHO',
      eventDate: '2026-12-01',
    });
    expect(qsForbidden.status).toBe(403);
    const ownerForbidden = await createEvent(ownerReviewer.cookie, contractId, {
      kind: 'PHO',
      eventDate: '2026-12-01',
    });
    expect(ownerForbidden.status).toBe(403);

    const invalidDate = await createEvent(pm.cookie, contractId, {
      kind: 'PHO',
      eventDate: '2026-02-30',
    });
    expect(invalidDate.status).toBe(400);
    const missingKey = await request(app.getHttpServer())
      .post(`/api/v1/contracts/${contractId}/handover-events`)
      .set(WEB_HEADERS)
      .set('Cookie', pm.cookie)
      .send({ kind: 'PHO', eventDate: '2026-12-01' });
    expect(missingKey.status).toBe(400);
    expect(missingKey.body.error.code).toBe('IDEMPOTENCY_KEY_REQUIRED');

    const phoKey = `idem-ho-${randomUUID()}`;
    const pho1 = await createEvent(
      pm.cookie,
      contractId,
      { kind: 'PHO', eventDate: '2026-12-01', note: 'Selesai pekerjaan' },
      phoKey,
    );
    expect(pho1.status).toBe(201);
    expect(pho1.body).toMatchObject({
      contractId,
      kind: 'PHO',
      eventDate: '2026-12-01',
      note: 'Selesai pekerjaan',
      status: 'PENDING_OWNER',
      createdByUserId: pm.userId,
      confirmedByUserId: null,
      confirmedAt: null,
      rejectionComment: null,
    });
    const pho1Replay = await createEvent(
      pm.cookie,
      contractId,
      { kind: 'PHO', eventDate: '2026-12-01', note: 'Selesai pekerjaan' },
      phoKey,
    );
    expect(pho1Replay.status).toBe(201);
    expect(pho1Replay.body.id).toBe(pho1.body.id);

    const duplicatePho = await createEvent(pm.cookie, contractId, {
      kind: 'PHO',
      eventDate: '2026-12-02',
    });
    expect(duplicatePho.status).toBe(409);
    expect(duplicatePho.body.error.code).toBe('HANDOVER_PENDING_EXISTS');

    const fhoBeforePho = await createEvent(pm.cookie, contractId, {
      kind: 'FHO',
      eventDate: '2026-11-30',
    });
    expect(fhoBeforePho.status).toBe(409);
    expect(fhoBeforePho.body.error.code).toBe('HANDOVER_SEQUENCE_INVALID');
    expect(fhoBeforePho.body.error.details).toEqual([
      expect.objectContaining({
        field: 'eventDate',
        reason: 'fho_before_pho',
        phoEventDate: '2026-12-01',
      }),
    ]);

    const fho1 = await createEvent(fin.cookie, contractId, {
      kind: 'FHO',
      eventDate: '2026-12-10',
      note: 'Masa pemeliharaan berakhir',
    });
    expect(fho1.status).toBe(201);
    expect(fho1.body).toMatchObject({
      kind: 'FHO',
      eventDate: '2026-12-10',
      status: 'PENDING_OWNER',
      createdByUserId: fin.userId,
    });
    const duplicateFho = await createEvent(pm.cookie, contractId, {
      kind: 'FHO',
      eventDate: '2026-12-11',
    });
    expect(duplicateFho.status).toBe(409);
    expect(duplicateFho.body.error.code).toBe('HANDOVER_PENDING_EXISTS');

    const listQs = await request(app.getHttpServer())
      .get(`/api/v1/contracts/${contractId}/handover-events`)
      .set('Cookie', qs.cookie);
    expect(listQs.status).toBe(200);
    expect(listQs.body.map((event: { kind: string }) => event.kind)).toEqual(['PHO', 'FHO']);
    const listOwnerReviewer = await request(app.getHttpServer())
      .get(`/api/v1/contracts/${contractId}/handover-events`)
      .set('Cookie', ownerReviewer.cookie);
    expect(listOwnerReviewer.status).toBe(200);
    expect(listOwnerReviewer.body).toHaveLength(2);
    const listOwnerViewer = await request(app.getHttpServer())
      .get(`/api/v1/contracts/${contractId}/handover-events`)
      .set('Cookie', ownerViewer.cookie);
    expect(listOwnerViewer.status).toBe(200);
    for (const cookie of [ownerNoAccess.cookie, ownerOtherOrg.cookie, otherContractor.cookie]) {
      const hidden = await request(app.getHttpServer())
        .get(`/api/v1/contracts/${contractId}/handover-events`)
        .set('Cookie', cookie);
      expect(hidden.status).toBe(404);
    }

    const createAudit = await prisma.auditEvent.findFirstOrThrow({
      where: {
        entityType: 'HandoverEvent',
        entityId: pho1.body.id as string,
        action: 'handover_event.created',
      },
    });
    expect(createAudit.organizationId).toBe(admin.orgId);
    expect(createAudit.actorUserId).toBe(pm.userId);
    expect(createAudit.metadata).toMatchObject({
      contractId,
      kind: 'PHO',
      eventDate: '2026-12-01',
    });

    const contractorDecision = await decide(admin.cookie, pho1.body.id as string, {
      decision: 'APPROVE',
    });
    expect(contractorDecision.status).toBe(403);
    const viewerDecision = await decide(ownerViewer.cookie, pho1.body.id as string, {
      decision: 'APPROVE',
    });
    expect(viewerDecision.status).toBe(403);
    for (const cookie of [ownerNoAccess.cookie, ownerOtherOrg.cookie]) {
      const hiddenDecision = await decide(cookie, pho1.body.id as string, {
        decision: 'APPROVE',
      });
      expect(hiddenDecision.status).toBe(404);
    }
    const missingDecisionKey = await request(app.getHttpServer())
      .post(`/api/v1/handover-events/${pho1.body.id as string}/owner-decision`)
      .set(WEB_HEADERS)
      .set('Cookie', ownerReviewer.cookie)
      .send({ decision: 'APPROVE' });
    expect(missingDecisionKey.status).toBe(400);
    expect(missingDecisionKey.body.error.code).toBe('IDEMPOTENCY_KEY_REQUIRED');

    const approveFhoFirst = await decide(ownerReviewer.cookie, fho1.body.id as string, {
      decision: 'APPROVE',
    });
    expect(approveFhoFirst.status).toBe(409);
    expect(approveFhoFirst.body.error.code).toBe('HANDOVER_SEQUENCE_INVALID');
    expect(approveFhoFirst.body.error.details).toEqual([
      expect.objectContaining({ field: 'kind', reason: 'pho_not_confirmed' }),
    ]);

    const rejectMissingComment = await decide(ownerReviewer.cookie, pho1.body.id as string, {
      decision: 'REJECT',
    });
    expect(rejectMissingComment.status).toBe(400);
    const rejectPho = await decide(ownerReviewer.cookie, pho1.body.id as string, {
      decision: 'REJECT',
      comment: 'Tanggal serah terima belum sesuai BA',
    });
    expect(rejectPho.status).toBe(200);
    expect(rejectPho.body).toMatchObject({
      status: 'REJECTED',
      rejectionComment: 'Tanggal serah terima belum sesuai BA',
      confirmedByUserId: null,
      confirmedAt: null,
    });
    const rejectAudit = await prisma.auditEvent.findFirstOrThrow({
      where: {
        entityType: 'HandoverEvent',
        entityId: pho1.body.id as string,
        action: 'handover_event.owner_rejected',
      },
    });
    expect(rejectAudit.actorUserId).toBe(ownerReviewer.userId);
    expect(rejectAudit.metadata).toMatchObject({
      comment: 'Tanggal serah terima belum sesuai BA',
    });
    const decideRejectedAgain = await decide(ownerReviewer.cookie, pho1.body.id as string, {
      decision: 'APPROVE',
    });
    expect(decideRejectedAgain.status).toBe(409);
    expect(decideRejectedAgain.body.error.code).toBe('HANDOVER_STATE_CONFLICT');

    const pho2 = await createEvent(pm.cookie, contractId, {
      kind: 'PHO',
      eventDate: '2026-12-05',
    });
    expect(pho2.status).toBe(201);
    const pendingPhoAgain = await createEvent(pm.cookie, contractId, {
      kind: 'PHO',
      eventDate: '2026-12-06',
    });
    expect(pendingPhoAgain.status).toBe(409);
    expect(pendingPhoAgain.body.error.code).toBe('HANDOVER_PENDING_EXISTS');

    const confirmKey = `idem-hod-${randomUUID()}`;
    const confirmPho = await decide(
      ownerReviewer.cookie,
      pho2.body.id as string,
      { decision: 'APPROVE', comment: 'Sesuai BA serah terima' },
      confirmKey,
    );
    expect(confirmPho.status).toBe(200);
    expect(confirmPho.body).toMatchObject({
      status: 'CONFIRMED',
      confirmedByUserId: ownerReviewer.userId,
    });
    expect(confirmPho.body.confirmedAt).not.toBeNull();
    const confirmReplay = await decide(
      ownerReviewer.cookie,
      pho2.body.id as string,
      { decision: 'APPROVE', comment: 'Sesuai BA serah terima' },
      confirmKey,
    );
    expect(confirmReplay.status).toBe(200);
    expect(confirmReplay.body.status).toBe('CONFIRMED');
    const decideConfirmedAgain = await decide(ownerReviewer.cookie, pho2.body.id as string, {
      decision: 'APPROVE',
    });
    expect(decideConfirmedAgain.status).toBe(409);
    expect(decideConfirmedAgain.body.error.code).toBe('HANDOVER_ALREADY_CONFIRMED');
    const newPhoAfterConfirmed = await createEvent(pm.cookie, contractId, {
      kind: 'PHO',
      eventDate: '2026-12-07',
    });
    expect(newPhoAfterConfirmed.status).toBe(409);
    expect(newPhoAfterConfirmed.body.error.code).toBe('HANDOVER_ALREADY_CONFIRMED');
    const confirmAudit = await prisma.auditEvent.findFirstOrThrow({
      where: {
        entityType: 'HandoverEvent',
        entityId: pho2.body.id as string,
        action: 'handover_event.owner_confirmed',
      },
    });
    expect(confirmAudit.actorUserId).toBe(ownerReviewer.userId);
    expect(confirmAudit.metadata).toMatchObject({
      kind: 'PHO',
      eventDate: '2026-12-05',
      comment: 'Sesuai BA serah terima',
    });

    const confirmFho = await decide(ownerReviewer.cookie, fho1.body.id as string, {
      decision: 'APPROVE',
    });
    expect(confirmFho.status).toBe(200);
    expect(confirmFho.body).toMatchObject({
      kind: 'FHO',
      status: 'CONFIRMED',
      confirmedByUserId: ownerReviewer.userId,
    });
    const decideFhoAgain = await decide(ownerReviewer.cookie, fho1.body.id as string, {
      decision: 'APPROVE',
    });
    expect(decideFhoAgain.status).toBe(409);
    expect(decideFhoAgain.body.error.code).toBe('HANDOVER_ALREADY_CONFIRMED');

    const finalList = await request(app.getHttpServer())
      .get(`/api/v1/contracts/${contractId}/handover-events`)
      .set('Cookie', ownerViewer.cookie);
    expect(finalList.status).toBe(200);
    expect(
      finalList.body.map((event: { kind: string; status: string; eventDate: string }) => [
        event.kind,
        event.status,
        event.eventDate,
      ]),
    ).toEqual([
      ['PHO', 'REJECTED', '2026-12-01'],
      ['PHO', 'CONFIRMED', '2026-12-05'],
      ['FHO', 'CONFIRMED', '2026-12-10'],
    ]);

    await expect(
      prisma.handoverEvent.create({
        data: {
          contractId,
          kind: 'PHO',
          eventDate: new Date('2026-12-11T00:00:00.000Z'),
          status: 'PENDING_OWNER',
        },
      }),
    ).rejects.toMatchObject({ code: 'P2002' });
    await expect(
      prisma.handoverEvent.update({
        where: { id: pho2.body.id as string },
        data: { note: 'diubah' },
      }),
    ).rejects.toThrow(/immutable/);
    await expect(
      prisma.handoverEvent.delete({ where: { id: pho2.body.id as string } }),
    ).rejects.toThrow(/immutable/);
  });

  it('rejects PHO/FHO on a DRAFT contract', async () => {
    const admin = await registerAdmin('HandoverDraft');
    const pm = await loginAs(admin.orgId, ['PROJECT_MANAGER']);
    const ownerOrg = await prisma.organization.create({
      data: { type: 'OWNER', name: `PT Owner Draft ${suffix().slice(-4)}` },
    });
    const { contractId } = await createProjectContract(admin, ownerOrg.id, { activate: false });
    const response = await createEvent(pm.cookie, contractId, {
      kind: 'PHO',
      eventDate: '2026-12-01',
    });
    expect(response.status).toBe(409);
    expect(response.body.error.code).toBe('CONTRACT_STATE_CONFLICT');
    expect(await prisma.handoverEvent.count({ where: { contractId } })).toBe(0);
  });
});
