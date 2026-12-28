import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { APP_GUARD } from '@nestjs/core';
import { validateEnv } from './platform/config/env';
import { CsrfGuard } from './platform/http/csrf.guard';
import { HttpPlatformModule } from './platform/http/http-platform.module';
import { ObservabilityModule } from './platform/observability/observability.module';
import { PrismaModule } from './platform/prisma/prisma.module';
import { StorageModule } from './platform/storage/storage.module';
import { HealthController } from './health.controller';
import { ApprovalsModule } from './modules/approvals/approvals.module';
import { AuditModule } from './modules/audit/audit.module';
import { BillingModule } from './modules/billing/billing.module';
import { ContractsModule } from './modules/contracts/contracts.module';
import { DocumentsModule } from './modules/documents/documents.module';
import { IdentityModule } from './modules/identity/auth.module';
import { InvitationsModule } from './modules/invitations/invitations.module';
import { JobsModule } from './modules/jobs/jobs.module';
import { NotificationsModule } from './modules/notifications/notifications.module';
import { OrganizationsModule } from './modules/organizations/organizations.module';
import { PolicyPresetsModule } from './modules/policy-presets/policy-presets.module';
import { PortalModule } from './modules/portal/portal.module';
import { TaxModule } from './modules/tax/tax.module';
import { ProjectsModule } from './modules/projects/projects.module';

@Module({
  imports: [
    ConfigModule.forRoot({
      isGlobal: true,
      envFilePath: ['../.env', '.env'],
      validate: validateEnv,
    }),
    HttpPlatformModule,
    ObservabilityModule,
    PrismaModule,
    StorageModule,
    AuditModule,
    ApprovalsModule,
    IdentityModule,
    OrganizationsModule,
    NotificationsModule,
    JobsModule,
    InvitationsModule,
    ProjectsModule,
    ContractsModule,
    DocumentsModule,
    BillingModule,
    PolicyPresetsModule,
    PortalModule,
    TaxModule,
  ],
  controllers: [HealthController],
  providers: [{ provide: APP_GUARD, useClass: CsrfGuard }],
})
export class AppModule {}
