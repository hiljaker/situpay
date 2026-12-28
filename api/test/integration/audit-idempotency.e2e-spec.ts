import { randomUUID } from 'node:crypto';
import type { NestExpressApplication } from '@nestjs/platform-express';
import request from 'supertest';
import { RateLimitService } from '../../src/platform/http/rate-limit.service';
import { PrismaService } from '../../src/platform/prisma/prisma.service';
import { PasswordService } from '../../src/platform/security/password.service';
import { createTestApp, extractSessionCookie, resetDatabase, WEB_HEADERS } from '../test-app';

describe('Audit trail & idempotency (e2e)', () => {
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
      .send({
        orgName: `PT ${label}`,
        name: `Admin ${label}`,
        email,
        password: 'SitupayDemo123!',
      });
    expect(response.status).toBe(201);
    const cookie = extractSessionCookie(response.headers['set-cookie']);
    const me = await request(app.getHttpServer()).get('/api/v1/auth/me').set('Cookie', cookie);
    return { email, cookie, orgId: me.body.activeOrganization.id as string };
  }

  it('records security & configuration events and filters them per tenant', async () => {
    const admin = await registerAdmin('Audit');
    const adminOther = await registerAdmin('OtherTenant');

    const afterRegister = await request(app.getHttpServer())
      .get('/api/v1/audit-events?entityType=Organization&action=auth.contractor_registered')
      .set('Cookie', admin.cookie);
    expect(afterRegister.status).toBe(200);
    expect(afterRegister.body.items).toHaveLength(1);
    expect(afterRegister.body.items[0]).toMatchObject({
      entityId: admin.orgId,
      actorUserId: expect.any(String),
      organizationId: admin.orgId,
      metadata: { userId: expect.any(String) },
    });
    expect(afterRegister.body.items[0].requestId).toBeTruthy();

    const updatedOrg = await request(app.getHttpServer())
      .patch('/api/v1/organizations/current')
      .set(WEB_HEADERS)
      .set('Cookie', admin.cookie)
      .send({ name: 'PT Audit Baru' });
    expect(updatedOrg.status).toBe(200);

    const memberEmail = `qs-${suffix()}@situpay.test`;
    const user = await prisma.user.create({
      data: { email: memberEmail, name: 'QS', passwordHash: await passwords.hash('QsDemo12345!') },
    });
    const membership = await prisma.membership.create({
      data: {
        userId: user.id,
        organizationId: admin.orgId,
        roles: { create: [{ role: 'QS_ENGINEER' }] },
      },
    });
    const login = await request(app.getHttpServer())
      .post('/api/v1/auth/login')
      .set(WEB_HEADERS)
      .send({ email: memberEmail, password: 'QsDemo12345!' });
    const qsCookie = extractSessionCookie(login.headers['set-cookie']);
    expect(login.status).toBe(200);

    const forbidden = await request(app.getHttpServer())
      .get('/api/v1/audit-events')
      .set('Cookie', qsCookie);
    expect(forbidden.status).toBe(403);

    const rolesUpdated = await request(app.getHttpServer())
      .patch(`/api/v1/members/${membership.id}/roles`)
      .set(WEB_HEADERS)
      .set('Cookie', admin.cookie)
      .send({ roles: ['QS_ENGINEER', 'PROJECT_MANAGER'] });
    expect(rolesUpdated.status).toBe(200);

    const removed = await request(app.getHttpServer())
      .delete(`/api/v1/members/${membership.id}`)
      .set(WEB_HEADERS)
      .set('Cookie', admin.cookie);
    expect(removed.status).toBe(204);

    const filtered = await request(app.getHttpServer())
      .get('/api/v1/audit-events?action=member.roles_updated')
      .set('Cookie', admin.cookie);
    expect(filtered.status).toBe(200);
    expect(filtered.body.items).toHaveLength(1);
    expect(filtered.body.items[0].metadata.roles.sort()).toEqual([
      'PROJECT_MANAGER',
      'QS_ENGINEER',
    ]);

    const actions = await request(app.getHttpServer())
      .get('/api/v1/audit-events?limit=100')
      .set('Cookie', admin.cookie);
    expect(actions.body.items.map((item: { action: string }) => item.action)).toEqual(
      expect.arrayContaining([
        'auth.contractor_registered',
        'organization.updated',
        'member.roles_updated',
        'member.removed',
      ]),
    );

    const otherTenantEvents = await request(app.getHttpServer())
      .get('/api/v1/audit-events?limit=100')
      .set('Cookie', adminOther.cookie);
    expect(otherTenantEvents.status).toBe(200);
    expect(
      otherTenantEvents.body.items.every(
        (item: { organizationId: string }) =>
          item.organizationId === (otherTenantEvents.body.items[0]?.organizationId as string),
      ),
    ).toBe(true);
    expect(
      otherTenantEvents.body.items.some(
        (item: { entityId: string }) => item.entityId === admin.orgId,
      ),
    ).toBe(false);

    const pageOne = await request(app.getHttpServer())
      .get('/api/v1/audit-events?limit=2')
      .set('Cookie', admin.cookie);
    expect(pageOne.status).toBe(200);
    expect(pageOne.body.items).toHaveLength(2);
    expect(pageOne.body.nextCursor).toBeTruthy();
    const pageTwo = await request(app.getHttpServer())
      .get(`/api/v1/audit-events?limit=2&cursor=${pageOne.body.nextCursor as string}`)
      .set('Cookie', admin.cookie);
    expect(pageTwo.status).toBe(200);
    expect(pageTwo.body.items[0].id < pageOne.body.items[0].id).toBe(true);

    const badCursor = await request(app.getHttpServer())
      .get('/api/v1/audit-events?cursor=not-a-number')
      .set('Cookie', admin.cookie);
    expect(badCursor.status).toBe(400);
  });

  it('enforces idempotency for invitation creation: replay, payload mismatch, concurrency', async () => {
    const admin = await registerAdmin('Idem');
    const project = await prisma.project.create({
      data: { contractorOrgId: admin.orgId, code: `P-${suffix().slice(-8)}`, name: 'Proyek Idem' },
    });
    const body = {
      email: `owner-${suffix()}@klien.test`,
      projectId: project.id,
      role: 'OWNER_REVIEWER',
      newOwnerOrgName: 'PT Owner Idem',
    };

    const missingKey = await request(app.getHttpServer())
      .post('/api/v1/invitations')
      .set(WEB_HEADERS)
      .set('Cookie', admin.cookie)
      .send(body);
    expect(missingKey.status).toBe(400);
    expect(missingKey.body.error.code).toBe('IDEMPOTENCY_KEY_REQUIRED');

    const key = `idem-${randomUUID()}`;
    const first = await request(app.getHttpServer())
      .post('/api/v1/invitations')
      .set(WEB_HEADERS)
      .set('Cookie', admin.cookie)
      .set('Idempotency-Key', key)
      .send(body);
    expect(first.status).toBe(201);
    const replay = await request(app.getHttpServer())
      .post('/api/v1/invitations')
      .set(WEB_HEADERS)
      .set('Cookie', admin.cookie)
      .set('Idempotency-Key', key)
      .send(body);
    expect(replay.status).toBe(201);
    expect(replay.body).toEqual(first.body);
    expect(await prisma.invitation.count({ where: { projectId: project.id } })).toBe(1);
    expect(
      await prisma.auditEvent.count({
        where: { action: 'invitation.created', entityId: first.body.invitation.id as string },
      }),
    ).toBe(1);

    const mismatch = await request(app.getHttpServer())
      .post('/api/v1/invitations')
      .set(WEB_HEADERS)
      .set('Cookie', admin.cookie)
      .set('Idempotency-Key', key)
      .send({ ...body, role: 'OWNER_VIEWER' });
    expect(mismatch.status).toBe(409);
    expect(mismatch.body.error.code).toBe('IDEMPOTENCY_KEY_REUSED');

    const concurrentKey = `idem-${randomUUID()}`;
    const concurrentBody = {
      email: `concurrent-${suffix()}@klien.test`,
      projectId: project.id,
      role: 'OWNER_VIEWER',
    };
    const before = await prisma.invitation.count({ where: { projectId: project.id } });
    const results = await Promise.all([
      request(app.getHttpServer())
        .post('/api/v1/invitations')
        .set(WEB_HEADERS)
        .set('Cookie', admin.cookie)
        .set('Idempotency-Key', concurrentKey)
        .send(concurrentBody),
      request(app.getHttpServer())
        .post('/api/v1/invitations')
        .set(WEB_HEADERS)
        .set('Cookie', admin.cookie)
        .set('Idempotency-Key', concurrentKey)
        .send(concurrentBody),
    ]);
    const statuses = results.map((result) => result.status).sort();
    expect(statuses[0]).toBe(201);
    expect(statuses[1] === 201 || statuses[1] === 409).toBe(true);
    expect(await prisma.invitation.count({ where: { projectId: project.id } })).toBe(before + 1);
  });
});
