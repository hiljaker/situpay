import { Body, Controller, Delete, Get, HttpCode, Param, Patch, UseGuards } from '@nestjs/common';
import { CurrentAuth } from '../identity/current-auth.decorator';
import type { AuthContext } from '../identity/auth.types';
import { Roles } from '../identity/roles.decorator';
import { RolesGuard } from '../identity/roles.guard';
import { SessionAuthGuard } from '../identity/session-auth.guard';
import { UpdateMemberRolesDto, UpdateOrganizationDto } from './dto/organizations.dto';
import { OrganizationsService } from './organizations.service';
import type { OrganizationMember, OrganizationProfile } from './organizations.service';

@Controller('organizations')
export class OrganizationsController {
  constructor(private readonly organizations: OrganizationsService) {}

  @Get('current')
  @UseGuards(SessionAuthGuard)
  getCurrent(@CurrentAuth() auth: AuthContext): Promise<OrganizationProfile> {
    return this.organizations.getCurrent(auth);
  }

  @Patch('current')
  @UseGuards(SessionAuthGuard, RolesGuard)
  @Roles('CONTRACTOR_ADMIN')
  updateCurrent(
    @CurrentAuth() auth: AuthContext,
    @Body() dto: UpdateOrganizationDto,
  ): Promise<OrganizationProfile> {
    return this.organizations.updateCurrent(auth, dto);
  }

  @Get('current/members')
  @UseGuards(SessionAuthGuard, RolesGuard)
  @Roles('CONTRACTOR_ADMIN')
  listMembers(@CurrentAuth() auth: AuthContext): Promise<OrganizationMember[]> {
    return this.organizations.listMembers(auth);
  }
}

@Controller('members')
export class MembersController {
  constructor(private readonly organizations: OrganizationsService) {}

  @Patch(':membershipId/roles')
  @UseGuards(SessionAuthGuard, RolesGuard)
  @Roles('CONTRACTOR_ADMIN')
  updateRoles(
    @CurrentAuth() auth: AuthContext,
    @Param('membershipId') membershipId: string,
    @Body() dto: UpdateMemberRolesDto,
  ): Promise<OrganizationMember> {
    return this.organizations.updateMemberRoles(auth, membershipId, dto);
  }

  @Delete(':membershipId')
  @HttpCode(204)
  @UseGuards(SessionAuthGuard, RolesGuard)
  @Roles('CONTRACTOR_ADMIN')
  removeMember(
    @CurrentAuth() auth: AuthContext,
    @Param('membershipId') membershipId: string,
  ): Promise<void> {
    return this.organizations.removeMember(auth, membershipId);
  }
}
