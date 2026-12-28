import { PrismaClient } from '@prisma/client';

describe('Prisma baseline & audit append-only', () => {
  const prisma = new PrismaClient();

  beforeAll(async () => {
    await prisma.$connect();
  });

  afterAll(async () => {
    await prisma.$executeRawUnsafe(
      'TRUNCATE audit_events, idempotency_keys, jobs, policy_presets, approval_steps, approval_requests, payment_allocations, payments, retention_ledger_entries, application_adjustments, application_lines, certificate_lines, payment_certificates, tax_rule_sets, payment_application_revisions, payment_applications, progress_measurement_lines, progress_measurements, billing_periods, change_order_lines, change_orders, advance_ledger_entries, sov_imports, sov_items, contract_versions, contracts, project_owner_access, invitations, projects, memberships, sessions, users, organizations RESTART IDENTITY CASCADE',
    );
    await prisma.$disconnect();
  });

  it('connects to the dedicated test database and persists a user', async () => {
    const email = `baseline-${Date.now()}@situpay.test`;
    const user = await prisma.user.create({
      data: { email, passwordHash: 'not-a-real-hash', name: 'Baseline User' },
    });

    expect(user.id).toBeDefined();
    expect(user.email).toBe(email);

    await prisma.user.delete({ where: { id: user.id } });
  });

  it('rejects UPDATE and DELETE on audit_events via database trigger', async () => {
    const event = await prisma.auditEvent.create({
      data: {
        entityType: 'TEST',
        entityId: 'audit-append-only',
        action: 'test.created',
        summary: 'Append-only test event',
      },
    });

    await expect(
      prisma.auditEvent.update({ where: { id: event.id }, data: { summary: 'mutated' } }),
    ).rejects.toThrow(/append-only/);

    await expect(prisma.auditEvent.delete({ where: { id: event.id } })).rejects.toThrow(
      /append-only/,
    );
  });
});
