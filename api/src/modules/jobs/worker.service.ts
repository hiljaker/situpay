import { randomUUID } from 'node:crypto';
import { Injectable, type OnModuleDestroy } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { PrismaService } from '../../platform/prisma/prisma.service';
import { MailService } from '../../platform/mail/mail.service';
import { JobHandlersRegistry } from './job-handlers.registry';
import { pinoLogger } from '../../platform/observability/logger';

interface ClaimedJobRow {
  id: bigint;
  type: string;
  payload: unknown;
  attempts: number;
  max_attempts: number;
}

const LOCK_TIMEOUT_MINUTES = 5;
const MAX_BACKOFF_MS = 300_000;
const BASE_BACKOFF_MS = 1_000;

@Injectable()
export class WorkerService implements OnModuleDestroy {
  private readonly workerId = `worker-${process.pid}-${randomUUID().slice(0, 8)}`;
  private timer: NodeJS.Timeout | null = null;
  private currentTick: Promise<void> | null = null;

  constructor(
    private readonly prisma: PrismaService,
    private readonly mail: MailService,
    private readonly config: ConfigService,
    private readonly registry: JobHandlersRegistry,
  ) {}

  async onModuleDestroy(): Promise<void> {
    await this.stop();
  }

  start(): void {
    if (this.timer) {
      return;
    }
    const pollMs = Math.max(100, this.config.get<number>('WORKER_POLL_MS', 1_000));
    this.timer = setInterval(() => {
      void this.tick();
    }, pollMs);
    void this.tick();
  }

  async stop(): Promise<void> {
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
    if (this.currentTick) {
      await this.currentTick;
    }
  }

  async tick(): Promise<void> {
    if (this.currentTick) {
      return this.currentTick;
    }
    this.currentTick = (async () => {
      try {
        for (let processed = 0; processed < 10; processed += 1) {
          const hasMore = await this.processNext();
          if (!hasMore) {
            break;
          }
        }
      } finally {
        this.currentTick = null;
      }
    })();
    return this.currentTick;
  }

  async runOnce(): Promise<number> {
    return (await this.processNext()) ? 1 : 0;
  }

  private async processNext(): Promise<boolean> {
    const rows = await this.prisma.$queryRaw<ClaimedJobRow[]>`
      UPDATE jobs
      SET status = 'RUNNING', locked_at = now(), locked_by = ${this.workerId}, attempts = attempts + 1
      WHERE id = (
        SELECT id FROM jobs
        WHERE (status = 'PENDING' AND run_at <= now() + interval '1 second')
           OR (status = 'RUNNING' AND locked_at < now() - interval '${LOCK_TIMEOUT_MINUTES} minutes')
        ORDER BY id
        FOR UPDATE SKIP LOCKED
        LIMIT 1
      )
      RETURNING id, type, payload, attempts, max_attempts
    `;
    const job = rows[0];
    if (!job) {
      return false;
    }

    try {
      await this.handle(job);
      await this.prisma.job.update({
        where: { id: job.id },
        data: {
          status: 'SUCCEEDED',
          finishedAt: new Date(),
          lockedAt: null,
          lockedBy: null,
          lastError: null,
        },
      });
    } catch (error) {
      const message = (error instanceof Error ? error.message : String(error)).slice(0, 1_000);
      if (job.attempts >= job.max_attempts) {
        await this.prisma.job.update({
          where: { id: job.id },
          data: {
            status: 'FAILED',
            finishedAt: new Date(),
            lockedAt: null,
            lockedBy: null,
            lastError: message,
          },
        });
        pinoLogger.error(
          {
            event: 'job_failed',
            jobId: job.id.toString(),
            type: job.type,
            attempts: job.attempts,
            error: message,
          },
          'job failed permanently',
        );
      } else {
        const delayMs = Math.min(MAX_BACKOFF_MS, BASE_BACKOFF_MS * 2 ** (job.attempts - 1));
        await this.prisma.job.update({
          where: { id: job.id },
          data: {
            status: 'PENDING',
            runAt: new Date(Date.now() + delayMs),
            lockedAt: null,
            lockedBy: null,
            lastError: message,
          },
        });
        pinoLogger.warn(
          {
            event: 'job_retry',
            jobId: job.id.toString(),
            type: job.type,
            attempts: job.attempts,
            delayMs,
            error: message,
          },
          'job scheduled for retry',
        );
      }
    }
    return true;
  }

  private async handle(job: ClaimedJobRow): Promise<void> {
    if (job.type === 'EMAIL_SEND') {
      const payload = job.payload as Record<string, unknown> | null;
      if (payload && payload.kind === 'notification') {
        const required = ['to', 'subject', 'title', 'body'];
        if (required.some((field) => typeof payload[field] !== 'string')) {
          throw new Error('Invalid EMAIL_SEND payload');
        }
        const result = await this.mail.sendNotification({
          to: payload.to as string,
          recipientName: typeof payload.recipientName === 'string' ? payload.recipientName : null,
          subject: payload.subject as string,
          title: payload.title as string,
          body: payload.body as string,
        });
        if (result === 'failed') {
          throw new Error('Email adapter failed');
        }
        return;
      }
      const required = ['to', 'inviteUrl', 'projectName', 'contractorName', 'ownerOrgName', 'role'];
      if (!payload || required.some((field) => typeof payload[field] !== 'string')) {
        throw new Error('Invalid EMAIL_SEND payload');
      }
      const result = await this.mail.sendInvitation({
        to: payload.to as string,
        inviteUrl: payload.inviteUrl as string,
        projectName: payload.projectName as string,
        contractorName: payload.contractorName as string,
        ownerOrgName: payload.ownerOrgName as string,
        role: payload.role as string,
      });
      if (result === 'failed') {
        throw new Error('Email adapter failed');
      }
      return;
    }
    const handler = this.registry.get(job.type);
    if (handler) {
      const payload = job.payload;
      if (payload === null || typeof payload !== 'object' || Array.isArray(payload)) {
        throw new Error(`Invalid ${job.type} payload`);
      }
      await handler.handle(payload as Record<string, unknown>);
      return;
    }
    throw new Error(`Unsupported job type: ${job.type}`);
  }
}
