import {
  Injectable,
  UseInterceptors,
  applyDecorators,
  type CallHandler,
  type ExecutionContext,
  type NestInterceptor,
} from '@nestjs/common';
import { HTTP_CODE_METADATA } from '@nestjs/common/constants';
import { Reflector } from '@nestjs/core';
import type { Response } from 'express';
import { Observable, catchError, from, mergeMap, of, switchMap, throwError } from 'rxjs';
import { ApiError } from './api-error';
import { IdempotencyService } from './idempotency.service';
import type { AuthenticatedRequest } from '../../modules/identity/session-auth.guard';
import { sha256Hex } from '../security/token';

export function stableStringify(value: unknown): string {
  if (value === null || typeof value !== 'object') {
    return JSON.stringify(value ?? null);
  }
  if (Array.isArray(value)) {
    return `[${value.map((entry) => stableStringify(entry)).join(',')}]`;
  }
  const entries = Object.entries(value as Record<string, unknown>)
    .filter(([, entry]) => entry !== undefined)
    .sort(([a], [b]) => a.localeCompare(b));
  return `{${entries.map(([key, entry]) => `${JSON.stringify(key)}:${stableStringify(entry)}`).join(',')}}`;
}

@Injectable()
export class IdempotencyInterceptor implements NestInterceptor {
  constructor(
    private readonly idempotency: IdempotencyService,
    private readonly reflector: Reflector,
  ) {}

  async intercept(context: ExecutionContext, next: CallHandler): Promise<Observable<unknown>> {
    const request = context.switchToHttp().getRequest<AuthenticatedRequest>();
    const response = context.switchToHttp().getResponse<Response>();
    const auth = request.auth;
    if (!auth) {
      throw ApiError.unauthenticated();
    }

    const key = request.header('idempotency-key');
    if (!key || key.length < 16 || key.length > 128) {
      throw new ApiError(
        400,
        'IDEMPOTENCY_KEY_REQUIRED',
        'Header Idempotency-Key (16–128 karakter) wajib untuk aksi ini',
      );
    }

    const method = request.method.toUpperCase();
    const requestHash = sha256Hex(
      stableStringify({ body: request.body ?? null, query: request.query ?? {} }),
    );

    const reservation = await this.idempotency.begin(
      auth.userId,
      method,
      request.path,
      key,
      requestHash,
    );
    if (reservation.kind === 'reused') {
      throw ApiError.conflict(
        'IDEMPOTENCY_KEY_REUSED',
        'Idempotency-Key sudah dipakai dengan payload yang berbeda',
      );
    }
    if (reservation.kind === 'in_progress') {
      throw ApiError.conflict(
        'IDEMPOTENCY_IN_PROGRESS',
        'Permintaan dengan Idempotency-Key ini sedang diproses',
      );
    }
    if (reservation.kind === 'replay') {
      response.status(reservation.statusCode);
      return of(reservation.body);
    }

    const configured = this.reflector.get<number | undefined>(
      HTTP_CODE_METADATA,
      context.getHandler(),
    );
    const defaultStatus = configured ?? (method === 'POST' ? 201 : 200);

    return next.handle().pipe(
      switchMap((result) =>
        from(
          (async () => {
            const statusCode = response.statusCode >= 400 ? response.statusCode : defaultStatus;
            response.status(statusCode);
            await this.idempotency.complete(reservation.id, statusCode, result ?? null);
            return result;
          })(),
        ),
      ),
      catchError((error: unknown) =>
        from(this.idempotency.abort(reservation.id)).pipe(mergeMap(() => throwError(() => error))),
      ),
    );
  }
}

export const Idempotent = () => applyDecorators(UseInterceptors(IdempotencyInterceptor));
