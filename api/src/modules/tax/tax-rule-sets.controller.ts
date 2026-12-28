import { Body, Controller, Get, Param, Patch, Post, Query, UseGuards } from '@nestjs/common';
import { CurrentAuth } from '../identity/current-auth.decorator';
import type { AuthContext } from '../identity/auth.types';
import { Roles } from '../identity/roles.decorator';
import { RolesGuard } from '../identity/roles.guard';
import { SessionAuthGuard } from '../identity/session-auth.guard';
import { CreateTaxRuleSetDto, UpdateTaxRuleSetDto } from './dto/tax-rule-sets.dto';
import { TaxRuleSetsService } from './tax-rule-sets.service';
import type { TaxRuleSetView } from './tax-rule-sets.service';

const TAX_READ_ROLES = ['CONTRACTOR_ADMIN', 'FINANCE_AR'] as const;

@Controller('tax-rule-sets')
export class TaxRuleSetsController {
  constructor(private readonly taxRuleSets: TaxRuleSetsService) {}

  @Get()
  @UseGuards(SessionAuthGuard, RolesGuard)
  @Roles(...TAX_READ_ROLES)
  list(): Promise<TaxRuleSetView[]> {
    return this.taxRuleSets.list();
  }

  @Get('effective')
  @UseGuards(SessionAuthGuard, RolesGuard)
  @Roles(...TAX_READ_ROLES)
  effective(@Query('date') date?: string): Promise<TaxRuleSetView> {
    return this.taxRuleSets.resolveEffective(date);
  }

  @Post()
  @UseGuards(SessionAuthGuard, RolesGuard)
  @Roles('CONTRACTOR_ADMIN')
  create(
    @CurrentAuth() auth: AuthContext,
    @Body() dto: CreateTaxRuleSetDto,
  ): Promise<TaxRuleSetView> {
    return this.taxRuleSets.create(auth, dto);
  }

  @Patch(':ruleSetId')
  @UseGuards(SessionAuthGuard, RolesGuard)
  @Roles('CONTRACTOR_ADMIN')
  update(
    @CurrentAuth() auth: AuthContext,
    @Param('ruleSetId') ruleSetId: string,
    @Body() dto: UpdateTaxRuleSetDto,
  ): Promise<TaxRuleSetView> {
    return this.taxRuleSets.update(auth, ruleSetId, dto);
  }
}
