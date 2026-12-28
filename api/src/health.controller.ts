import { Controller, Get, Res } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { Response } from 'express';
import { PrismaService } from './platform/prisma/prisma.service';

@Controller()
export class HealthController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly config: ConfigService,
  ) {}

  @Get('healthz')
  health(): { status: 'ok' } {
    return { status: 'ok' };
  }

  @Get('readyz')
  async readyz(
    @Res({ passthrough: true }) response: Response,
  ): Promise<{ status: 'ok' | 'error'; checks: Record<string, string> }> {
    const checks: Record<string, string> = { database: 'down', storage: 'not_configured' };
    let ready = true;

    try {
      await this.prisma.$queryRaw`SELECT 1`;
      checks.database = 'up';
    } catch {
      ready = false;
    }

    const nodeEnv = this.config.get<string>('NODE_ENV', 'development');
    const storageEndpoint = nodeEnv === 'test' ? undefined : this.config.get<string>('S3_ENDPOINT');
    if (storageEndpoint) {
      try {
        const controller = new AbortController();
        const timeout = setTimeout(() => controller.abort(), 1_500);
        const storageResponse = await fetch(storageEndpoint, {
          method: 'HEAD',
          signal: controller.signal,
        });
        clearTimeout(timeout);
        checks.storage = storageResponse.status < 500 ? 'up' : 'down';
        if (checks.storage === 'down') {
          ready = false;
        }
      } catch {
        checks.storage = 'down';
        ready = false;
      }
    }

    if (!ready) {
      response.status(503);
    }
    return { status: ready ? 'ok' : 'error', checks };
  }
}
