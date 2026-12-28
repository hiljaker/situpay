import { Controller, Get, Param, Query, UseGuards } from '@nestjs/common';
import { CurrentAuth } from '../identity/current-auth.decorator';
import type { AuthContext } from '../identity/auth.types';
import { Roles } from '../identity/roles.decorator';
import { RolesGuard } from '../identity/roles.guard';
import { SessionAuthGuard } from '../identity/session-auth.guard';
import { ContractPositionService } from './contract-position.service';
import type { ContractPositionView, UnderbillingReportView } from './contract-position.service';

const POSITION_READ_ROLES = [
  'CONTRACTOR_ADMIN',
  'QS_ENGINEER',
  'PROJECT_MANAGER',
  'FINANCE_AR',
] as const;

@Controller('contracts')
export class ContractPositionController {
  constructor(private readonly positions: ContractPositionService) {}

  @Get(':contractId/position')
  @UseGuards(SessionAuthGuard, RolesGuard)
  @Roles(...POSITION_READ_ROLES)
  getPosition(
    @CurrentAuth() auth: AuthContext,
    @Param('contractId') contractId: string,
    @Query('asOf') asOf?: string,
  ): Promise<ContractPositionView> {
    return this.positions.getPosition(auth, contractId, asOf);
  }

  @Get(':contractId/reports/underbilling')
  @UseGuards(SessionAuthGuard, RolesGuard)
  @Roles(...POSITION_READ_ROLES)
  getUnderbilling(
    @CurrentAuth() auth: AuthContext,
    @Param('contractId') contractId: string,
    @Query('asOf') asOf?: string,
  ): Promise<UnderbillingReportView> {
    return this.positions.getUnderbillingReport(auth, contractId, asOf);
  }
}
