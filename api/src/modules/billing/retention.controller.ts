import { Body, Controller, Get, Param, Post, UseGuards } from '@nestjs/common';
import { Idempotent } from '../../platform/http/idempotency.interceptor';
import { CurrentAuth } from '../identity/current-auth.decorator';
import type { AuthContext } from '../identity/auth.types';
import { Roles } from '../identity/roles.decorator';
import { RolesGuard } from '../identity/roles.guard';
import { SessionAuthGuard } from '../identity/session-auth.guard';
import { CreateRetentionReleaseDto } from './dto/retention.dto';
import type { CertificateView } from './certificates.service';
import { RetentionService } from './retention.service';
import type { RetentionLedgerView } from './retention.service';

const RETENTION_READ_ROLES = [
  'CONTRACTOR_ADMIN',
  'QS_ENGINEER',
  'PROJECT_MANAGER',
  'FINANCE_AR',
] as const;

@Controller('contracts')
export class RetentionController {
  constructor(private readonly retention: RetentionService) {}

  @Get(':contractId/retention-ledger')
  @UseGuards(SessionAuthGuard, RolesGuard)
  @Roles(...RETENTION_READ_ROLES)
  getLedger(
    @CurrentAuth() auth: AuthContext,
    @Param('contractId') contractId: string,
  ): Promise<RetentionLedgerView> {
    return this.retention.getLedger(auth, contractId);
  }

  @Post(':contractId/retention-releases')
  @Idempotent()
  @UseGuards(SessionAuthGuard, RolesGuard)
  @Roles('FINANCE_AR')
  issueRelease(
    @CurrentAuth() auth: AuthContext,
    @Param('contractId') contractId: string,
    @Body() dto: CreateRetentionReleaseDto,
  ): Promise<CertificateView> {
    return this.retention.issueRelease(auth, contractId, dto);
  }
}
