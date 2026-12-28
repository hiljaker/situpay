import { Body, Controller, Get, HttpCode, Patch, Post, Req, Res, UseGuards } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { Request, Response } from 'express';
import { RateLimitGuard } from '../../platform/http/rate-limit.guard';
import { RateLimit } from '../../platform/http/rate-limit.guard';
import type { AuthContext, MeResponse } from './auth.types';
import { AuthService } from './auth.service';
import { clearSessionCookieOptions, SESSION_COOKIE, sessionCookieOptions } from './cookies';
import { CurrentAuth } from './current-auth.decorator';
import {
  ChangePasswordDto,
  LoginDto,
  RegisterContractorDto,
  SwitchOrgDto,
  UpdateProfileDto,
} from './dto/auth.dto';
import { SessionAuthGuard } from './session-auth.guard';

@Controller('auth')
export class AuthController {
  constructor(
    private readonly auth: AuthService,
    private readonly config: ConfigService,
  ) {}

  @Post('register-contractor')
  @HttpCode(201)
  @UseGuards(RateLimitGuard)
  @RateLimit({ bucket: 'auth-register', limit: 10, windowMs: 60_000 })
  async registerContractor(
    @Body() dto: RegisterContractorDto,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
  ): Promise<MeResponse> {
    const result = await this.auth.registerContractor(dto, {
      ip: request.ip,
      userAgent: request.header('user-agent'),
    });
    response.cookie(SESSION_COOKIE, result.token, sessionCookieOptions(this.config));
    return result.me;
  }

  @Post('login')
  @HttpCode(200)
  @UseGuards(RateLimitGuard)
  @RateLimit({ bucket: 'auth-login', limit: 5, windowMs: 60_000 })
  async login(
    @Body() dto: LoginDto,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
  ): Promise<MeResponse> {
    const result = await this.auth.login(dto, {
      ip: request.ip,
      userAgent: request.header('user-agent'),
    });
    response.cookie(SESSION_COOKIE, result.token, sessionCookieOptions(this.config));
    return result.me;
  }

  @Post('logout')
  @HttpCode(204)
  @UseGuards(SessionAuthGuard)
  async logout(
    @CurrentAuth() auth: AuthContext,
    @Res({ passthrough: true }) response: Response,
  ): Promise<void> {
    await this.auth.logout(auth.sessionId);
    response.clearCookie(SESSION_COOKIE, clearSessionCookieOptions(this.config));
  }

  @Get('me')
  @UseGuards(SessionAuthGuard)
  me(@CurrentAuth() auth: AuthContext): Promise<MeResponse> {
    return this.auth.me(auth.userId, auth.organizationId);
  }

  @Post('switch-org')
  @HttpCode(200)
  @UseGuards(SessionAuthGuard)
  switchOrg(@CurrentAuth() auth: AuthContext, @Body() dto: SwitchOrgDto): Promise<MeResponse> {
    return this.auth.switchOrganization(auth, dto.organizationId);
  }

  @Patch('profile')
  @UseGuards(SessionAuthGuard)
  updateProfile(
    @CurrentAuth() auth: AuthContext,
    @Body() dto: UpdateProfileDto,
  ): Promise<MeResponse> {
    return this.auth.updateProfile(auth, dto);
  }

  @Post('change-password')
  @HttpCode(204)
  @UseGuards(SessionAuthGuard)
  changePassword(@CurrentAuth() auth: AuthContext, @Body() dto: ChangePasswordDto): Promise<void> {
    return this.auth.changePassword(auth, dto);
  }
}
