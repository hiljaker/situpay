import { Controller, Get, Query, UseGuards } from '@nestjs/common';
import { CurrentAuth } from '../identity/current-auth.decorator';
import type { AuthContext } from '../identity/auth.types';
import { Roles } from '../identity/roles.decorator';
import { RolesGuard } from '../identity/roles.guard';
import { SessionAuthGuard } from '../identity/session-auth.guard';
import { PortalActivityQueryDto } from './dto/portal-activity-query.dto';
import { PortalService } from './portal.service';
import type { PortalActivityItem } from './portal.service';

@Controller('portal')
export class PortalController {
  constructor(private readonly portal: PortalService) {}

  @Get('activity')
  @UseGuards(SessionAuthGuard, RolesGuard)
  @Roles('OWNER_REVIEWER', 'OWNER_VIEWER')
  listActivity(
    @CurrentAuth() auth: AuthContext,
    @Query() query: PortalActivityQueryDto,
  ): Promise<PortalActivityItem[]> {
    return this.portal.listActivity(auth, query);
  }
}
