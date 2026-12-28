import { Module } from '@nestjs/common';
import { IdentityModule } from '../identity/auth.module';
import { PeriodsController } from './periods.controller';
import { PeriodsService } from './periods.service';

@Module({
  imports: [IdentityModule],
  controllers: [PeriodsController],
  providers: [PeriodsService],
  exports: [PeriodsService],
})
export class BillingModule {}
