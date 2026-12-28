import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Browser, type Page } from '@playwright/test';
import { apiCall, apiLoginCookie, authenticatedPage } from './helpers';

interface ViolationSummary {
  id: string;
  impact: string | null;
  help: string;
  nodes: number;
}

async function scan(page: Page, route: string): Promise<ViolationSummary[]> {
  await page.goto(route, { waitUntil: 'domcontentloaded' });
  await page.waitForLoadState('networkidle');
  const result = await new AxeBuilder({ page })
    .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
    .analyze();
  return result.violations
    .filter((violation) => violation.impact === 'critical' || violation.impact === 'serious')
    .map((violation) => ({
      id: violation.id,
      impact: violation.impact,
      help: violation.help,
      nodes: violation.nodes.length,
    }));
}

async function routeFixtures(request: Parameters<typeof apiCall>[0]) {
  const adminCookie = await apiLoginCookie(request, 'admin@situpay.test');
  const ownerCookie = await apiLoginCookie(request, 'owner.reviewer@klien.test');
  const projects = await apiCall<{ id: string; contracts: { id: string }[] }[]>(
    request,
    'GET',
    '/api/v1/projects',
    adminCookie,
  );
  const privateProject = projects.body.find((project) =>
    project.contracts.some((contract) => contract.id.length > 0),
  );
  // Proyek pertama milik admin bisa berupa proyek E2E; cari kontrak seeded via owner.
  const ownerProjects = await apiCall<{ id: string; contracts: { id: string }[] }[]>(
    request,
    'GET',
    '/api/v1/projects',
    ownerCookie,
  );
  const seededProject = ownerProjects.body.find((project) =>
    project.contracts.some((contract) => contract.id.length > 0),
  );
  const contractId = seededProject?.contracts[0]?.id ?? privateProject?.contracts[0]?.id ?? '';
  return { adminCookie, ownerCookie, contractId };
}

async function scanRoutes(
  browser: Browser,
  viewport: { width: number; height: number },
  request: Parameters<typeof apiCall>[0],
) {
  const { adminCookie, ownerCookie, contractId } = await routeFixtures(request);
  expect(contractId).toBeTruthy();

  const publicContext = await browser.newContext({ viewport });
  const publicPage = await publicContext.newPage();
  const publicRoutes = ['/', '/login', '/register', '/verify/KODEACAKTIDAKADA'];
  const failures: { route: string; violations: ViolationSummary[] }[] = [];
  for (const route of publicRoutes) {
    const violations = await scan(publicPage, route);
    if (violations.length > 0) {
      failures.push({ route, violations });
    }
  }
  await publicContext.close();

  const admin = await authenticatedPage(browser, adminCookie, viewport);
  const adminRoutes = [
    '/dashboard',
    '/approvals',
    '/notifications',
    '/settings/users',
    `/contracts/${contractId}`,
    `/contracts/${contractId}/sov`,
    `/contracts/${contractId}/periods`,
    `/contracts/${contractId}/payment-applications`,
    `/contracts/${contractId}/certificates`,
    `/contracts/${contractId}/payments`,
    `/contracts/${contractId}/handover-events`,
  ];
  for (const route of adminRoutes) {
    const violations = await scan(admin.page, route);
    if (violations.length > 0) {
      failures.push({ route, violations });
    }
  }
  await admin.context.close();

  const owner = await authenticatedPage(browser, ownerCookie, viewport);
  const ownerRoutes = [
    '/portal',
    `/portal/contracts/${contractId}`,
    `/portal/contracts/${contractId}/payment-applications`,
    `/portal/contracts/${contractId}/change-orders`,
    `/portal/contracts/${contractId}/certificates`,
    `/portal/contracts/${contractId}/handover-events`,
    '/portal/notifications',
  ];
  for (const route of ownerRoutes) {
    const violations = await scan(owner.page, route);
    if (violations.length > 0) {
      failures.push({ route, violations });
    }
  }
  await owner.context.close();

  expect(failures, JSON.stringify(failures, null, 2)).toEqual([]);
}

test('axe scan rute utama desktop: 0 pelanggaran critical/serious', async ({
  browser,
  request,
}) => {
  test.setTimeout(180_000);
  await scanRoutes(browser, { width: 1280, height: 900 }, request);
});

test('axe scan rute utama mobile: 0 pelanggaran critical/serious', async ({ browser, request }) => {
  test.setTimeout(180_000);
  await scanRoutes(browser, { width: 390, height: 844 }, request);
});
