import { Module } from '@nestjs/common';
import { ApprovalsModule } from '../approvals/approvals.module';
import { DocumentsModule } from '../documents/documents.module';
import { ContractsModule } from '../contracts/contracts.module';
import { IdentityModule } from '../identity/auth.module';
import { TaxModule } from '../tax/tax.module';
import { AdvanceLedgerController } from './advance-ledger.controller';
import { ArController } from './ar.controller';
import { DashboardController } from './dashboard.controller';
import { DashboardService } from './dashboard.service';
import { ArService } from './ar.service';
import { AdvanceLedgerService } from './advance-ledger.service';
import { CertificatesController } from './certificates.controller';
import { HandoverEventsController } from './handover-events.controller';
import { PaymentsController } from './payments.controller';
import { PaymentsService } from './payments.service';
import { RetentionController } from './retention.controller';
import { RetentionService } from './retention.service';
import { HandoverEventsService } from './handover-events.service';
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
  imports: [IdentityModule, TaxModule, ContractsModule, ApprovalsModule, DocumentsModule],
  controllers: [
    PeriodsController,
    MeasurementsController,
    ContractPositionController,
    PaymentApplicationsController,
    CertificatesController,
    AdvanceLedgerController,
    HandoverEventsController,
    RetentionController,
    PaymentsController,
    ArController,
    DashboardController,
  ],
  providers: [
    PeriodsService,
    MeasurementsService,
    ContractPositionService,
    PaymentApplicationsService,
    PaymentApplicationApprovalHandler,
    CertificatesService,
    AdvanceLedgerService,
    HandoverEventsService,
    RetentionService,
    PaymentsService,
    ArService,
    DashboardService,
  ],
  exports: [PeriodsService, MeasurementsService, PaymentApplicationsService, CertificatesService],
})
export class BillingModule {}
