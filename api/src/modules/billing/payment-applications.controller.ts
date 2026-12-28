import {
  Body,
  Controller,
  Get,
  HttpCode,
  Param,
  Post,
  Put,
  Query,
  UseGuards,
} from '@nestjs/common';
import { Idempotent } from '../../platform/http/idempotency.interceptor';
import type { ApprovalRequestView } from '../approvals/approvals.service';
import { CurrentAuth } from '../identity/current-auth.decorator';
import type { AuthContext } from '../identity/auth.types';
import { Roles } from '../identity/roles.decorator';
import { RolesGuard } from '../identity/roles.guard';
import { SessionAuthGuard } from '../identity/session-auth.guard';
import {
  CreateApplicationRevisionDto,
  ListPaymentApplicationsQueryDto,
  PaymentApplicationOwnerDecisionDto,
  UpdateApplicationDraftDto,
} from './dto/payment-applications.dto';
import { PaymentApplicationsService } from './payment-applications.service';
import type {
  ApplicationPreviewView,
  ApplicationRevisionView,
  PaymentApplicationView,
} from './payment-applications.service';

const APPLICATION_WRITE_ROLES = ['QS_ENGINEER', 'PROJECT_MANAGER'] as const;
const APPLICATION_READ_ROLES = [
  'CONTRACTOR_ADMIN',
  'QS_ENGINEER',
  'PROJECT_MANAGER',
  'FINANCE_AR',
  'OWNER_REVIEWER',
  'OWNER_VIEWER',
] as const;

@Controller()
export class PaymentApplicationsController {
  constructor(private readonly applications: PaymentApplicationsService) {}

  @Post('periods/:periodId/payment-applications')
  @UseGuards(SessionAuthGuard, RolesGuard)
  @Roles(...APPLICATION_WRITE_ROLES)
  createDraft(
    @CurrentAuth() auth: AuthContext,
    @Param('periodId') periodId: string,
  ): Promise<PaymentApplicationView> {
    return this.applications.createDraft(auth, periodId);
  }

  @Get('contracts/:contractId/payment-applications')
  @UseGuards(SessionAuthGuard, RolesGuard)
  @Roles(...APPLICATION_READ_ROLES)
  list(
    @CurrentAuth() auth: AuthContext,
    @Param('contractId') contractId: string,
    @Query() query: ListPaymentApplicationsQueryDto,
  ): Promise<PaymentApplicationView[]> {
    return this.applications.list(auth, contractId, query);
  }

  @Get('payment-applications/:applicationId')
  @UseGuards(SessionAuthGuard, RolesGuard)
  @Roles(...APPLICATION_READ_ROLES)
  get(
    @CurrentAuth() auth: AuthContext,
    @Param('applicationId') applicationId: string,
  ): Promise<PaymentApplicationView> {
    return this.applications.get(auth, applicationId);
  }

  @Get('payment-applications/:applicationId/revisions')
  @UseGuards(SessionAuthGuard, RolesGuard)
  @Roles(...APPLICATION_READ_ROLES)
  listRevisions(
    @CurrentAuth() auth: AuthContext,
    @Param('applicationId') applicationId: string,
  ): Promise<ApplicationRevisionView[]> {
    return this.applications.listRevisions(auth, applicationId);
  }

  @Put('payment-applications/:applicationId/draft')
  @UseGuards(SessionAuthGuard, RolesGuard)
  @Roles(...APPLICATION_WRITE_ROLES)
  updateDraft(
    @CurrentAuth() auth: AuthContext,
    @Param('applicationId') applicationId: string,
    @Body() dto: UpdateApplicationDraftDto,
  ): Promise<PaymentApplicationView> {
    return this.applications.updateDraft(auth, applicationId, dto);
  }

  @Post('payment-applications/:applicationId/submit')
  @Idempotent()
  @UseGuards(SessionAuthGuard, RolesGuard)
  @Roles(...APPLICATION_WRITE_ROLES)
  submit(
    @CurrentAuth() auth: AuthContext,
    @Param('applicationId') applicationId: string,
  ): Promise<ApprovalRequestView> {
    return this.applications.submit(auth, applicationId);
  }

  @Post('payment-applications/:applicationId/revisions')
  @Idempotent()
  @UseGuards(SessionAuthGuard, RolesGuard)
  @Roles(...APPLICATION_WRITE_ROLES)
  createRevision(
    @CurrentAuth() auth: AuthContext,
    @Param('applicationId') applicationId: string,
    @Body() dto: CreateApplicationRevisionDto,
  ): Promise<PaymentApplicationView> {
    return this.applications.createRevision(auth, applicationId, dto);
  }

  @Post('payment-applications/:applicationId/owner-decision')
  @Idempotent()
  @HttpCode(200)
  @UseGuards(SessionAuthGuard, RolesGuard)
  @Roles('OWNER_REVIEWER')
  ownerDecision(
    @CurrentAuth() auth: AuthContext,
    @Param('applicationId') applicationId: string,
    @Body() dto: PaymentApplicationOwnerDecisionDto,
  ): Promise<PaymentApplicationView> {
    return this.applications.ownerDecision(auth, applicationId, dto);
  }

  @Post('payment-applications/:applicationId/cancel')
  @Idempotent()
  @HttpCode(200)
  @UseGuards(SessionAuthGuard, RolesGuard)
  @Roles(...APPLICATION_WRITE_ROLES)
  cancel(
    @CurrentAuth() auth: AuthContext,
    @Param('applicationId') applicationId: string,
  ): Promise<PaymentApplicationView> {
    return this.applications.cancel(auth, applicationId);
  }

  @Get('payment-applications/:applicationId/preview')
  @UseGuards(SessionAuthGuard, RolesGuard)
  @Roles(...APPLICATION_WRITE_ROLES, 'OWNER_REVIEWER', 'OWNER_VIEWER')
  preview(
    @CurrentAuth() auth: AuthContext,
    @Param('applicationId') applicationId: string,
  ): Promise<ApplicationPreviewView> {
    return this.applications.preview(auth, applicationId);
  }
}
