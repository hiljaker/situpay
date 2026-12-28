import { Global, Module } from '@nestjs/common';
import { IdempotencyInterceptor } from './idempotency.interceptor';
import { IdempotencyService } from './idempotency.service';
import { RateLimitGuard } from './rate-limit.guard';
import { RateLimitService } from './rate-limit.service';

@Global()
@Module({
  providers: [RateLimitService, RateLimitGuard, IdempotencyService, IdempotencyInterceptor],
  exports: [RateLimitService, RateLimitGuard, IdempotencyService, IdempotencyInterceptor],
})
export class HttpPlatformModule {}
