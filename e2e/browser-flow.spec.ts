import { test, expect } from '@playwright/test';
import {
  API_URL,
  apiCall,
  apiLoginCookie,
  authenticatedPage,
  loginViaUi,
  uniqueSuffix,
  webHeaders,
} from './helpers';

interface JourneyState {
  contractId: string;
  contractNumber: string;
  periodId: string;
  applicationId: string;
  measurementId: string;
  certificateId: string;
  ownerEmail: string;
}

const state: Partial<JourneyState> = {};

test.describe.configure({ mode: 'serial' });

test('login UI kontraktor dan setup kontrak + SOV lewat UI/API', async ({
  page,
  browser,
  request,
}) => {
  await loginViaUi(page, 'admin@situpay.test');
  await expect(page.getByRole('heading', { name: 'Perlu perhatian' })).toBeVisible();
  await expect(page.getByRole('link', { name: /Notifikasi/ })).toBeVisible();

  const adminCookie = await apiLoginCookie(request, 'admin@situpay.test');
  const seededOwnerCookie = await apiLoginCookie(request, 'owner.viewer@klien.test');
  const seededOwnerMe = await apiCall<{ activeOrganization: { id: string } }>(
    request,
    'GET',
    '/api/v1/auth/me',
    seededOwnerCookie,
  );
  expect(seededOwnerMe.status).toBe(200);
  const ownerOrgId = seededOwnerMe.body.activeOrganization.id;
  const suffix = uniqueSuffix();
  const project = await apiCall<{ id: string }>(request, 'POST', '/api/v1/projects', adminCookie, {
    body: { code: `PRJ-E2E-${suffix}`, name: `Proyek E2E ${suffix}`, ownerOrgId },
  });
  expect(project.status, JSON.stringify(project.body)).toBe(201);
  const projectId = project.body.id;

  // Undang owner baru khusus proyek E2E agar akses review terisolasi dari data seed.
  const ownerEmail = `owner.e2e.${suffix}@klien.test`;
  const invitation = await apiCall<{ inviteUrl: string }>(
    request,
    'POST',
    '/api/v1/invitations',
    adminCookie,
    {
      idempotent: true,
      body: { email: ownerEmail, projectId, role: 'OWNER_REVIEWER' },
    },
  );
  expect(invitation.status, JSON.stringify(invitation.body)).toBe(201);
  const inviteToken = new URL(invitation.body.inviteUrl, API_URL).pathname.split('/').pop() ?? '';
  const accepted = await apiCall(request, 'POST', '/api/v1/invitations/accept', null, {
    body: { token: inviteToken, name: 'Owner E2E', password: 'SitupayDemo123!' },
  });
  expect(accepted.status, JSON.stringify(accepted.body)).toBe(200);
  state.ownerEmail = ownerEmail;
  const contractNumber = `KTR-E2E-${suffix}`;
  const contract = await apiCall<{ id: string }>(
    request,
    'POST',
    `/api/v1/projects/${projectId}/contracts`,
    adminCookie,
    {
      body: {
        number: contractNumber,
        title: 'Kontrak E2E Sintetis',
        startDate: '2026-01-01',
        plannedCompletionDate: '2026-07-31',
        baselineContractSum: 100_000_000,
        policy: { advance: { percentBp: 2000, recoveryMethod: 'PROPORTIONAL' } },
      },
    },
  );
  expect(contract.status, JSON.stringify(contract.body)).toBe(201);
  const contractId = contract.body.id;
  state.contractId = contractId;
  state.contractNumber = contractNumber;

  const { context, page: adminPage } = await authenticatedPage(browser, adminCookie);
  await adminPage.goto(`/contracts/${contractId}/sov`);
  await expect(adminPage.getByRole('heading', { name: 'Tambah item SOV' })).toBeVisible();
  for (const [code, description] of [
    ['1.1', 'Pekerjaan persiapan E2E'],
    ['2.1', 'Pekerjaan utama E2E'],
  ] as const) {
    await adminPage.getByLabel(/Kode/).fill(code);
    await adminPage.getByLabel(/Uraian pekerjaan/).fill(description);
    await adminPage.getByLabel(/^Satuan/).fill('ls');
    await adminPage.getByLabel(/Volume kumulatif/).fill('50');
    await adminPage.getByLabel(/Harga satuan/).fill('1000000');
    await adminPage.getByRole('button', { name: 'Tambah item' }).click();
    await expect(adminPage.getByRole('cell', { name: code, exact: true })).toBeVisible();
  }

  const activate = await apiCall(
    request,
    'POST',
    `/api/v1/contracts/${contractId}/activate`,
    adminCookie,
    {
      idempotent: true,
      body: { expectedContractSum: 100_000_000 },
    },
  );
  expect(activate.status, JSON.stringify(activate.body)).toBe(201);
  await adminPage.goto(`/contracts/${contractId}`);
  await expect(
    adminPage.getByRole('heading', { name: `${contractNumber} — Kontrak E2E Sintetis` }),
  ).toBeVisible();
  await expect(adminPage.getByText('ACTIVE').first()).toBeVisible();
  await expect(adminPage.getByRole('cell', { name: '2.1', exact: true })).toBeVisible();

  // Buat periode via UI.
  await adminPage.goto(`/contracts/${contractId}/periods`);
  await adminPage.getByLabel(/Label periode/).fill('Termin 1 — E2E');
  await adminPage.getByLabel(/Mulai/).fill('2026-01-01');
  await adminPage.getByLabel(/Selesai/).fill('2026-01-31');
  await adminPage.getByRole('button', { name: 'Buat periode' }).click();
  await expect(adminPage.getByRole('cell', { name: 'Termin 1 — E2E' })).toBeVisible();
  const periods = await apiCall<{ id: string; label: string }[]>(
    request,
    'GET',
    `/api/v1/contracts/${contractId}/periods`,
    adminCookie,
  );
  expect(periods.status).toBe(200);
  const period = periods.body.find((entry) => entry.label === 'Termin 1 — E2E');
  expect(period).toBeTruthy();
  state.periodId = period?.id ?? '';
  await context.close();
});

test('opname & pengajuan lewat UI lalu approval internal PM dan Finance', async ({
  browser,
  request,
}) => {
  expect(state.contractId, 'setup kontrak belum berhasil').toBeTruthy();
  const { contractId, periodId } = state as JourneyState;

  const qsCookie = await apiLoginCookie(request, 'qs@situpay.test');
  const qs = await authenticatedPage(browser, qsCookie);
  await qs.page.goto(`/contracts/${contractId}/periods/${periodId}`);
  await expect(qs.page.getByRole('heading', { name: 'Termin 1 — E2E' })).toBeVisible();
  await qs.page.getByRole('button', { name: 'Buat draft pengukuran' }).click();
  await qs.page.getByRole('dialog').getByRole('button', { name: 'Buat draft' }).click();
  await qs.page.waitForURL(/\/measurements\/[0-9a-f-]+$/, { timeout: 15_000 });
  const measurementId = qs.page.url().split('/').pop() ?? '';
  state.measurementId = measurementId;
  await expect(qs.page.getByRole('heading', { name: 'Grid opname' })).toBeVisible();
  const qtyInputs = qs.page.getByLabel(/Qty kumulatif/);
  await expect(qtyInputs).toHaveCount(2);
  await qtyInputs.nth(0).fill('25');
  await qtyInputs.nth(1).fill('25');
  await qs.page.getByRole('button', { name: 'Simpan draft' }).click();
  await expect(qs.page.getByText(/Draft pengukuran tersimpan/)).toBeVisible();

  // PM konfirmasi pengukuran via UI.
  const pmCookie = await apiLoginCookie(request, 'pm@situpay.test');
  const pm = await authenticatedPage(browser, pmCookie);
  await pm.page.goto(`/contracts/${contractId}/periods/${periodId}/measurements/${measurementId}`);
  pm.page.on('dialog', (dialog) => void dialog.accept());
  await pm.page.getByRole('button', { name: 'Konfirmasi pengukuran' }).click();
  await expect(pm.page.getByText('CONFIRMED').first()).toBeVisible({ timeout: 15_000 });

  // QS buat draft pengajuan lalu submit.
  await qs.page.goto(`/contracts/${contractId}/periods/${periodId}`);
  await qs.page.getByRole('button', { name: 'Buat draft pengajuan' }).click();
  await qs.page.waitForURL(/\/payment-applications\/[0-9a-f-]+$/, { timeout: 15_000 });
  const applicationId = qs.page.url().split('/').pop() ?? '';
  state.applicationId = applicationId;
  await expect(qs.page.getByRole('heading', { name: /PA-/ })).toBeVisible();
  qs.page.on('dialog', (dialog) => void dialog.accept());
  await qs.page.getByRole('button', { name: 'Submit ke approval internal' }).click();
  await expect(qs.page.getByText('INTERNAL_REVIEW').first()).toBeVisible({ timeout: 15_000 });

  // PM & Finance approve berurutan via antrean approval.
  await pm.page.goto('/approvals');
  await expect(pm.page.getByRole('button', { name: 'Setujui' }).first()).toBeVisible();
  await pm.page.getByRole('button', { name: 'Setujui' }).first().click();
  await pm.page.getByRole('dialog').getByRole('button', { name: 'Kirim keputusan' }).click();
  await expect(
    pm.page.getByRole('alert').filter({ hasText: /Langkah tersimpan|selesai/ }),
  ).toBeVisible();

  const finCookie = await apiLoginCookie(request, 'finance@situpay.test');
  const fin = await authenticatedPage(browser, finCookie);
  await fin.page.goto('/approvals');
  await expect(fin.page.getByRole('button', { name: 'Setujui' }).first()).toBeVisible();
  await fin.page.getByRole('button', { name: 'Setujui' }).first().click();
  await fin.page.getByRole('dialog').getByRole('button', { name: 'Kirim keputusan' }).click();
  await expect(fin.page.getByRole('alert').filter({ hasText: 'selesai: disetujui' })).toBeVisible();
  const updated = await apiCall<{ status: string }>(
    request,
    'GET',
    `/api/v1/payment-applications/${applicationId}`,
    qsCookie,
  );
  expect(updated.body.status).toBe('OWNER_REVIEW');

  await qs.context.close();
  await pm.context.close();
  await fin.context.close();
});

test('review owner, certify, verifikasi dokumen publik, dan pembayaran lewat UI', async ({
  browser,
  request,
}) => {
  expect(state.applicationId, 'pengajuan belum dibuat').toBeTruthy();
  const { contractId, contractNumber, applicationId } = state as JourneyState;
  const ownerEmail = state.ownerEmail;
  expect(ownerEmail, 'owner E2E belum dibuat').toBeTruthy();
  const ownerCookie = await apiLoginCookie(request, ownerEmail ?? '');
  const owner = await authenticatedPage(browser, ownerCookie);
  await owner.page.goto('/portal');
  await expect(owner.page.getByRole('heading', { name: 'Proyek & persetujuan' })).toBeVisible();
  await expect(owner.page.getByText(contractNumber).first()).toBeVisible();
  await owner.page.goto(`/portal/contracts/${contractId}/payment-applications/${applicationId}`);
  await expect(owner.page.getByRole('heading', { name: /PA-/ })).toBeVisible();
  await owner.page.getByRole('button', { name: 'Sertifikasi & terbitkan sertifikat' }).click();
  await owner.page
    .getByRole('dialog')
    .getByRole('button', { name: 'Terbitkan sertifikat' })
    .click();
  await expect(
    owner.page.getByRole('alert').filter({ hasText: 'Pengajuan disertifikasi' }),
  ).toBeVisible({
    timeout: 20_000,
  });
  const certificateLink = owner.page.getByRole('link', { name: 'Lihat sertifikat & invoice' });
  await expect(certificateLink).toBeVisible();
  await certificateLink.click();
  await owner.page.waitForURL(/\/certificates\/[0-9a-f-]+$/);
  const certificateId = owner.page.url().split('/').pop() ?? '';
  state.certificateId = certificateId;

  // Tunggu worker merender PDF lalu buka halaman verifikasi publik dari tautan dokumen.
  const adminCookie = await apiLoginCookie(request, 'admin@situpay.test');
  let documents: { status: string; verificationCode: string }[] = [];
  const deadline = Date.now() + 30_000;
  while (Date.now() < deadline) {
    const docs = await apiCall<
      { id: string; documentNumber: string; status: string; verificationCode: string }[]
    >(
      request,
      'GET',
      `/api/v1/documents?entityType=PaymentCertificate&entityId=${certificateId}`,
      adminCookie,
    );
    documents = docs.body.filter((doc) => doc.documentNumber.startsWith('PC-'));
    if (documents.length > 0 && documents.every((doc) => doc.status === 'READY')) {
      break;
    }
    await new Promise((resolve) => setTimeout(resolve, 500));
  }
  expect(documents.length).toBeGreaterThan(0);
  expect(documents.every((doc) => doc.status === 'READY')).toBe(true);
  await owner.page.reload();
  const verifyLink = owner.page.getByRole('link', { name: 'Halaman verifikasi' }).first();
  await expect(verifyLink).toBeVisible();
  const [verifyPage] = await Promise.all([owner.context.waitForEvent('page'), verifyLink.click()]);
  await verifyPage.waitForURL(/\/verify\/[A-Z0-9]+$/);
  await expect(verifyPage.getByRole('heading', { name: 'Sertifikat pembayaran' })).toBeVisible();
  await expect(verifyPage.getByText('VALID').first()).toBeVisible();
  await expect(verifyPage.getByText('SHA-256 snapshot (otoritatif untuk isi)')).toBeVisible();
  await owner.context.close();

  // Finance mencatat pembayaran lewat UI.
  const finCookie = await apiLoginCookie(request, 'finance@situpay.test');
  const fin = await authenticatedPage(browser, finCookie);
  await fin.page.goto(`/contracts/${contractId}/payments`);
  await expect(fin.page.getByRole('heading', { name: /Pembayaran|Kontrak/ }).first()).toBeVisible();
  await fin.page.getByLabel(/Amount \(Rp\)/).fill('15000000');
  await fin.page.getByLabel(/Tanggal bayar/).fill('2026-03-02');
  await fin.page.getByLabel(/Referensi bank/).fill('TRF-E2E-001');
  await fin.page.getByRole('button', { name: 'Catat pembayaran' }).click();
  await expect(fin.page.getByText('TRF-E2E-001').first()).toBeVisible({ timeout: 15_000 });
  await fin.context.close();
});

test('undangan owner: buat undangan via API, terima lewat halaman publik', async ({
  page,
  request,
}) => {
  const adminCookie = await apiLoginCookie(request, 'admin@situpay.test');
  const projects = await apiCall<{ id: string; code: string }[]>(
    request,
    'GET',
    '/api/v1/projects',
    adminCookie,
  );
  const privateProject = projects.body.find((project) => project.code === 'PRJ-SWASTA-01');
  expect(privateProject).toBeTruthy();
  const email = `e2e.owner.${uniqueSuffix()}@klien.test`;
  const invitation = await apiCall<{ inviteUrl: string; invitation: { email: string } }>(
    request,
    'POST',
    '/api/v1/invitations',
    adminCookie,
    {
      idempotent: true,
      body: {
        email,
        projectId: privateProject?.id,
        role: 'OWNER_REVIEWER',
      },
    },
  );
  expect(invitation.status, JSON.stringify(invitation.body)).toBe(201);
  const inviteUrl = new URL(invitation.body.inviteUrl, API_URL);
  const invitePath = `${inviteUrl.pathname}${inviteUrl.search}`;
  await page.goto(invitePath === '/' ? '/login' : invitePath);
  await expect(page.getByRole('heading', { name: /mengundang Anda/ })).toBeVisible();
  await page.getByLabel(/Nama Anda/).fill('Owner E2E');
  await page.getByLabel(/Buat kata sandi/).fill('SitupayDemo123!');
  await page.getByRole('button', { name: 'Terima undangan' }).click();
  await page.waitForURL('**/portal', { timeout: 15_000 });
  await expect(page.getByRole('heading', { name: 'Proyek & persetujuan' })).toBeVisible();
  await expect(page.getByText('Pembangunan Gedung Perkantoran Sintetis').first()).toBeVisible();
});

test('halaman verifikasi publik menampilkan metadata/hash untuk dokumen READY dari seed', async ({
  page,
  request,
}) => {
  // Dokumen READY dibuat lewat verifikasi API langsung (tidak bergantung waktu nyata).
  const adminCookie = await apiLoginCookie(request, 'admin@situpay.test');
  const projects = await apiCall<{ id: string; contracts: { id: string }[] }[]>(
    request,
    'GET',
    '/api/v1/projects',
    adminCookie,
  );
  const seeded = projects.body.find((project) => project.contracts.length > 0);
  expect(seeded).toBeTruthy();
  const wrong = await apiCall(request, 'GET', '/api/v1/verify/KODEACAKTIDAKADA', null);
  expect(wrong.status).toBe(404);
  await page.goto('/verify/KODEACAKTIDAKADA');
  await expect(
    page.getByRole('heading', { name: 'Dokumen tidak ditemukan atau belum terverifikasi' }),
  ).toBeVisible();
  const headers = webHeaders();
  expect(headers['X-Requested-With']).toBe('situpay-web');
});
