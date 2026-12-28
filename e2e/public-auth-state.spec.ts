import { expect, test } from '@playwright/test';
import { apiLoginCookie, authenticatedPage } from './helpers';

test('halaman publik menampilkan aksi sesuai status autentikasi', async ({
  browser,
  page,
  request,
}) => {
  await page.goto('/', { waitUntil: 'networkidle' });
  await expect(page.getByRole('link', { name: 'Buat akun kontraktor' }).first()).toBeVisible();
  await expect(page.getByRole('link', { name: 'Buka dasbor' })).toHaveCount(0);

  const adminCookie = await apiLoginCookie(request, 'admin@situpay.test');
  const admin = await authenticatedPage(browser, adminCookie);
  await admin.page.goto('/', { waitUntil: 'networkidle' });
  await expect(admin.page.getByRole('link', { name: 'Buka dasbor' }).first()).toBeVisible();
  await expect(admin.page.getByRole('link', { name: 'Buat akun kontraktor' })).toHaveCount(0);
  await expect(admin.page.getByRole('link', { name: 'Masuk ke aplikasi' })).toHaveCount(0);
  await expect(admin.page.getByRole('link', { name: 'Masuk', exact: true })).toHaveCount(0);
  await admin.page.goto('/verify/KODEACAKTIDAKADA', { waitUntil: 'networkidle' });
  await expect(admin.page.getByRole('link', { name: 'Buka dasbor' })).toBeVisible();
  await admin.context.close();

  const ownerCookie = await apiLoginCookie(request, 'owner.viewer@klien.test');
  const owner = await authenticatedPage(browser, ownerCookie);
  await owner.page.goto('/', { waitUntil: 'networkidle' });
  await expect(owner.page.getByRole('link', { name: 'Buka portal owner' }).first()).toBeVisible();
  await expect(owner.page.getByRole('link', { name: 'Buat akun kontraktor' })).toHaveCount(0);
  await owner.context.close();
});
