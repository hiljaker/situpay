import { Controller, Get, Param, Query, Res, UseGuards } from '@nestjs/common';
import type { Response } from 'express';
import { CurrentAuth } from '../identity/current-auth.decorator';
import type { AuthContext } from '../identity/auth.types';
import { Roles } from '../identity/roles.decorator';
import { RolesGuard } from '../identity/roles.guard';
import { SessionAuthGuard } from '../identity/session-auth.guard';
import { ArService } from './ar.service';
import type { ArAgingView, ReceivablesView } from './ar.service';
import { ArQueryDto } from './dto/ar.dto';

const CONTRACTOR_READ_ROLES = [
  'CONTRACTOR_ADMIN',
  'QS_ENGINEER',
  'PROJECT_MANAGER',
  'FINANCE_AR',
] as const;
const AGING_READ_ROLES = [...CONTRACTOR_READ_ROLES, 'OWNER_REVIEWER', 'OWNER_VIEWER'] as const;

@Controller('contracts')
export class ArController {
  constructor(private readonly ar: ArService) {}

  @Get(':contractId/receivables')
  @UseGuards(SessionAuthGuard, RolesGuard)
  @Roles(...CONTRACTOR_READ_ROLES)
  async getReceivables(
    @CurrentAuth() auth: AuthContext,
    @Param('contractId') contractId: string,
    @Query() query: ArQueryDto,
    @Res({ passthrough: true }) res: Response,
  ): Promise<ReceivablesView | string> {
    const result = await this.ar.getReceivables(
      auth,
      contractId,
      query.asOf,
      query.format ?? 'json',
    );
    if (result.kind === 'json') {
      return result.body;
    }
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="${result.fileName}"`);
    return result.content;
  }

  @Get(':contractId/ar-aging')
  @UseGuards(SessionAuthGuard, RolesGuard)
  @Roles(...AGING_READ_ROLES)
  async getAging(
    @CurrentAuth() auth: AuthContext,
    @Param('contractId') contractId: string,
    @Query() query: ArQueryDto,
    @Res({ passthrough: true }) res: Response,
  ): Promise<ArAgingView | string> {
    const result = await this.ar.getAging(auth, contractId, query.asOf, query.format ?? 'json');
    if (result.kind === 'json') {
      return result.body;
    }
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="${result.fileName}"`);
    return result.content;
  }
}
