import { RequestMethod, ValidationPipe } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { NestExpressApplication } from '@nestjs/platform-express';
import cookieParser from 'cookie-parser';
import helmet from 'helmet';
import { ApiExceptionFilter } from './platform/http/api-exception.filter';
import { requestIdMiddleware } from './platform/http/request-id.middleware';
import { httpLoggingMiddleware } from './platform/observability/http-logging.middleware';
import { PinoNestLogger } from './platform/observability/logger';
import { MetricsService } from './platform/observability/metrics.service';

export function configureApp(app: NestExpressApplication): void {
  const config = app.get(ConfigService);
  const allowedOrigins = config.get<string[]>('WEB_ORIGINS') ?? [];
  const metrics = app.get(MetricsService);

  app.useLogger(new PinoNestLogger());
  app.disable('x-powered-by');
  app.enableCors({
    origin: allowedOrigins,
    credentials: true,
    methods: ['GET', 'POST', 'PATCH', 'PUT', 'DELETE', 'OPTIONS'],
    allowedHeaders: ['Content-Type', 'X-Requested-With', 'Idempotency-Key', 'X-Request-Id'],
  });
  app.use(helmet());
  app.use(cookieParser());
  app.use(requestIdMiddleware);
  app.use(httpLoggingMiddleware(metrics));
  app.useGlobalFilters(new ApiExceptionFilter());
  app.useGlobalPipes(
    new ValidationPipe({
      whitelist: true,
      forbidNonWhitelisted: true,
      transform: true,
    }),
  );
  app.setGlobalPrefix('api/v1', {
    exclude: [
      { path: 'healthz', method: RequestMethod.GET },
      { path: 'readyz', method: RequestMethod.GET },
      { path: 'metrics', method: RequestMethod.GET },
    ],
  });
}
