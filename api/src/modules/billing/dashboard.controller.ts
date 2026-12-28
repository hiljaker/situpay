import { Controller, Get, UseGuards } from '@nestjs/common';
import { CurrentAuth } from '../identity/current-auth.decorator';
import type { AuthContext } from '../identity/auth.types';
import { Roles } from '../identity/roles.decorator';
import { RolesGuard } from '../identity/roles.guard';
import { SessionAuthGuard } from '../identity/session-auth.guard';
import { DashboardService } from './dashboard.service';
import type { DashboardView } from './dashboard.service';

const DASHBOARD_ROLES = [
  'CONTRACTOR_ADMIN',
  'QS_ENGINEER',
  'PROJECT_MANAGER',
  'FINANCE_AR',
] as const;

@Controller('dashboard')
export class DashboardController {
  constructor(private readonly dashboard: DashboardService) {}

  @Get()
  @UseGuards(SessionAuthGuard, RolesGuard)
  @Roles(...DASHBOARD_ROLES)
  get(@CurrentAuth() auth: AuthContext): Promise<DashboardView> {
    return this.dashboard.getDashboard(auth);
  }
}
