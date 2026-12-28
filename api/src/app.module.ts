import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { APP_GUARD } from '@nestjs/core';
import { validateEnv } from './platform/config/env';
import { CsrfGuard } from './platform/http/csrf.guard';
import { HttpPlatformModule } from './platform/http/http-platform.module';
import { PrismaModule } from './platform/prisma/prisma.module';
import { HealthController } from './health.controller';
import { IdentityModule } from './modules/identity/auth.module';
import { OrganizationsModule } from './modules/organizations/organizations.module';

@Module({
  imports: [
    ConfigModule.forRoot({
      isGlobal: true,
      envFilePath: ['../.env', '.env'],
      validate: validateEnv,
    }),
    HttpPlatformModule,
    PrismaModule,
    IdentityModule,
    OrganizationsModule,
  ],
  controllers: [HealthController],
  providers: [{ provide: APP_GUARD, useClass: CsrfGuard }],
})
export class AppModule {}
