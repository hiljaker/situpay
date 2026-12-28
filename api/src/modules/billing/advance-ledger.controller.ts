import { Controller, Get, Param, UseGuards } from '@nestjs/common';
import { CurrentAuth } from '../identity/current-auth.decorator';
import type { AuthContext } from '../identity/auth.types';
import { Roles } from '../identity/roles.decorator';
import { RolesGuard } from '../identity/roles.guard';
import { SessionAuthGuard } from '../identity/session-auth.guard';
import { AdvanceLedgerService } from './advance-ledger.service';
import type { AdvanceLedgerView } from './advance-ledger.service';

const ADVANCE_LEDGER_READ_ROLES = [
  'CONTRACTOR_ADMIN',
  'QS_ENGINEER',
  'PROJECT_MANAGER',
  'FINANCE_AR',
] as const;

@Controller('contracts')
export class AdvanceLedgerController {
  constructor(private readonly ledger: AdvanceLedgerService) {}

  @Get(':contractId/advance-ledger')
  @UseGuards(SessionAuthGuard, RolesGuard)
  @Roles(...ADVANCE_LEDGER_READ_ROLES)
  get(
    @CurrentAuth() auth: AuthContext,
    @Param('contractId') contractId: string,
  ): Promise<AdvanceLedgerView> {
    return this.ledger.get(auth, contractId);
  }
}
