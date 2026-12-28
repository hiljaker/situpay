import type { NestExpressApplication } from '@nestjs/platform-express';
import request from 'supertest';
import { RateLimitService } from '../../src/platform/http/rate-limit.service';
import { PrismaService } from '../../src/platform/prisma/prisma.service';
import { PasswordService } from '../../src/platform/security/password.service';
import { createTestApp, extractSessionCookie, resetDatabase, WEB_HEADERS } from '../test-app';

describe('Organizations, memberships & RBAC (e2e)', () => {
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
    const email = `${label}-${suffix()}@situpay.test`;
    const payload = {
      orgName: `PT ${label}`,
      name: `Admin ${label}`,
      email,
      password: 'SitupayDemo123!',
    };
    const response = await request(app.getHttpServer())
      .post('/api/v1/auth/register-contractor')
      .set(WEB_HEADERS)
      .send(payload);
    expect(response.status).toBe(201);
    return {
      email: email.toLowerCase(),
      payload,
      cookie: extractSessionCookie(response.headers['set-cookie']),
    };
  }

  async function addMember(
    organizationId: string,
    role: 'QS_ENGINEER' | 'PROJECT_MANAGER' | 'CONTRACTOR_ADMIN',
  ) {
    const email = `member-${suffix()}@situpay.test`;
    const password = 'MemberDemo123!';
    const user = await prisma.user.create({
      data: { email, name: 'Anggota', passwordHash: await passwords.hash(password) },
    });
    const membership = await prisma.membership.create({
      data: {
        userId: user.id,
        organizationId,
        roles: { create: [{ role }] },
      },
    });
    return { email, password, membershipId: membership.id, userId: user.id };
  }

  async function login(email: string, password: string) {
    const response = await request(app.getHttpServer())
      .post('/api/v1/auth/login')
      .set(WEB_HEADERS)
      .send({ email, password });
    expect(response.status).toBe(200);
    return extractSessionCookie(response.headers['set-cookie']);
  }

  it('lets an admin read and update the current organization profile', async () => {
    const admin = await registerAdmin('Profil');
    const me = await request(app.getHttpServer())
      .get('/api/v1/auth/me')
      .set('Cookie', admin.cookie);
    const orgId = me.body.activeOrganization.id as string;

    const current = await request(app.getHttpServer())
      .get('/api/v1/organizations/current')
      .set('Cookie', admin.cookie);
    expect(current.status).toBe(200);
    expect(current.body).toMatchObject({ id: orgId, name: 'PT Profil', type: 'CONTRACTOR' });

    const updated = await request(app.getHttpServer())
      .patch('/api/v1/organizations/current')
      .set(WEB_HEADERS)
      .set('Cookie', admin.cookie)
      .send({ name: 'PT Profil Baru', address: 'Bekasi', taxId: '01.234.567.8-901.000' });
    expect(updated.status).toBe(200);
    expect(updated.body.name).toBe('PT Profil Baru');
    expect(updated.body.address).toBe('Bekasi');
  });

  it('restricts member management to Contractor Admin and isolates tenants', async () => {
    const adminA = await registerAdmin('Alpha');
    const adminB = await registerAdmin('Beta');
    const member = await addMember(
      (await request(app.getHttpServer()).get('/api/v1/auth/me').set('Cookie', adminA.cookie)).body
        .activeOrganization.id,
      'QS_ENGINEER',
    );
    const qsCookie = await login(member.email, member.password);

    const list = await request(app.getHttpServer())
      .get('/api/v1/organizations/current/members')
      .set('Cookie', adminA.cookie);
    expect(list.status).toBe(200);
    expect(list.body).toHaveLength(2);

    const forbidden = await request(app.getHttpServer())
      .get('/api/v1/organizations/current/members')
      .set('Cookie', qsCookie);
    expect(forbidden.status).toBe(403);
    expect(forbidden.body.error.code).toBe('FORBIDDEN_ROLE');

    const crossTenant = await request(app.getHttpServer())
      .patch(`/api/v1/members/${member.membershipId}/roles`)
      .set(WEB_HEADERS)
      .set('Cookie', adminB.cookie)
      .send({ roles: ['PROJECT_MANAGER'] });
    expect(crossTenant.status).toBe(404);
    expect(crossTenant.body.error.code).toBe('NOT_FOUND');
  });

  it('updates multi-role membership, rejects org-mismatched roles, and protects the last admin', async () => {
    const admin = await registerAdmin('Role');
    const meResponse = await request(app.getHttpServer())
      .get('/api/v1/auth/me')
      .set('Cookie', admin.cookie);
    expect(meResponse.status).toBe(200);
    expect(meResponse.body.activeOrganization).toBeTruthy();
    const orgId = meResponse.body.activeOrganization.id as string;
    const member = await addMember(orgId, 'QS_ENGINEER');
    expect(member.membershipId).toBeTruthy();

    const updated = await request(app.getHttpServer())
      .patch(`/api/v1/members/${member.membershipId}/roles`)
      .set(WEB_HEADERS)
      .set('Cookie', admin.cookie)
      .send({ roles: ['QS_ENGINEER', 'PROJECT_MANAGER'] });
    expect(updated.status).toBe(200);
    expect(updated.body.roles.sort()).toEqual(['PROJECT_MANAGER', 'QS_ENGINEER']);

    const memberCookie = await login(member.email, member.password);
    const memberMe = await request(app.getHttpServer())
      .get('/api/v1/auth/me')
      .set('Cookie', memberCookie);
    expect(memberMe.body.activeOrganization.roles.sort()).toEqual([
      'PROJECT_MANAGER',
      'QS_ENGINEER',
    ]);

    const mismatch = await request(app.getHttpServer())
      .patch(`/api/v1/members/${member.membershipId}/roles`)
      .set(WEB_HEADERS)
      .set('Cookie', admin.cookie)
      .send({ roles: ['OWNER_REVIEWER'] });
    expect(mismatch.status).toBe(409);
    expect(mismatch.body.error.code).toBe('ROLE_ORG_MISMATCH');

    const adminMembershipId = (
      await request(app.getHttpServer())
        .get('/api/v1/organizations/current/members')
        .set('Cookie', admin.cookie)
    ).body.find((entry: { user: { email: string } }) => entry.user.email === admin.email)
      .id as string;

    const demoteLastAdmin = await request(app.getHttpServer())
      .patch(`/api/v1/members/${adminMembershipId}/roles`)
      .set(WEB_HEADERS)
      .set('Cookie', admin.cookie)
      .send({ roles: ['QS_ENGINEER'] });
    expect(demoteLastAdmin.status).toBe(409);
    expect(demoteLastAdmin.body.error.code).toBe('LAST_ADMIN_REQUIRED');

    const deleteLastAdmin = await request(app.getHttpServer())
      .delete(`/api/v1/members/${adminMembershipId}`)
      .set(WEB_HEADERS)
      .set('Cookie', admin.cookie);
    expect(deleteLastAdmin.status).toBe(409);
    expect(deleteLastAdmin.body.error.code).toBe('LAST_ADMIN_REQUIRED');

    const secondAdmin = await addMember(orgId, 'CONTRACTOR_ADMIN');
    const promoteMember = await request(app.getHttpServer())
      .patch(`/api/v1/members/${member.membershipId}/roles`)
      .set(WEB_HEADERS)
      .set('Cookie', admin.cookie)
      .send({ roles: ['CONTRACTOR_ADMIN'] });
    expect(promoteMember.status).toBe(200);

    const removeSecondAdmin = await request(app.getHttpServer())
      .delete(`/api/v1/members/${secondAdmin.membershipId}`)
      .set(WEB_HEADERS)
      .set('Cookie', admin.cookie);
    expect(removeSecondAdmin.status).toBe(204);
    expect(await prisma.membership.count({ where: { id: secondAdmin.membershipId } })).toBe(0);

    const emptyRoles = await request(app.getHttpServer())
      .patch(`/api/v1/members/${member.membershipId}/roles`)
      .set(WEB_HEADERS)
      .set('Cookie', admin.cookie)
      .send({ roles: [] });
    expect(emptyRoles.status).toBe(400);
    expect(emptyRoles.body.error.code).toBe('VALIDATION_ERROR');
  });
});
