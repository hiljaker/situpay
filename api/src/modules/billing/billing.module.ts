import { Module } from '@nestjs/common';
import { ApprovalsModule } from '../approvals/approvals.module';
import { ContractsModule } from '../contracts/contracts.module';
import { IdentityModule } from '../identity/auth.module';
import { TaxModule } from '../tax/tax.module';
import { CertificatesController } from './certificates.controller';
import { CertificatesService } from './certificates.service';
import { ContractPositionController } from './contract-position.controller';
import { ContractPositionService } from './contract-position.service';
import { MeasurementsController } from './measurements.controller';
import { PaymentApplicationApprovalHandler } from './payment-application-approval.handler';
import { PaymentApplicationsController } from './payment-applications.controller';
import { PaymentApplicationsService } from './payment-applications.service';
import { MeasurementsService } from './measurements.service';
import { PeriodsController } from './periods.controller';
import { PeriodsService } from './periods.service';

@Module({
  imports: [IdentityModule, TaxModule, ContractsModule, ApprovalsModule],
  controllers: [
    PeriodsController,
    MeasurementsController,
    ContractPositionController,
    PaymentApplicationsController,
    CertificatesController,
  ],
  providers: [
    PeriodsService,
    MeasurementsService,
    ContractPositionService,
    PaymentApplicationsService,
    PaymentApplicationApprovalHandler,
    CertificatesService,
  ],
  exports: [PeriodsService, MeasurementsService, PaymentApplicationsService, CertificatesService],
})
export class BillingModule {}
