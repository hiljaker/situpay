import { Module } from '@nestjs/common';
import { ApprovalsModule } from '../approvals/approvals.module';
import { DocumentsModule } from '../documents/documents.module';
import { IdentityModule } from '../identity/auth.module';
import { ChangeOrderApprovalHandler } from './change-order-approval.handler';
import { ChangeOrdersController } from './change-orders.controller';
import { ChangeOrdersService } from './change-orders.service';
import { ContractsController } from './contracts.controller';
import { ContractsService } from './contracts.service';
import { SovImportController } from './sov-import.controller';
import { SovImportService } from './sov-import.service';
import { SovController } from './sov.controller';
import { SovService } from './sov.service';
import { NumberSequenceService } from './number-sequence.service';

@Module({
  imports: [IdentityModule, ApprovalsModule, DocumentsModule],
  controllers: [ContractsController, SovController, SovImportController, ChangeOrdersController],
  providers: [
    ContractsService,
    NumberSequenceService,
    SovService,
    SovImportService,
    ChangeOrdersService,
    ChangeOrderApprovalHandler,
  ],
  exports: [ContractsService, NumberSequenceService, ChangeOrdersService],
})
export class ContractsModule {}
