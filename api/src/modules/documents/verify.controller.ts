import { Controller, Get, Param, Req, Res } from '@nestjs/common';
import type { Request, Response } from 'express';
import { ApiError } from '../../platform/http/api-error';
import { RateLimitService } from '../../platform/http/rate-limit.service';
import { VerifyService } from './verify.service';
import type { PublicVerificationView } from './verify.service';

const VERIFY_RATE_LIMIT = 30;
const VERIFY_RATE_WINDOW_MS = 60_000;

@Controller('verify')
export class VerifyController {
  constructor(
    private readonly verify: VerifyService,
    private readonly rateLimit: RateLimitService,
  ) {}

  @Get(':code')
  async verifyByCode(
    @Param('code') code: string,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
  ): Promise<PublicVerificationView> {
    const allowed = this.rateLimit.consume(
      `verify:${request.ip ?? 'unknown'}`,
      VERIFY_RATE_LIMIT,
      VERIFY_RATE_WINDOW_MS,
    );
    if (!allowed) {
      response.setHeader('Retry-After', String(Math.ceil(VERIFY_RATE_WINDOW_MS / 1000)));
      throw new ApiError(
        429,
        'RATE_LIMITED',
        'Terlalu banyak permintaan verifikasi. Coba lagi beberapa saat lagi.',
      );
    }
    return this.verify.verifyByCode(code);
  }
}
