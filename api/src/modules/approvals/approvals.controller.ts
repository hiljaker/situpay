import {
  Body,
  Controller,
  Get,
  HttpCode,
  Param,
  ParseIntPipe,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';
import { Idempotent } from '../../platform/http/idempotency.interceptor';
import { CurrentAuth } from '../identity/current-auth.decorator';
import type { AuthContext } from '../identity/auth.types';
import { Roles } from '../identity/roles.decorator';
import { RolesGuard } from '../identity/roles.guard';
import { SessionAuthGuard } from '../identity/session-auth.guard';
import { ApprovalsService } from './approvals.service';
import type { ApprovalRequestView } from './approvals.service';
import { DecideApprovalDto, ListApprovalsQueryDto } from './dto/approvals.dto';

const APPROVAL_ROLES = ['PROJECT_MANAGER', 'FINANCE_AR'] as const;

@Controller('approvals')
export class ApprovalsController {
  constructor(private readonly approvals: ApprovalsService) {}

  @Get()
  @UseGuards(SessionAuthGuard, RolesGuard)
  @Roles(...APPROVAL_ROLES)
  list(
    @CurrentAuth() auth: AuthContext,
    @Query() query: ListApprovalsQueryDto,
  ): Promise<ApprovalRequestView[]> {
    return this.approvals.list(auth, query);
  }

  @Get(':requestId')
  @UseGuards(SessionAuthGuard, RolesGuard)
  @Roles(...APPROVAL_ROLES, 'CONTRACTOR_ADMIN')
  get(
    @CurrentAuth() auth: AuthContext,
    @Param('requestId') requestId: string,
  ): Promise<ApprovalRequestView> {
    return this.approvals.get(auth, requestId);
  }

  @Post(':requestId/steps/:stepNo/decision')
  @Idempotent()
  @HttpCode(200)
  @UseGuards(SessionAuthGuard, RolesGuard)
  @Roles(...APPROVAL_ROLES)
  decide(
    @CurrentAuth() auth: AuthContext,
    @Param('requestId') requestId: string,
    @Param('stepNo', ParseIntPipe) stepNo: number,
    @Body() dto: DecideApprovalDto,
  ): Promise<ApprovalRequestView> {
    return this.approvals.decide(auth, requestId, stepNo, dto);
  }
}
