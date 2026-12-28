import type { NestExpressApplication } from '@nestjs/platform-express';
import request from 'supertest';
import { JobQueueService } from '../../src/modules/jobs/job-queue.service';
import { WorkerService } from '../../src/modules/jobs/worker.service';
import { RateLimitService } from '../../src/platform/http/rate-limit.service';
import { PrismaService } from '../../src/platform/prisma/prisma.service';
import { createTestApp, extractSessionCookie, resetDatabase, WEB_HEADERS } from '../test-app';

describe('Jobs, worker & observability (e2e)', () => {
  let app: NestExpressApplication;
  let prisma: PrismaService;
  let rateLimit: RateLimitService;
  let queue: JobQueueService;
  let worker: WorkerService;

  beforeAll(async () => {
    const created = await createTestApp();
    app = created.app;
    prisma = created.prisma;
    rateLimit = app.get(RateLimitService);
    queue = app.get(JobQueueService);
    worker = app.get(WorkerService);
  });

  beforeEach(async () => {
    await resetDatabase(prisma);
    rateLimit.reset();
  });

  afterAll(async () => {
    await app.close();
  });

  const emailPayload = () => ({
    to: 'owner@klien.test',
    inviteUrl: 'http://localhost:3000/invite/abcdefghijklmnop',
    projectName: 'Proyek Uji',
    contractorName: 'PT Uji',
    ownerOrgName: 'PT Owner Uji',
    role: 'OWNER_REVIEWER',
  });

  it('exposes healthz, readyz with DB check, and Prometheus metrics', async () => {
    const health = await request(app.getHttpServer()).get('/healthz');
    expect(health.status).toBe(200);
    expect(health.body).toEqual({ status: 'ok' });
    expect(health.headers['x-request-id']).toBeTruthy();

    const ready = await request(app.getHttpServer()).get('/readyz');
    expect(ready.status).toBe(200);
    expect(ready.body.status).toBe('ok');
    expect(ready.body.checks.database).toBe('up');
    expect(['up', 'not_configured']).toContain(ready.body.checks.storage);

    const metrics = await request(app.getHttpServer()).get('/metrics');
    expect(metrics.status).toBe(200);
    expect(metrics.headers['content-type']).toContain('text/plain');
    expect(metrics.text).toContain('situpay_http_requests_total');
    expect(metrics.text).toContain('route="/healthz"');
    expect(metrics.text).toContain('situpay_jobs_count');
  });

  it('processes EMAIL_SEND jobs and marks them SUCCEEDED', async () => {
    const jobId = await queue.enqueue('EMAIL_SEND', emailPayload());
    expect(await worker.runOnce()).toBe(1);
    expect(await worker.runOnce()).toBe(0);

    const job = await prisma.job.findUniqueOrThrow({ where: { id: BigInt(jobId) } });
    expect(job.status).toBe('SUCCEEDED');
    expect(job.attempts).toBe(1);
    expect(job.lockedAt).toBeNull();
    expect(job.finishedAt).toBeTruthy();
    expect(job.lastError).toBeNull();
  });

  it('retries failed jobs with backoff and fails permanently after max attempts', async () => {
    const job = await prisma.job.create({
      data: { type: 'UNKNOWN_TYPE', payload: {}, maxAttempts: 2 },
    });

    expect(await worker.runOnce()).toBe(1);
    const afterFirst = await prisma.job.findUniqueOrThrow({ where: { id: job.id } });
    expect(afterFirst.status).toBe('PENDING');
    expect(afterFirst.attempts).toBe(1);
    expect(afterFirst.lastError).toContain('Unsupported job type');
    expect(afterFirst.runAt.getTime()).toBeGreaterThan(Date.now());

    await prisma.job.update({
      where: { id: job.id },
      data: { runAt: new Date(Date.now() - 1_000) },
    });
    expect(await worker.runOnce()).toBe(1);
    const afterSecond = await prisma.job.findUniqueOrThrow({ where: { id: job.id } });
    expect(afterSecond.status).toBe('FAILED');
    expect(afterSecond.attempts).toBe(2);
    expect(afterSecond.finishedAt).toBeTruthy();
  });

  it('claims jobs safely with SKIP LOCKED and recovers stale RUNNING locks', async () => {
    await queue.enqueue('EMAIL_SEND', emailPayload());
    await queue.enqueue('EMAIL_SEND', emailPayload());
    const processed = await Promise.all([worker.runOnce(), worker.runOnce()]);
    expect(processed.reduce((sum, value) => sum + value, 0)).toBe(2);
    expect(await prisma.job.count({ where: { status: 'SUCCEEDED' } })).toBe(2);

    const stale = await prisma.job.create({
      data: {
        type: 'EMAIL_SEND',
        payload: emailPayload(),
        status: 'RUNNING',
        attempts: 1,
        maxAttempts: 3,
        lockedAt: new Date(Date.now() - 10 * 60 * 1000),
        lockedBy: 'crashed-worker',
      },
    });
    expect(await worker.runOnce()).toBe(1);
    const recovered = await prisma.job.findUniqueOrThrow({ where: { id: stale.id } });
    expect(recovered.status).toBe('SUCCEEDED');
    expect(recovered.attempts).toBe(2);
  });

  it('enqueues an email job when an owner invitation is created', async () => {
    const email = `admin-${Date.now()}@situpay.test`;
    const register = await request(app.getHttpServer())
      .post('/api/v1/auth/register-contractor')
      .set(WEB_HEADERS)
      .send({ orgName: 'PT Job', name: 'Admin', email, password: 'SitupayDemo123!' });
    expect(register.status).toBe(201);
    const cookie = extractSessionCookie(register.headers['set-cookie']);
    const me = await request(app.getHttpServer()).get('/api/v1/auth/me').set('Cookie', cookie);
    const orgId = me.body.activeOrganization.id as string;
    const project = await prisma.project.create({
      data: { contractorOrgId: orgId, code: `PJ-${Date.now()}`, name: 'Proyek Job' },
    });

    const created = await request(app.getHttpServer())
      .post('/api/v1/invitations')
      .set(WEB_HEADERS)
      .set('Cookie', cookie)
      .set('Idempotency-Key', `idem-job-${Date.now()}-0001`)
      .send({
        email: 'calon.owner@klien.test',
        projectId: project.id,
        role: 'OWNER_REVIEWER',
        newOwnerOrgName: 'PT Owner Job',
      });
    expect(created.status).toBe(201);

    const jobs = await prisma.job.findMany({ where: { type: 'EMAIL_SEND' } });
    expect(jobs).toHaveLength(1);
    expect(jobs[0]?.status).toBe('PENDING');
    expect(jobs[0]?.payload).toMatchObject({
      to: 'calon.owner@klien.test',
      role: 'OWNER_REVIEWER',
    });
  });
});
