import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Param,
  Post,
  Req,
  Res,
  UseGuards,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { Request, Response } from 'express';
import { CurrentAuth } from '../identity/current-auth.decorator';
import type { AuthContext, MeResponse } from '../identity/auth.types';
import { SESSION_COOKIE, sessionCookieOptions } from '../identity/cookies';
import { Roles } from '../identity/roles.decorator';
import { RolesGuard } from '../identity/roles.guard';
import { SessionAuthGuard } from '../identity/session-auth.guard';
import { Idempotent } from '../../platform/http/idempotency.interceptor';
import { RateLimit } from '../../platform/http/rate-limit.guard';
import { RateLimitGuard } from '../../platform/http/rate-limit.guard';
import { AcceptInvitationDto, CreateInvitationDto } from './dto/invitations.dto';
import { InvitationsService } from './invitations.service';
import type { InvitationPreview, InvitationSummary } from './invitations.service';

@Controller('invitations')
export class InvitationsController {
  constructor(
    private readonly invitations: InvitationsService,
    private readonly config: ConfigService,
  ) {}

  @Post()
  @Idempotent()
  @UseGuards(RateLimitGuard, SessionAuthGuard, RolesGuard)
  @RateLimit({ bucket: 'invitation-create', limit: 20, windowMs: 60_000 })
  @Roles('CONTRACTOR_ADMIN', 'PROJECT_MANAGER')
  create(
    @CurrentAuth() auth: AuthContext,
    @Body() dto: CreateInvitationDto,
  ): Promise<{ invitation: InvitationSummary; inviteUrl: string }> {
    return this.invitations.create(auth, dto);
  }

  @Get()
  @UseGuards(SessionAuthGuard, RolesGuard)
  @Roles('CONTRACTOR_ADMIN', 'PROJECT_MANAGER')
  list(@CurrentAuth() auth: AuthContext): Promise<InvitationSummary[]> {
    return this.invitations.list(auth);
  }

  @Delete(':invitationId')
  @HttpCode(204)
  @UseGuards(SessionAuthGuard, RolesGuard)
  @Roles('CONTRACTOR_ADMIN', 'PROJECT_MANAGER')
  revoke(
    @CurrentAuth() auth: AuthContext,
    @Param('invitationId') invitationId: string,
  ): Promise<void> {
    return this.invitations.revoke(auth, invitationId);
  }

  @Get(':token/preview')
  @UseGuards(RateLimitGuard)
  @RateLimit({ bucket: 'invitation-preview', limit: 30, windowMs: 60_000 })
  preview(@Param('token') token: string): Promise<InvitationPreview> {
    return this.invitations.preview(token);
  }

  @Post('accept')
  @HttpCode(200)
  @UseGuards(RateLimitGuard)
  @RateLimit({ bucket: 'invitation-accept', limit: 10, windowMs: 60_000 })
  async accept(
    @Body() dto: AcceptInvitationDto,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
  ): Promise<MeResponse> {
    const existingCookie: unknown = request.cookies?.[SESSION_COOKIE];
    const result = await this.invitations.accept(
      dto.token,
      { name: dto.name, password: dto.password },
      typeof existingCookie === 'string' ? existingCookie : undefined,
    );
    if (result.cookieToken) {
      response.cookie(SESSION_COOKIE, result.cookieToken, sessionCookieOptions(this.config));
    }
    return result.me;
  }
}
