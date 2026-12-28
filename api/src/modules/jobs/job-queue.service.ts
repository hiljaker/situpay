import { Injectable } from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import { PrismaService } from '../../platform/prisma/prisma.service';

export type JobType = 'EMAIL_SEND' | 'DOCUMENT_RENDER';

export interface EnqueueJobOptions {
  maxAttempts?: number;
  runAt?: Date;
}

@Injectable()
export class JobQueueService {
  constructor(private readonly prisma: PrismaService) {}

  async enqueue(
    type: JobType,
    payload: Record<string, unknown>,
    options: EnqueueJobOptions = {},
  ): Promise<string> {
    const job = await this.prisma.job.create({
      data: {
        type,
        payload: payload as Prisma.InputJsonObject,
        maxAttempts: options.maxAttempts ?? 5,
        runAt: options.runAt ?? new Date(),
      },
    });
    return job.id.toString();
  }
}
