import { Module } from '@nestjs/common';
import { IdentityModule } from '../identity/auth.module';
import { ApprovalHandlersRegistry } from './approval-handlers.registry';
import { ApprovalsController } from './approvals.controller';
import { ApprovalsService } from './approvals.service';

@Module({
  imports: [IdentityModule],
  controllers: [ApprovalsController],
  providers: [ApprovalsService, ApprovalHandlersRegistry],
  exports: [ApprovalsService, ApprovalHandlersRegistry],
})
export class ApprovalsModule {}
