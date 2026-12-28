import { Body, Controller, Get, HttpCode, Param, Post, UseGuards } from '@nestjs/common';
import { Idempotent } from '../../platform/http/idempotency.interceptor';
import { CurrentAuth } from '../identity/current-auth.decorator';
import type { AuthContext } from '../identity/auth.types';
import { Roles } from '../identity/roles.decorator';
import { RolesGuard } from '../identity/roles.guard';
import { SessionAuthGuard } from '../identity/session-auth.guard';
import {
  CreatePaymentAllocationsDto,
  CreatePaymentDto,
  ReverseAllocationDto,
} from './dto/payments.dto';
import { PaymentsService } from './payments.service';
import type { PaymentView } from './payments.service';

const PAYMENT_READ_ROLES = [
  'CONTRACTOR_ADMIN',
  'QS_ENGINEER',
  'PROJECT_MANAGER',
  'FINANCE_AR',
] as const;

@Controller()
export class PaymentsController {
  constructor(private readonly payments: PaymentsService) {}

  @Post('contracts/:contractId/payments')
  @Idempotent()
  @UseGuards(SessionAuthGuard, RolesGuard)
  @Roles('FINANCE_AR')
  create(
    @CurrentAuth() auth: AuthContext,
    @Param('contractId') contractId: string,
    @Body() dto: CreatePaymentDto,
  ): Promise<PaymentView> {
    return this.payments.create(auth, contractId, dto);
  }

  @Get('contracts/:contractId/payments')
  @UseGuards(SessionAuthGuard, RolesGuard)
  @Roles(...PAYMENT_READ_ROLES)
  list(
    @CurrentAuth() auth: AuthContext,
    @Param('contractId') contractId: string,
  ): Promise<PaymentView[]> {
    return this.payments.list(auth, contractId);
  }

  @Get('payments/:paymentId')
  @UseGuards(SessionAuthGuard, RolesGuard)
  @Roles(...PAYMENT_READ_ROLES)
  get(
    @CurrentAuth() auth: AuthContext,
    @Param('paymentId') paymentId: string,
  ): Promise<PaymentView> {
    return this.payments.get(auth, paymentId);
  }

  @Post('payments/:paymentId/allocations')
  @Idempotent()
  @UseGuards(SessionAuthGuard, RolesGuard)
  @Roles('FINANCE_AR')
  allocate(
    @CurrentAuth() auth: AuthContext,
    @Param('paymentId') paymentId: string,
    @Body() dto: CreatePaymentAllocationsDto,
  ): Promise<PaymentView> {
    return this.payments.allocate(auth, paymentId, dto);
  }

  @Post('payments/:paymentId/void')
  @Idempotent()
  @HttpCode(200)
  @UseGuards(SessionAuthGuard, RolesGuard)
  @Roles('FINANCE_AR')
  voidPayment(
    @CurrentAuth() auth: AuthContext,
    @Param('paymentId') paymentId: string,
  ): Promise<PaymentView> {
    return this.payments.voidPayment(auth, paymentId);
  }

  @Post('payment-allocations/:allocationId/reverse')
  @Idempotent()
  @HttpCode(200)
  @UseGuards(SessionAuthGuard, RolesGuard)
  @Roles('FINANCE_AR')
  reverse(
    @CurrentAuth() auth: AuthContext,
    @Param('allocationId') allocationId: string,
    @Body() dto: ReverseAllocationDto,
  ): Promise<PaymentView> {
    return this.payments.reverseAllocation(auth, allocationId, dto);
  }
}
