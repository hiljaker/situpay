import { Module } from '@nestjs/common';
import { PasswordService } from '../../platform/security/password.service';
import { AuthController } from './auth.controller';
import { AuthService } from './auth.service';
import { SessionAuthGuard } from './session-auth.guard';

@Module({
  controllers: [AuthController],
  providers: [AuthService, PasswordService, SessionAuthGuard],
  exports: [AuthService, SessionAuthGuard, PasswordService],
})
export class IdentityModule {}
