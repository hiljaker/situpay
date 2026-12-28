import { Controller, Get, Param, Query, Res, UseGuards } from '@nestjs/common';
import type { Response } from 'express';
import { CurrentAuth } from '../identity/current-auth.decorator';
import type { AuthContext } from '../identity/auth.types';
import { Roles } from '../identity/roles.decorator';
import { RolesGuard } from '../identity/roles.guard';
import { SessionAuthGuard } from '../identity/session-auth.guard';
import type { ArExportResult } from './ar.service';
import { ContractPositionService } from './contract-position.service';
import type {
  BillingSummaryView,
  ContractPositionView,
  UnderbillingReportView,
} from './contract-position.service';
import { ArQueryDto } from './dto/ar.dto';

const POSITION_READ_ROLES = [
  'CONTRACTOR_ADMIN',
  'QS_ENGINEER',
  'PROJECT_MANAGER',
  'FINANCE_AR',
] as const;
const SUMMARY_READ_ROLES = [...POSITION_READ_ROLES, 'OWNER_REVIEWER', 'OWNER_VIEWER'] as const;

function sendExport<T>(res: Response, result: ArExportResult<T>): T | string {
  if (result.kind === 'json') {
    return result.body;
  }
  res.setHeader('Content-Type', 'text/csv; charset=utf-8');
  res.setHeader('Content-Disposition', `attachment; filename="${result.fileName}"`);
  return result.content;
}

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

  @Get(':contractId/billing-summary')
  @UseGuards(SessionAuthGuard, RolesGuard)
  @Roles(...SUMMARY_READ_ROLES)
  async getBillingSummary(
    @CurrentAuth() auth: AuthContext,
    @Param('contractId') contractId: string,
    @Query() query: ArQueryDto,
    @Res({ passthrough: true }) res: Response,
  ): Promise<BillingSummaryView | string> {
    const result = await this.positions.getBillingSummary(
      auth,
      contractId,
      query.asOf,
      query.format ?? 'json',
    );
    return sendExport(res, result);
  }

  @Get(':contractId/reports/underbilling')
  @UseGuards(SessionAuthGuard, RolesGuard)
  @Roles(...POSITION_READ_ROLES)
  async getUnderbilling(
    @CurrentAuth() auth: AuthContext,
    @Param('contractId') contractId: string,
    @Query() query: ArQueryDto,
    @Res({ passthrough: true }) res: Response,
  ): Promise<UnderbillingReportView | string> {
    const result = await this.positions.getUnderbillingExport(
      auth,
      contractId,
      query.asOf,
      query.format ?? 'json',
    );
    return sendExport(res, result);
  }

  @Get(':contractId/reports/summary')
  @UseGuards(SessionAuthGuard, RolesGuard)
  @Roles(...POSITION_READ_ROLES)
  async getSummaryReport(
    @CurrentAuth() auth: AuthContext,
    @Param('contractId') contractId: string,
    @Query() query: ArQueryDto,
    @Res({ passthrough: true }) res: Response,
  ): Promise<BillingSummaryView | string> {
    const result = await this.positions.getBillingSummary(
      auth,
      contractId,
      query.asOf,
      query.format ?? 'json',
    );
    return sendExport(res, result);
  }
}
