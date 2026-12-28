import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Param,
  Patch,
  Post,
  UseGuards,
} from '@nestjs/common';
import { CurrentAuth } from '../identity/current-auth.decorator';
import type { AuthContext } from '../identity/auth.types';
import { Roles } from '../identity/roles.decorator';
import { RolesGuard } from '../identity/roles.guard';
import { SessionAuthGuard } from '../identity/session-auth.guard';
import { CreatePolicyPresetDto, UpdatePolicyPresetDto } from './dto/policy-presets.dto';
import { PolicyPresetsService } from './policy-presets.service';
import type { PolicyPresetView } from './policy-presets.service';

const PRESET_READ_ROLES = [
  'CONTRACTOR_ADMIN',
  'QS_ENGINEER',
  'PROJECT_MANAGER',
  'FINANCE_AR',
] as const;

@Controller('policy-presets')
export class PolicyPresetsController {
  constructor(private readonly presets: PolicyPresetsService) {}

  @Get()
  @UseGuards(SessionAuthGuard, RolesGuard)
  @Roles(...PRESET_READ_ROLES)
  list(@CurrentAuth() auth: AuthContext): Promise<PolicyPresetView[]> {
    return this.presets.list(auth);
  }

  @Post()
  @UseGuards(SessionAuthGuard, RolesGuard)
  @Roles('CONTRACTOR_ADMIN')
  create(
    @CurrentAuth() auth: AuthContext,
    @Body() dto: CreatePolicyPresetDto,
  ): Promise<PolicyPresetView> {
    return this.presets.create(auth, dto);
  }

  @Patch(':presetId')
  @UseGuards(SessionAuthGuard, RolesGuard)
  @Roles('CONTRACTOR_ADMIN')
  update(
    @CurrentAuth() auth: AuthContext,
    @Param('presetId') presetId: string,
    @Body() dto: UpdatePolicyPresetDto,
  ): Promise<PolicyPresetView> {
    return this.presets.update(auth, presetId, dto);
  }

  @Delete(':presetId')
  @HttpCode(204)
  @UseGuards(SessionAuthGuard, RolesGuard)
  @Roles('CONTRACTOR_ADMIN')
  remove(@CurrentAuth() auth: AuthContext, @Param('presetId') presetId: string): Promise<void> {
    return this.presets.remove(auth, presetId);
  }
}
