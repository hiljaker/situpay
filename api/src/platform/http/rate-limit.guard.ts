import { type CanActivate, type ExecutionContext, Injectable, SetMetadata } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import type { Request, Response } from 'express';
import { ApiError } from './api-error';
import { RateLimitService } from './rate-limit.service';

export const RATE_LIMIT_METADATA = 'situpay:rate-limit';

export interface RateLimitOptions {
  bucket: string;
  limit: number;
  windowMs: number;
}

export const RateLimit = (options: RateLimitOptions) => SetMetadata(RATE_LIMIT_METADATA, options);

@Injectable()
export class RateLimitGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    private readonly rateLimit: RateLimitService,
  ) {}

  canActivate(context: ExecutionContext): boolean {
    const options = this.reflector.getAllAndOverride<RateLimitOptions | undefined>(
      RATE_LIMIT_METADATA,
      [context.getHandler(), context.getClass()],
    );
    if (!options) {
      return true;
    }

    const request = context.switchToHttp().getRequest<Request & { body?: { email?: unknown } }>();
    const email = typeof request.body?.email === 'string' ? request.body.email.toLowerCase() : '';
    const key = `${options.bucket}:${request.ip ?? 'unknown'}:${email}`;

    if (!this.rateLimit.consume(key, options.limit, options.windowMs)) {
      const response = context.switchToHttp().getResponse<Response>();
      response.setHeader('Retry-After', String(Math.ceil(options.windowMs / 1000)));
      throw new ApiError(
        429,
        'RATE_LIMITED',
        'Terlalu banyak percobaan. Coba lagi beberapa saat lagi.',
      );
    }
    return true;
  }
}
