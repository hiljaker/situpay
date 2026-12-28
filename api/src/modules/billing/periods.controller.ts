import { Body, Controller, Get, HttpCode, Param, Patch, Post, UseGuards } from '@nestjs/common';
import { Idempotent } from '../../platform/http/idempotency.interceptor';
import { CurrentAuth } from '../identity/current-auth.decorator';
import type { AuthContext } from '../identity/auth.types';
import { Roles } from '../identity/roles.decorator';
import { RolesGuard } from '../identity/roles.guard';
import { SessionAuthGuard } from '../identity/session-auth.guard';
import { ClosePeriodDto, CreatePeriodDto, UpdatePeriodDto } from './dto/periods.dto';
import { PeriodsService } from './periods.service';
import type { BillingPeriodView } from './periods.service';

const PERIOD_WRITE_ROLES = ['FINANCE_AR', 'CONTRACTOR_ADMIN'] as const;
const PERIOD_READ_ROLES = [
  'CONTRACTOR_ADMIN',
  'QS_ENGINEER',
  'PROJECT_MANAGER',
  'FINANCE_AR',
  'OWNER_REVIEWER',
  'OWNER_VIEWER',
] as const;

@Controller()
export class PeriodsController {
  constructor(private readonly periods: PeriodsService) {}

  @Post('contracts/:contractId/periods')
  @UseGuards(SessionAuthGuard, RolesGuard)
  @Roles(...PERIOD_WRITE_ROLES)
  create(
    @CurrentAuth() auth: AuthContext,
    @Param('contractId') contractId: string,
    @Body() dto: CreatePeriodDto,
  ): Promise<BillingPeriodView> {
    return this.periods.create(auth, contractId, dto);
  }

  @Get('contracts/:contractId/periods')
  @UseGuards(SessionAuthGuard, RolesGuard)
  @Roles(...PERIOD_READ_ROLES)
  list(
    @CurrentAuth() auth: AuthContext,
    @Param('contractId') contractId: string,
  ): Promise<BillingPeriodView[]> {
    return this.periods.list(auth, contractId);
  }

  @Get('periods/:periodId')
  @UseGuards(SessionAuthGuard, RolesGuard)
  @Roles(...PERIOD_READ_ROLES)
  get(
    @CurrentAuth() auth: AuthContext,
    @Param('periodId') periodId: string,
  ): Promise<BillingPeriodView> {
    return this.periods.get(auth, periodId);
  }

  @Patch('periods/:periodId')
  @UseGuards(SessionAuthGuard, RolesGuard)
  @Roles(...PERIOD_WRITE_ROLES)
  update(
    @CurrentAuth() auth: AuthContext,
    @Param('periodId') periodId: string,
    @Body() dto: UpdatePeriodDto,
  ): Promise<BillingPeriodView> {
    return this.periods.update(auth, periodId, dto);
  }

  @Post('periods/:periodId/close')
  @Idempotent()
  @HttpCode(200)
  @UseGuards(SessionAuthGuard, RolesGuard)
  @Roles(...PERIOD_WRITE_ROLES)
  close(
    @CurrentAuth() auth: AuthContext,
    @Param('periodId') periodId: string,
    @Body() dto: ClosePeriodDto,
  ): Promise<BillingPeriodView> {
    return this.periods.close(auth, periodId, dto);
  }
}
