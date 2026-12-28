import { randomUUID } from 'node:crypto';
import type { NestExpressApplication } from '@nestjs/platform-express';
import request from 'supertest';
import { RateLimitService } from '../../src/platform/http/rate-limit.service';
import { PrismaService } from '../../src/platform/prisma/prisma.service';
import { PasswordService } from '../../src/platform/security/password.service';
import { createTestApp, extractSessionCookie, resetDatabase, WEB_HEADERS } from '../test-app';

describe('Owner invitations (e2e)', () => {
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
    const cookie = extractSessionCookie(response.headers['set-cookie']);
    const me = await request(app.getHttpServer()).get('/api/v1/auth/me').set('Cookie', cookie);
    return {
      email,
      cookie,
      orgId: me.body.activeOrganization.id as string,
      orgName: me.body.activeOrganization.name as string,
    };
  }

  async function createProject(orgId: string, name = 'Proyek Tol Cisumdawu') {
    return prisma.project.create({
      data: { contractorOrgId: orgId, code: `P-${suffix().slice(-8)}`, name },
    });
  }

  async function invite(
    cookie: string,
    body: Record<string, unknown>,
  ): Promise<{ status: number; body: Record<string, unknown> }> {
    const response = await request(app.getHttpServer())
      .post('/api/v1/invitations')
      .set(WEB_HEADERS)
      .set('Cookie', cookie)
      .set('Idempotency-Key', randomUUID())
      .send(body);
    return { status: response.status, body: response.body as Record<string, unknown> };
  }

  it('creates an invitation for a new owner org, exposes preview, and accepts into the portal', async () => {
    const admin = await registerAdmin('Undang');
    const project = await createProject(admin.orgId);

    const missingOwner = await invite(admin.cookie, {
      email: `owner-${suffix()}@klien.test`,
      projectId: project.id,
      role: 'OWNER_REVIEWER',
    });
    expect(missingOwner.status).toBe(409);
    expect((missingOwner.body.error as { code: string }).code).toBe('PROJECT_OWNER_ORG_REQUIRED');

    const ownerEmail = `owner-${suffix()}@klien.test`;
    const created = await invite(admin.cookie, {
      email: ownerEmail,
      projectId: project.id,
      role: 'OWNER_REVIEWER',
      newOwnerOrgName: 'PT Pemilik Jalan',
    });
    expect(created.status).toBe(201);
    const inviteUrl = created.body.inviteUrl as string;
    const token = inviteUrl.split('/invite/')[1] ?? '';
    expect(token.length).toBeGreaterThan(20);

    const projectAfter = await prisma.project.findUniqueOrThrow({ where: { id: project.id } });
    expect(projectAfter.ownerOrgId).toBeTruthy();

    const preview = await request(app.getHttpServer()).get(`/api/v1/invitations/${token}/preview`);
    expect(preview.status).toBe(200);
    expect(preview.body.project.name).toBe(project.name);
    expect(preview.body.contractorOrg.name).toBe(admin.orgName);
    expect(preview.body.ownerOrg.name).toBe('PT Pemilik Jalan');
    expect(preview.body.role).toBe('OWNER_REVIEWER');
    expect(preview.body.emailMasked).not.toBe(ownerEmail);
    expect(preview.body.emailMasked).toContain('@klien.test');

    const accepted = await request(app.getHttpServer())
      .post('/api/v1/invitations/accept')
      .set(WEB_HEADERS)
      .send({ token, name: 'Owner Reviewer', password: 'OwnerDemo123!' });
    expect(accepted.status).toBe(200);
    expect(accepted.body.activeOrganization.name).toBe('PT Pemilik Jalan');
    expect(accepted.body.activeOrganization.type).toBe('OWNER');
    expect(accepted.body.activeOrganization.roles).toEqual(['OWNER_REVIEWER']);
    const ownerCookie = extractSessionCookie(accepted.headers['set-cookie']);

    const me = await request(app.getHttpServer()).get('/api/v1/auth/me').set('Cookie', ownerCookie);
    expect(me.body.user.email).toBe(ownerEmail.toLowerCase());

    const invitationRow = await prisma.invitation.findFirstOrThrow({
      where: { projectId: project.id },
    });
    expect(invitationRow.status).toBe('ACCEPTED');
    expect(await prisma.projectOwnerAccess.count({ where: { projectId: project.id } })).toBe(1);

    const reuse = await request(app.getHttpServer())
      .post('/api/v1/invitations/accept')
      .set(WEB_HEADERS)
      .send({ token, name: 'Orang Lain', password: 'OwnerDemo123!' });
    expect(reuse.status).toBe(409);
    expect(reuse.body.error.code).toBe('INVITATION_USED');

    const previewAfter = await request(app.getHttpServer()).get(
      `/api/v1/invitations/${token}/preview`,
    );
    expect(previewAfter.status).toBe(409);
  });

  it('requires an existing user to sign in before accepting and then switches active org', async () => {
    const admin = await registerAdmin('Lama');
    const project = await createProject(admin.orgId);
    const created = await invite(admin.cookie, {
      email: admin.email,
      projectId: project.id,
      role: 'OWNER_VIEWER',
      newOwnerOrgName: 'PT Owner Lama',
    });
    expect(created.status).toBe(201);
    const token = (created.body.inviteUrl as string).split('/invite/')[1] ?? '';

    const withoutSession = await request(app.getHttpServer())
      .post('/api/v1/invitations/accept')
      .set(WEB_HEADERS)
      .send({ token });
    expect(withoutSession.status).toBe(409);
    expect(withoutSession.body.error.code).toBe('ACCOUNT_EXISTS_SIGN_IN');

    const accepted = await request(app.getHttpServer())
      .post('/api/v1/invitations/accept')
      .set(WEB_HEADERS)
      .set('Cookie', admin.cookie)
      .send({ token });
    expect(accepted.status).toBe(200);
    expect(accepted.body.activeOrganization.type).toBe('OWNER');
    expect(accepted.body.activeOrganization.roles).toEqual(['OWNER_VIEWER']);
    expect(accepted.body.organizations).toHaveLength(2);
  });

  it('rejects revoked/expired invitations and enforces tenant scope and role permissions', async () => {
    const admin = await registerAdmin('Cabut');
    const otherAdmin = await registerAdmin('Lain');
    const project = await createProject(admin.orgId);

    const created = await invite(admin.cookie, {
      email: `revoke-${suffix()}@klien.test`,
      projectId: project.id,
      role: 'OWNER_REVIEWER',
      newOwnerOrgName: 'PT Owner Cabut',
    });
    expect(created.status).toBe(201);
    const invitation = created.body.invitation as { id: string };
    const token = (created.body.inviteUrl as string).split('/invite/')[1] ?? '';

    const list = await request(app.getHttpServer())
      .get('/api/v1/invitations')
      .set('Cookie', admin.cookie);
    expect(list.status).toBe(200);
    expect(list.body).toHaveLength(1);
    expect(JSON.stringify(list.body)).not.toContain(token);

    const crossTenantRevoke = await request(app.getHttpServer())
      .delete(`/api/v1/invitations/${invitation.id}`)
      .set(WEB_HEADERS)
      .set('Cookie', otherAdmin.cookie);
    expect(crossTenantRevoke.status).toBe(404);

    const revoked = await request(app.getHttpServer())
      .delete(`/api/v1/invitations/${invitation.id}`)
      .set(WEB_HEADERS)
      .set('Cookie', admin.cookie);
    expect(revoked.status).toBe(204);

    const previewRevoked = await request(app.getHttpServer()).get(
      `/api/v1/invitations/${token}/preview`,
    );
    expect(previewRevoked.status).toBe(409);
    expect(previewRevoked.body.error.code).toBe('INVITATION_REVOKED');

    const second = await invite(admin.cookie, {
      email: `expired-${suffix()}@klien.test`,
      projectId: project.id,
      role: 'OWNER_REVIEWER',
    });
    expect(second.status).toBe(201);
    const secondToken = (second.body.inviteUrl as string).split('/invite/')[1] ?? '';
    await prisma.invitation.updateMany({
      where: { projectId: project.id, status: 'PENDING' },
      data: { expiresAt: new Date(Date.now() - 60_000) },
    });
    const previewExpired = await request(app.getHttpServer()).get(
      `/api/v1/invitations/${secondToken}/preview`,
    );
    expect(previewExpired.status).toBe(409);
    expect(previewExpired.body.error.code).toBe('INVITATION_EXPIRED');

    const qsEmail = `qs-${suffix()}@situpay.test`;
    const qsUser = await prisma.user.create({
      data: {
        email: qsEmail,
        name: 'QS',
        passwordHash: await passwords.hash('QsDemo12345!'),
      },
    });
    await prisma.membership.create({
      data: {
        userId: qsUser.id,
        organizationId: admin.orgId,
        roles: { create: [{ role: 'QS_ENGINEER' }] },
      },
    });
    const qsLogin = await request(app.getHttpServer())
      .post('/api/v1/auth/login')
      .set(WEB_HEADERS)
      .send({ email: qsEmail, password: 'QsDemo12345!' });
    const qsCookie = extractSessionCookie(qsLogin.headers['set-cookie']);
    const forbidden = await invite(qsCookie, {
      email: `nope-${suffix()}@klien.test`,
      projectId: project.id,
      role: 'OWNER_VIEWER',
    });
    expect(forbidden.status).toBe(403);
    expect((forbidden.body.error as { code: string }).code).toBe('FORBIDDEN_ROLE');
  });
});
