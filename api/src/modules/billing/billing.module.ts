import { Module } from '@nestjs/common';
import { IdentityModule } from '../identity/auth.module';
import { MeasurementsController } from './measurements.controller';
import { MeasurementsService } from './measurements.service';
import { PeriodsController } from './periods.controller';
import { PeriodsService } from './periods.service';

@Module({
  imports: [IdentityModule],
  controllers: [PeriodsController, MeasurementsController],
  providers: [PeriodsService, MeasurementsService],
  exports: [PeriodsService, MeasurementsService],
})
export class BillingModule {}
