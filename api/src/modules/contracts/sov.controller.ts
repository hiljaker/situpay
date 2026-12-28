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
import { CreateSovItemDto, UpdateSovItemDto } from './dto/sov.dto';
import { SovService } from './sov.service';
import type { SovDraftView, SovItemView } from './sov.service';

@Controller('contracts')
export class SovController {
  constructor(private readonly sov: SovService) {}

  @Get(':contractId/draft/sov-items')
  @UseGuards(SessionAuthGuard, RolesGuard)
  @Roles('CONTRACTOR_ADMIN', 'QS_ENGINEER', 'PROJECT_MANAGER', 'FINANCE_AR')
  listDraft(
    @CurrentAuth() auth: AuthContext,
    @Param('contractId') contractId: string,
  ): Promise<SovDraftView> {
    return this.sov.listDraft(auth, contractId);
  }

  @Post(':contractId/draft/sov-items')
  @UseGuards(SessionAuthGuard, RolesGuard)
  @Roles('CONTRACTOR_ADMIN', 'QS_ENGINEER')
  create(
    @CurrentAuth() auth: AuthContext,
    @Param('contractId') contractId: string,
    @Body() dto: CreateSovItemDto,
  ): Promise<SovItemView> {
    return this.sov.create(auth, contractId, dto);
  }

  @Patch(':contractId/draft/sov-items/:itemId')
  @UseGuards(SessionAuthGuard, RolesGuard)
  @Roles('CONTRACTOR_ADMIN', 'QS_ENGINEER')
  update(
    @CurrentAuth() auth: AuthContext,
    @Param('contractId') contractId: string,
    @Param('itemId') itemId: string,
    @Body() dto: UpdateSovItemDto,
  ): Promise<SovItemView> {
    return this.sov.update(auth, contractId, itemId, dto);
  }

  @Delete(':contractId/draft/sov-items/:itemId')
  @HttpCode(204)
  @UseGuards(SessionAuthGuard, RolesGuard)
  @Roles('CONTRACTOR_ADMIN', 'QS_ENGINEER')
  remove(
    @CurrentAuth() auth: AuthContext,
    @Param('contractId') contractId: string,
    @Param('itemId') itemId: string,
  ): Promise<void> {
    return this.sov.remove(auth, contractId, itemId);
  }
}
