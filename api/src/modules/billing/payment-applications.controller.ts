import { Body, Controller, Get, Param, Post, Put, Query, UseGuards } from '@nestjs/common';
import { CurrentAuth } from '../identity/current-auth.decorator';
import type { AuthContext } from '../identity/auth.types';
import { Roles } from '../identity/roles.decorator';
import { RolesGuard } from '../identity/roles.guard';
import { SessionAuthGuard } from '../identity/session-auth.guard';
import {
  ListPaymentApplicationsQueryDto,
  UpdateApplicationDraftDto,
} from './dto/payment-applications.dto';
import { PaymentApplicationsService } from './payment-applications.service';
import type {
  ApplicationPreviewView,
  PaymentApplicationView,
} from './payment-applications.service';

const APPLICATION_WRITE_ROLES = ['QS_ENGINEER', 'PROJECT_MANAGER'] as const;
const APPLICATION_READ_ROLES = [
  'CONTRACTOR_ADMIN',
  'QS_ENGINEER',
  'PROJECT_MANAGER',
  'FINANCE_AR',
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

  @Get('payment-applications/:applicationId/preview')
  @UseGuards(SessionAuthGuard, RolesGuard)
  @Roles(...APPLICATION_WRITE_ROLES)
  preview(
    @CurrentAuth() auth: AuthContext,
    @Param('applicationId') applicationId: string,
  ): Promise<ApplicationPreviewView> {
    return this.applications.preview(auth, applicationId);
  }
}
