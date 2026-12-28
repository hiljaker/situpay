import { Body, Controller, Get, HttpCode, Param, Post, UseGuards } from '@nestjs/common';
import { Idempotent } from '../../platform/http/idempotency.interceptor';
import { CurrentAuth } from '../identity/current-auth.decorator';
import type { AuthContext } from '../identity/auth.types';
import { Roles } from '../identity/roles.decorator';
import { RolesGuard } from '../identity/roles.guard';
import { SessionAuthGuard } from '../identity/session-auth.guard';
import { CreateHandoverEventDto, HandoverOwnerDecisionDto } from './dto/handover-events.dto';
import { HandoverEventsService } from './handover-events.service';
import type { HandoverEventView } from './handover-events.service';

const HANDOVER_READ_ROLES = [
  'CONTRACTOR_ADMIN',
  'QS_ENGINEER',
  'PROJECT_MANAGER',
  'FINANCE_AR',
  'OWNER_REVIEWER',
  'OWNER_VIEWER',
] as const;
const HANDOVER_WRITE_ROLES = ['PROJECT_MANAGER', 'FINANCE_AR'] as const;

@Controller()
export class HandoverEventsController {
  constructor(private readonly handoverEvents: HandoverEventsService) {}

  @Post('contracts/:contractId/handover-events')
  @Idempotent()
  @UseGuards(SessionAuthGuard, RolesGuard)
  @Roles(...HANDOVER_WRITE_ROLES)
  create(
    @CurrentAuth() auth: AuthContext,
    @Param('contractId') contractId: string,
    @Body() dto: CreateHandoverEventDto,
  ): Promise<HandoverEventView> {
    return this.handoverEvents.create(auth, contractId, dto);
  }

  @Get('contracts/:contractId/handover-events')
  @UseGuards(SessionAuthGuard, RolesGuard)
  @Roles(...HANDOVER_READ_ROLES)
  list(
    @CurrentAuth() auth: AuthContext,
    @Param('contractId') contractId: string,
  ): Promise<HandoverEventView[]> {
    return this.handoverEvents.list(auth, contractId);
  }

  @Post('handover-events/:eventId/owner-decision')
  @Idempotent()
  @HttpCode(200)
  @UseGuards(SessionAuthGuard, RolesGuard)
  @Roles('OWNER_REVIEWER')
  ownerDecision(
    @CurrentAuth() auth: AuthContext,
    @Param('eventId') eventId: string,
    @Body() dto: HandoverOwnerDecisionDto,
  ): Promise<HandoverEventView> {
    return this.handoverEvents.ownerDecision(auth, eventId, dto);
  }
}
