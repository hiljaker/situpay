import { type CanActivate, type ExecutionContext, Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { Request } from 'express';
import { ApiError } from './api-error';

const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);

@Injectable()
export class CsrfGuard implements CanActivate {
  constructor(private readonly config: ConfigService) {}

  canActivate(context: ExecutionContext): boolean {
    const request = context.switchToHttp().getRequest<Request>();
    if (SAFE_METHODS.has(request.method.toUpperCase())) {
      return true;
    }

    const allowedOrigins = this.config.get<string[]>('WEB_ORIGINS') ?? [];
    const origin = request.header('origin');
    const referer = request.header('referer');
    const originAllowed = origin
      ? allowedOrigins.includes(origin)
      : Boolean(referer && allowedOrigins.some((allowed) => referer.startsWith(allowed)));
    const requestedWith = request.header('x-requested-with');

    if (!originAllowed || requestedWith !== 'situpay-web') {
      throw new ApiError(
        403,
        'CSRF_FAILED',
        'Permintaan ditolak: origin atau header X-Requested-With tidak valid',
      );
    }
    return true;
  }
}
