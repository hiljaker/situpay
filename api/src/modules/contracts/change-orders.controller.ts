import { Body, Controller, Get, HttpCode, Param, Patch, Post, UseGuards } from '@nestjs/common';
import { Idempotent } from '../../platform/http/idempotency.interceptor';
import type { ApprovalRequestView } from '../approvals/approvals.service';
import { CurrentAuth } from '../identity/current-auth.decorator';
import type { AuthContext } from '../identity/auth.types';
import { Roles } from '../identity/roles.decorator';
import { RolesGuard } from '../identity/roles.guard';
import { SessionAuthGuard } from '../identity/session-auth.guard';
import { ChangeOrdersService } from './change-orders.service';
import type { ChangeOrderView, VariationPreviewView } from './change-orders.service';
import {
  CreateChangeOrderDto,
  OwnerDecisionDto,
  UpdateChangeOrderDto,
} from './dto/change-orders.dto';

const CHANGE_ORDER_CONTRACTOR_READ_ROLES = [
  'CONTRACTOR_ADMIN',
  'QS_ENGINEER',
  'PROJECT_MANAGER',
  'FINANCE_AR',
] as const;

// Owner portal read access is scoped in the service to non-draft addenda of active contracts.
const CHANGE_ORDER_READ_ROLES = [
  ...CHANGE_ORDER_CONTRACTOR_READ_ROLES,
  'OWNER_REVIEWER',
  'OWNER_VIEWER',
] as const;

@Controller()
export class ChangeOrdersController {
  constructor(private readonly changeOrders: ChangeOrdersService) {}

  @Post('contracts/:contractId/change-orders')
  @UseGuards(SessionAuthGuard, RolesGuard)
  @Roles('QS_ENGINEER', 'PROJECT_MANAGER')
  create(
    @CurrentAuth() auth: AuthContext,
    @Param('contractId') contractId: string,
    @Body() dto: CreateChangeOrderDto,
  ): Promise<ChangeOrderView> {
    return this.changeOrders.create(auth, contractId, dto);
  }

  @Get('contracts/:contractId/change-orders')
  @UseGuards(SessionAuthGuard, RolesGuard)
  @Roles(...CHANGE_ORDER_READ_ROLES)
  list(
    @CurrentAuth() auth: AuthContext,
    @Param('contractId') contractId: string,
  ): Promise<ChangeOrderView[]> {
    return this.changeOrders.list(auth, contractId);
  }

  @Get('change-orders/:changeOrderId')
  @UseGuards(SessionAuthGuard, RolesGuard)
  @Roles(...CHANGE_ORDER_READ_ROLES)
  get(
    @CurrentAuth() auth: AuthContext,
    @Param('changeOrderId') changeOrderId: string,
  ): Promise<ChangeOrderView> {
    return this.changeOrders.get(auth, changeOrderId);
  }

  @Get('change-orders/:changeOrderId/preview')
  @UseGuards(SessionAuthGuard, RolesGuard)
  @Roles(...CHANGE_ORDER_CONTRACTOR_READ_ROLES)
  preview(
    @CurrentAuth() auth: AuthContext,
    @Param('changeOrderId') changeOrderId: string,
  ): Promise<VariationPreviewView> {
    return this.changeOrders.preview(auth, changeOrderId);
  }

  @Patch('change-orders/:changeOrderId')
  @UseGuards(SessionAuthGuard, RolesGuard)
  @Roles('QS_ENGINEER', 'PROJECT_MANAGER')
  update(
    @CurrentAuth() auth: AuthContext,
    @Param('changeOrderId') changeOrderId: string,
    @Body() dto: UpdateChangeOrderDto,
  ): Promise<ChangeOrderView> {
    return this.changeOrders.update(auth, changeOrderId, dto);
  }

  @Post('change-orders/:changeOrderId/submit')
  @Idempotent()
  @UseGuards(SessionAuthGuard, RolesGuard)
  @Roles('QS_ENGINEER', 'PROJECT_MANAGER')
  submit(
    @CurrentAuth() auth: AuthContext,
    @Param('changeOrderId') changeOrderId: string,
  ): Promise<ApprovalRequestView> {
    return this.changeOrders.submit(auth, changeOrderId);
  }

  @Post('change-orders/:changeOrderId/owner-decision')
  @Idempotent()
  @HttpCode(200)
  @UseGuards(SessionAuthGuard, RolesGuard)
  @Roles('OWNER_REVIEWER')
  ownerDecision(
    @CurrentAuth() auth: AuthContext,
    @Param('changeOrderId') changeOrderId: string,
    @Body() dto: OwnerDecisionDto,
  ): Promise<ChangeOrderView> {
    return this.changeOrders.ownerDecision(auth, changeOrderId, dto);
  }

  @Post('change-orders/:changeOrderId/cancel')
  @HttpCode(200)
  @UseGuards(SessionAuthGuard, RolesGuard)
  @Roles('QS_ENGINEER', 'PROJECT_MANAGER')
  cancel(
    @CurrentAuth() auth: AuthContext,
    @Param('changeOrderId') changeOrderId: string,
  ): Promise<ChangeOrderView> {
    return this.changeOrders.cancel(auth, changeOrderId);
  }
}
