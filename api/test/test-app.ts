import type { NestExpressApplication } from '@nestjs/platform-express';
import { Test } from '@nestjs/testing';
import { AppModule } from '../src/app.module';
import { configureApp } from '../src/app.setup';
import { PrismaService } from '../src/platform/prisma/prisma.service';

export const WEB_HEADERS = {
  Origin: 'http://localhost:3000',
  'X-Requested-With': 'situpay-web',
} as const;

export async function createTestApp(): Promise<{
  app: NestExpressApplication;
  prisma: PrismaService;
}> {
  const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
  const app = moduleRef.createNestApplication<NestExpressApplication>();
  configureApp(app);
  await app.init();
  const prisma = app.get(PrismaService);
  return { app, prisma };
}

export async function resetDatabase(prisma: PrismaService): Promise<void> {
  await prisma.$executeRawUnsafe(
    'TRUNCATE notifications, audit_events, idempotency_keys, jobs, documents, policy_presets, approval_steps, approval_requests, payment_allocations, payments, retention_ledger_entries, handover_events, application_adjustments, application_lines, certificate_lines, payment_certificates, tax_rule_sets, payment_application_revisions, payment_applications, progress_measurement_lines, progress_measurements, billing_periods, change_order_lines, change_orders, number_sequences, advance_ledger_entries, sov_imports, sov_items, contract_versions, contracts, project_owner_access, invitations, projects, memberships, sessions, users, organizations RESTART IDENTITY CASCADE',
  );
}

export function extractSessionCookie(setCookie: string | string[] | undefined): string {
  const cookies = Array.isArray(setCookie) ? setCookie : setCookie ? [setCookie] : [];
  const session = cookies.find((cookie) => cookie.startsWith('situpay_session='));
  if (!session) {
    throw new Error(`situpay_session cookie not found in: ${JSON.stringify(setCookie)}`);
  }
  return session.split(';')[0] ?? '';
}
