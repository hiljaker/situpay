import { Module } from '@nestjs/common';
import { IdentityModule } from '../identity/auth.module';
import { TaxModule } from '../tax/tax.module';
import { ContractPositionController } from './contract-position.controller';
import { ContractPositionService } from './contract-position.service';
import { MeasurementsController } from './measurements.controller';
import { MeasurementsService } from './measurements.service';
import { PeriodsController } from './periods.controller';
import { PeriodsService } from './periods.service';

@Module({
  imports: [IdentityModule, TaxModule],
  controllers: [PeriodsController, MeasurementsController, ContractPositionController],
  providers: [PeriodsService, MeasurementsService, ContractPositionService],
  exports: [PeriodsService, MeasurementsService],
})
export class BillingModule {}
