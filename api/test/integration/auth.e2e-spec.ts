import type { NestExpressApplication } from '@nestjs/platform-express';
import request from 'supertest';
import { RateLimitService } from '../../src/platform/http/rate-limit.service';
import { type PrismaService } from '../../src/platform/prisma/prisma.service';
import { createTestApp, extractSessionCookie, resetDatabase, WEB_HEADERS } from '../test-app';

describe('Auth & session (e2e)', () => {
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

  const uniqueEmail = (label: string) =>
    `${label}-${Date.now()}-${Math.random().toString(36).slice(2)}@situpay.test`;

  const registerPayload = (overrides: Record<string, string> = {}) => ({
    orgName: 'PT Bangun Terus',
    name: 'Admin Kontraktor',
    email: uniqueEmail('admin'),
    password: 'SitupayDemo123!',
    ...overrides,
  });

  async function register(overrides: Record<string, string> = {}) {
    const payload = registerPayload(overrides);
    const response = await request(app.getHttpServer())
      .post('/api/v1/auth/register-contractor')
      .set(WEB_HEADERS)
      .send(payload);
    return { payload, response };
  }

  it('registers a contractor organization with an admin membership and session cookie', async () => {
    const { payload, response } = await register();

    expect(response.status).toBe(201);
    expect(response.body.user.email).toBe(payload.email);
    expect(response.body.activeOrganization.name).toBe('PT Bangun Terus');
    expect(response.body.activeOrganization.roles).toEqual(['CONTRACTOR_ADMIN']);

    const setCookie = response.headers['set-cookie'] as unknown as string[];
    expect(setCookie?.[0]).toContain('situpay_session=');
    expect(setCookie?.[0]).toContain('HttpOnly');
    expect(setCookie?.[0]).toContain('SameSite=Lax');

    const user = await prisma.user.findUniqueOrThrow({
      where: { email: payload.email.trim().toLowerCase() },
    });
    expect(user.passwordHash.startsWith('$argon2id$')).toBe(true);
    expect(await prisma.organization.count({ where: { type: 'CONTRACTOR' } })).toBe(1);
    expect(await prisma.membershipRole.count({ where: { role: 'CONTRACTOR_ADMIN' } })).toBe(1);
    expect(await prisma.session.count()).toBe(1);
  });

  it('returns the current user, rejects duplicate email, and logs out by revoking the session', async () => {
    const { payload, response } = await register();
    const cookie = extractSessionCookie(response.headers['set-cookie']);

    const me = await request(app.getHttpServer()).get('/api/v1/auth/me').set('Cookie', cookie);
    expect(me.status).toBe(200);
    expect(me.body.user.email).toBe(payload.email);

    const duplicate = await request(app.getHttpServer())
      .post('/api/v1/auth/register-contractor')
      .set(WEB_HEADERS)
      .send(payload);
    expect(duplicate.status).toBe(409);
    expect(duplicate.body.error.code).toBe('EMAIL_ALREADY_REGISTERED');

    const logout = await request(app.getHttpServer())
      .post('/api/v1/auth/logout')
      .set(WEB_HEADERS)
      .set('Cookie', cookie);
    expect(logout.status).toBe(204);

    const meAfterLogout = await request(app.getHttpServer())
      .get('/api/v1/auth/me')
      .set('Cookie', cookie);
    expect(meAfterLogout.status).toBe(401);
    expect(meAfterLogout.body.error.code).toBe('UNAUTHENTICATED');
  });

  it('rotates the opaque session token on every login', async () => {
    const { payload } = await register();

    const loginOne = await request(app.getHttpServer())
      .post('/api/v1/auth/login')
      .set(WEB_HEADERS)
      .send({ email: payload.email, password: payload.password });
    const loginTwo = await request(app.getHttpServer())
      .post('/api/v1/auth/login')
      .set(WEB_HEADERS)
      .send({ email: payload.email, password: payload.password });

    expect(loginOne.status).toBe(200);
    expect(loginTwo.status).toBe(200);
    const cookieOne = extractSessionCookie(loginOne.headers['set-cookie']);
    const cookieTwo = extractSessionCookie(loginTwo.headers['set-cookie']);
    expect(cookieOne).not.toBe(cookieTwo);
  });

  it('switches active organization only for organizations the user belongs to', async () => {
    const { payload, response } = await register();
    const cookie = extractSessionCookie(response.headers['set-cookie']);

    const user = await prisma.user.findUniqueOrThrow({
      where: { email: payload.email.toLowerCase() },
    });
    const secondOrg = await prisma.organization.create({
      data: { type: 'CONTRACTOR', name: 'PT Kedua' },
    });
    await prisma.membership.create({
      data: {
        userId: user.id,
        organizationId: secondOrg.id,
        roles: { create: [{ role: 'QS_ENGINEER' }] },
      },
    });

    const switched = await request(app.getHttpServer())
      .post('/api/v1/auth/switch-org')
      .set(WEB_HEADERS)
      .set('Cookie', cookie)
      .send({ organizationId: secondOrg.id });
    expect(switched.status).toBe(200);
    expect(switched.body.activeOrganization.id).toBe(secondOrg.id);
    expect(switched.body.activeOrganization.roles).toEqual(['QS_ENGINEER']);

    const foreign = await request(app.getHttpServer())
      .post('/api/v1/auth/switch-org')
      .set(WEB_HEADERS)
      .set('Cookie', cookie)
      .send({ organizationId: '00000000-0000-4000-8000-000000000000' });
    expect(foreign.status).toBe(404);
    expect(foreign.body.error.code).toBe('NOT_FOUND');
  });

  it('rejects state-changing requests without trusted origin and custom header', async () => {
    const { payload } = await register();
    const noHeaders = await request(app.getHttpServer())
      .post('/api/v1/auth/login')
      .send({ email: payload.email, password: payload.password });
    expect(noHeaders.status).toBe(403);
    expect(noHeaders.body.error.code).toBe('CSRF_FAILED');

    const wrongOrigin = await request(app.getHttpServer())
      .post('/api/v1/auth/login')
      .set({ Origin: 'https://evil.example', 'X-Requested-With': 'situpay-web' })
      .send({ email: payload.email, password: payload.password });
    expect(wrongOrigin.status).toBe(403);
  });

  it('rate limits repeated login attempts', async () => {
    const { payload } = await register();
    for (let attempt = 0; attempt < 5; attempt += 1) {
      const response = await request(app.getHttpServer())
        .post('/api/v1/auth/login')
        .set(WEB_HEADERS)
        .send({ email: payload.email, password: 'wrong-password' });
      expect(response.status).toBe(401);
    }
    const blocked = await request(app.getHttpServer())
      .post('/api/v1/auth/login')
      .set(WEB_HEADERS)
      .send({ email: payload.email, password: 'wrong-password' });
    expect(blocked.status).toBe(429);
    expect(blocked.headers['retry-after']).toBe('60');
    expect(blocked.body.error.code).toBe('RATE_LIMITED');
  });

  it('updates profile and changes password while revoking other sessions', async () => {
    const { payload, response } = await register();
    const cookie = extractSessionCookie(response.headers['set-cookie']);

    const otherLogin = await request(app.getHttpServer())
      .post('/api/v1/auth/login')
      .set(WEB_HEADERS)
      .send({ email: payload.email, password: payload.password });
    const otherCookie = extractSessionCookie(otherLogin.headers['set-cookie']);

    const profile = await request(app.getHttpServer())
      .patch('/api/v1/auth/profile')
      .set(WEB_HEADERS)
      .set('Cookie', cookie)
      .send({ name: 'Nama Baru' });
    expect(profile.status).toBe(200);
    expect(profile.body.user.name).toBe('Nama Baru');

    const wrongCurrent = await request(app.getHttpServer())
      .post('/api/v1/auth/change-password')
      .set(WEB_HEADERS)
      .set('Cookie', cookie)
      .send({ currentPassword: 'salah-sekali', newPassword: 'PasswordBaru123!' });
    expect(wrongCurrent.status).toBe(401);

    const changed = await request(app.getHttpServer())
      .post('/api/v1/auth/change-password')
      .set(WEB_HEADERS)
      .set('Cookie', cookie)
      .send({ currentPassword: payload.password, newPassword: 'PasswordBaru123!' });
    expect(changed.status).toBe(204);

    const otherSession = await request(app.getHttpServer())
      .get('/api/v1/auth/me')
      .set('Cookie', otherCookie);
    expect(otherSession.status).toBe(401);

    const oldLogin = await request(app.getHttpServer())
      .post('/api/v1/auth/login')
      .set(WEB_HEADERS)
      .send({ email: payload.email, password: payload.password });
    expect(oldLogin.status).toBe(401);

    const newLogin = await request(app.getHttpServer())
      .post('/api/v1/auth/login')
      .set(WEB_HEADERS)
      .send({ email: payload.email, password: 'PasswordBaru123!' });
    expect(newLogin.status).toBe(200);
  });

  it('returns a consistent validation error envelope', async () => {
    const response = await request(app.getHttpServer())
      .post('/api/v1/auth/register-contractor')
      .set(WEB_HEADERS)
      .send({ orgName: 'A', name: 'B', email: 'bukan-email', password: 'short' });

    expect(response.status).toBe(400);
    expect(response.body.error.code).toBe('VALIDATION_ERROR');
    expect(response.body.error.requestId).toBeTruthy();
    expect(Array.isArray(response.body.error.details)).toBe(true);
  });
});
