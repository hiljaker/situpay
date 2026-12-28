#!/usr/bin/env node
/**
 * Smoke test read-only untuk API + web (lokal atau produksi).
 * Env:
 *   SMOKE_API_URL (default http://localhost:8080)
 *   SMOKE_WEB_URL (default http://localhost:3000)
 * Tidak melakukan mutasi data; aman dijalankan berulang di produksi.
 */
const API_URL = (process.env.SMOKE_API_URL ?? 'http://localhost:8080').replace(/\/+$/, '');
const WEB_URL = (process.env.SMOKE_WEB_URL ?? 'http://localhost:3000').replace(/\/+$/, '');
const DEMO_PASSWORD = 'SitupayDemo123!';

function assert(condition, message) {
  if (!condition) {
    throw new Error(message);
  }
}

function webHeaders() {
  return { Origin: WEB_URL, 'X-Requested-With': 'situpay-web', Accept: 'application/json' };
}

async function login(email) {
  const response = await fetch(`${API_URL}/api/v1/auth/login`, {
    method: 'POST',
    headers: { ...webHeaders(), 'Content-Type': 'application/json' },
    body: JSON.stringify({ email, password: DEMO_PASSWORD }),
  });
  assert(response.status === 200, `login ${email}: status ${response.status}`);
  const setCookie = response.headers.get('set-cookie') ?? '';
  assert(setCookie.includes('HttpOnly'), `login ${email}: cookie tanpa HttpOnly`);
  if (WEB_URL.startsWith('https://')) {
    assert(setCookie.includes('Secure'), `login ${email}: cookie tanpa Secure`);
    assert(setCookie.includes('SameSite=None'), `login ${email}: cookie tanpa SameSite=None`);
  }
  const match = /situpay_session=[^;]+/.exec(setCookie);
  assert(match, `login ${email}: cookie sesi tidak ditemukan`);
  return match[0];
}

async function api(cookie, path) {
  const response = await fetch(`${API_URL}${path}`, {
    headers: { ...webHeaders(), Cookie: cookie },
  });
  const text = await response.text();
  let body = null;
  try {
    body = JSON.parse(text);
  } catch {
    body = null;
  }
  return { status: response.status, body };
}

async function main() {
  const checks = {};

  const health = await fetch(`${API_URL}/healthz`);
  const healthBody = await health.json();
  assert(health.status === 200 && healthBody.status === 'ok', 'healthz gagal');
  checks.healthz = 'ok';

  const ready = await fetch(`${API_URL}/readyz`);
  const readyBody = await ready.json();
  assert(ready.status === 200 && readyBody.status === 'ok', 'readyz tidak siap');
  assert(readyBody.checks?.database === 'up', 'database tidak up');
  assert(['up', 'not_configured'].includes(readyBody.checks?.storage), 'storage tidak up');
  checks.readyz = readyBody.checks;

  const home = await fetch(`${WEB_URL}/`);
  const homeText = await home.text();
  assert(
    home.status === 200 && homeText.includes('Setiap termin punya jejak'),
    'beranda web gagal',
  );
  checks.webHome = home.status;

  const loginPage = await fetch(`${WEB_URL}/login`);
  assert(loginPage.status === 200, 'halaman login web gagal');
  checks.webLogin = loginPage.status;

  const adminCookie = await login('admin@situpay.test');
  const projects = await api(adminCookie, '/api/v1/projects');
  assert(projects.status === 200, 'GET /projects admin gagal');
  const projectCodes = (projects.body ?? []).map((project) => project.code);
  assert(projectCodes.includes('PRJ-SWASTA-01'), 'proyek seed tidak ditemukan');
  checks.adminProjects = projectCodes.length;

  const ownerCookie = await login('owner.reviewer@klien.test');
  const ownerProjects = await api(ownerCookie, '/api/v1/projects');
  assert(ownerProjects.status === 200, 'GET /projects owner gagal');
  assert((ownerProjects.body ?? []).length >= 1, 'owner tidak melihat proyek');
  const ownerNotifications = await api(ownerCookie, '/api/v1/notifications');
  assert(ownerNotifications.status === 200, 'GET /notifications owner gagal');
  checks.ownerProjects = ownerProjects.body.length;

  const invalidVerify = await fetch(`${API_URL}/api/v1/verify/KODEACAKTIDAKADA`);
  assert(invalidVerify.status === 404, 'verifikasi kode acak harus 404');
  checks.publicVerify = '404 untuk kode acak';

  console.log(JSON.stringify({ ok: true, apiUrl: API_URL, webUrl: WEB_URL, checks }, null, 2));
}

main().catch((error) => {
  console.error(`smoke FAILED: ${error instanceof Error ? error.message : String(error)}`);
  process.exit(1);
});
