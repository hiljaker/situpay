import { Catch, HttpException, HttpStatus, Logger } from '@nestjs/common';
import type { ArgumentsHost, ExceptionFilter } from '@nestjs/common';
import type { Response } from 'express';
import { ApiError, type ErrorDetail } from './api-error';
import type { RequestWithId } from './request-id.middleware';

interface ErrorBody {
  error: {
    code: string;
    message: string;
    details?: ErrorDetail[];
    requestId: string;
  };
}

@Catch()
export class ApiExceptionFilter implements ExceptionFilter {
  private readonly logger = new Logger(ApiExceptionFilter.name);

  catch(exception: unknown, host: ArgumentsHost): void {
    const ctx = host.switchToHttp();
    const response = ctx.getResponse<Response>();
    const request = ctx.getRequest<RequestWithId & { method?: string; url?: string }>();
    const requestId = request.requestId ?? 'unknown';

    let status = HttpStatus.INTERNAL_SERVER_ERROR;
    let code = 'INTERNAL_ERROR';
    let message = 'Terjadi kesalahan internal. Coba lagi atau hubungi admin dengan requestId.';
    let details: ErrorDetail[] | undefined;

    if (exception instanceof ApiError) {
      status = exception.status;
      code = exception.code;
      message = exception.message;
      details = exception.details;
    } else if (exception instanceof HttpException) {
      status = exception.getStatus();
      const body = exception.getResponse();
      if (status === HttpStatus.BAD_REQUEST) {
        code = 'VALIDATION_ERROR';
        message = 'Validasi gagal';
        details = this.extractValidationDetails(body);
      } else if (status === HttpStatus.UNAUTHORIZED) {
        code = 'UNAUTHENTICATED';
        message = 'Sesi tidak valid atau sudah berakhir';
      } else if (status === HttpStatus.FORBIDDEN) {
        code = 'FORBIDDEN_ROLE';
        message = 'Akses ditolak';
      } else if (status === HttpStatus.NOT_FOUND) {
        code = 'NOT_FOUND';
        message = 'Data tidak ditemukan';
      } else {
        code = 'HTTP_ERROR';
        message = typeof body === 'string' ? body : exception.message;
      }
    } else {
      this.logger.error(
        `Unhandled error requestId=${requestId} ${request.method ?? ''} ${request.url ?? ''}`,
        exception instanceof Error ? exception.stack : String(exception),
      );
    }

    const payload: ErrorBody = { error: { code, message, requestId } };
    if (details && details.length > 0) {
      payload.error.details = details;
    }

    response.status(status).json(payload);
  }

  private extractValidationDetails(body: unknown): ErrorDetail[] {
    if (typeof body !== 'object' || body === null) {
      return [];
    }
    const maybeMessages = (body as { message?: unknown }).message;
    if (Array.isArray(maybeMessages)) {
      return maybeMessages.map((entry) => ({ message: String(entry) }));
    }
    if (typeof maybeMessages === 'string') {
      return [{ message: maybeMessages }];
    }
    return [];
  }
}
