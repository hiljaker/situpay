#!/usr/bin/env node
/**
 * Load test dasar Situpay memakai autocannon.
 * Prasyarat: API hidup dengan database berisi seed deterministik (PRJ-SWASTA-01).
 * Env:
 *   LOAD_BASE_URL (default http://localhost:8080)
 *   LOAD_WEB_ORIGIN (default http://localhost:3000)
 *   LOAD_CONNECTIONS (default 50)
 *   LOAD_DURATION_SECONDS (default 60)
 */
import autocannon from 'autocannon';

const baseUrl = (process.env.LOAD_BASE_URL ?? 'http://localhost:8080').replace(/\/+$/, '');
const webOrigin = process.env.LOAD_WEB_ORIGIN ?? 'http://localhost:3000';
const connections = Number(process.env.LOAD_CONNECTIONS ?? 50);
const duration = Number(process.env.LOAD_DURATION_SECONDS ?? 60);
const demoPassword = 'SitupayDemo123!';

function webHeaders(extra = {}) {
  return {
    Origin: webOrigin,
    'X-Requested-With': 'situpay-web',
    Accept: 'application/json',
    ...extra,
  };
}

async function login(email) {
  const response = await fetch(`${baseUrl}/api/v1/auth/login`, {
    method: 'POST',
    headers: webHeaders({ 'Content-Type': 'application/json' }),
    body: JSON.stringify({ email, password: demoPassword }),
  });
  if (!response.ok) {
    throw new Error(`Login ${email} gagal: ${response.status} ${await response.text()}`);
  }
  const setCookie = response.headers.get('set-cookie') ?? '';
  const match = /situpay_session=[^;]+/.exec(setCookie);
  if (!match) {
    throw new Error('Cookie sesi tidak ditemukan');
  }
  return match[0];
}

async function getJson(cookie, path) {
  const response = await fetch(`${baseUrl}${path}`, {
    headers: { Accept: 'application/json', Cookie: cookie },
  });
  if (!response.ok) {
    throw new Error(`GET ${path} gagal: ${response.status} ${await response.text()}`);
  }
  return response.json();
}

function summarize(result) {
  return {
    durationSeconds: duration,
    connections,
    requestsTotal: result.requests.total,
    requestsPerSecondAvg: Number(result.requests.average.toFixed(1)),
    latencyMs: {
      average: Number(result.latency.average.toFixed(1)),
      p50: result.latency.p50,
      p90: result.latency.p90,
      p99: result.latency.p99,
      max: result.latency.max,
    },
    throughputBytesPerSecondAvg: Math.round(result.throughput.average),
    non2xx: result.non2xx,
    errors: result.errors,
    timeouts: result.timeouts,
    resets: result.resets,
  };
}

async function runReadScenario({ contractId, certificateId, cookies }) {
  const request = (path, cookie) => ({
    method: 'GET',
    path,
    headers: { Accept: 'application/json', Cookie: cookie },
  });
  const requests = [
    request(`/api/v1/contracts/${contractId}/billing-summary`, cookies.finance),
    request(`/api/v1/contracts/${contractId}/payment-applications`, cookies.qs),
    request(`/api/v1/certificates/${certificateId}`, cookies.owner),
    request(`/api/v1/contracts/${contractId}/receivables?asOf=2026-12-28`, cookies.finance),
    request('/api/v1/portal/activity', cookies.owner),
    request('/api/v1/projects', cookies.admin),
  ];
  const instance = autocannon({
    url: baseUrl,
    connections,
    duration,
    pipelining: 1,
    requests,
  });
  const result = await instance;
  return summarize(result);
}

async function runWriteScenario({ contractId, cookies }) {
  const body = JSON.stringify({
    title: 'Load test addendum',
    reason: 'Load test sintetis',
    lines: [
      {
        sovCode: 'LOAD-1',
        description: 'Tambahan load test',
        measurementMode: 'WEIGHT',
        unit: 'ls',
        amount: 1_000_000,
        sortOrder: 0,
      },
    ],
  });
  const instance = autocannon({
    url: `${baseUrl}/api/v1/contracts/${contractId}/change-orders`,
    method: 'POST',
    connections,
    duration,
    pipelining: 1,
    headers: webHeaders({
      Cookie: cookies.pm,
      'Content-Type': 'application/json',
      'Content-Length': String(Buffer.byteLength(body)),
    }),
    body,
  });
  const result = await instance;
  return summarize(result);
}

async function main() {
  const [admin, qs, pm, finance, owner] = await Promise.all([
    login('admin@situpay.test'),
    login('qs@situpay.test'),
    login('pm@situpay.test'),
    login('finance@situpay.test'),
    login('owner.reviewer@klien.test'),
  ]);
  const cookies = { admin, qs, pm, finance, owner };
  const projects = await getJson(admin, '/api/v1/projects');
  const privateProject = projects.find((project) => project.code === 'PRJ-SWASTA-01');
  const contractId = privateProject?.contracts?.[0]?.id;
  if (!contractId) {
    throw new Error('Kontrak PRJ-SWASTA-01 tidak ditemukan; jalankan seed terlebih dahulu');
  }
  const certificates = await getJson(owner, `/api/v1/contracts/${contractId}/certificates`);
  const certificateId = certificates[0]?.id;
  if (!certificateId) {
    throw new Error('Sertifikat seed tidak ditemukan');
  }

  const reads = await runReadScenario({ contractId, certificateId, cookies });
  const writes = await runWriteScenario({ contractId, cookies });
  const report = {
    timestamp: new Date().toISOString(),
    node: process.version,
    platform: `${process.platform}-${process.arch}`,
    baseUrl,
    targets: {
      readP95Ms: 300,
      writeP95Ms: 500,
      maxErrors: 0,
      max5xx: 0,
    },
    readScenario: {
      endpoints: [
        'GET /contracts/{id}/billing-summary',
        'GET /contracts/{id}/payment-applications',
        'GET /certificates/{id}',
        'GET /contracts/{id}/receivables',
        'GET /portal/activity',
        'GET /projects',
      ],
      ...reads,
    },
    writeScenario: {
      endpoint: 'POST /contracts/{id}/change-orders (draft addendum)',
      ...writes,
    },
  };
  console.log(JSON.stringify(report, null, 2));
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
