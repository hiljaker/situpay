import type { NextFunction, Request, Response } from 'express';
import type { AuthenticatedRequest } from '../../modules/identity/session-auth.guard';
import { pinoLogger } from './logger';
import type { MetricsService } from './metrics.service';

type RouteRequest = Request & { requestId?: string };

const SAFE_ROUTE_PATTERN = /^\/api\/v1\/[a-z0-9/:_.-]+$/i;

function normalizeRoute(request: RouteRequest): string {
  const routePath = (request as { route?: { path?: string } }).route?.path;
  if (typeof routePath === 'string') {
    const combined = `${request.baseUrl ?? ''}${routePath}`.replaceAll(/\/+/g, '/');
    if (SAFE_ROUTE_PATTERN.test(combined)) {
      return combined;
    }
  }
  return request.path.startsWith('/api/v1')
    ? request.path.replace(/\/[0-9a-f-]{16,}/gi, '/:id')
    : request.path;
}

export function httpLoggingMiddleware(metrics: MetricsService) {
  return (request: Request, response: Response, next: NextFunction): void => {
    const startedAt = process.hrtime.bigint();
    response.on('finish', () => {
      const durationMs = Number(process.hrtime.bigint() - startedAt) / 1_000_000;
      const req = request as RouteRequest & AuthenticatedRequest;
      const route = normalizeRoute(req);
      metrics.recordHttpRequest(req.method, route, response.statusCode, durationMs);
      pinoLogger.info(
        {
          event: 'http_request',
          requestId: req.requestId ?? null,
          method: req.method,
          route,
          status: response.statusCode,
          durationMs: Math.round(durationMs * 100) / 100,
          userId: req.auth?.userId ?? null,
          organizationId: req.auth?.organizationId ?? null,
        },
        'http request',
      );
    });
    next();
  };
}
