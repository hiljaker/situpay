# Runbook — Situpay v1

> Status: draft (v0.1, 2026-12-28) — **rencana operasional; belum diuji karena implementasi belum ada.**
> Audience: owner/operator, implementation agent
> Depends on: 10-srs, 11-architecture

## 1. Prasyarat

- Node.js 24 LTS, pnpm 10+
- Docker + Docker Compose (PostgreSQL 16 + S3Mock lokal)
- Git, `make`, `curl`, `jq`
- Tool keamanan: `gitleaks`; audit via `npm audit`/OSV
- Akun deploy (produksi): Vercel, Railway, Neon, Cloudflare R2, Resend (opsional)

## 2. Struktur repositori target

```text
api/        NestJS API + worker (TypeScript, Prisma, PostgreSQL)
web/        Next.js 16 App Router + MUI + TanStack Query
docs/       dokumen 00–17, ADR, referensi
scripts/    seed demo, E2E API, load test, smoke deploy
Makefile    wrapper perintah (dev, verify, test-*, openapi-lint, security)
```

## 3. Environment variable

Salin `.env.example` → `.env`. Variabel utama:

| Variabel | Contoh | Catatan |
| --- | --- | --- |
| `DATABASE_URL` | `postgres://situpay:situpay@localhost:5432/situpay?schema=public` | runtime (Neon pooled di produksi) |
| `DIRECT_DATABASE_URL` | sama/localhost | migrasi (Neon direct) |
| `SESSION_SECRET` | string acak ≥ 32 byte | jangan commit |
| `WEB_ORIGINS` | `http://localhost:3000` | allowlist CORS & CSRF; produksi: URL Vercel |
| `WEB_URL` | `http://localhost:3000` | tautan verifikasi/undangan |
| `COOKIE_SECURE` | `false` lokal, `true` produksi | |
| `COOKIE_SAMESITE` | `lax` lokal, `none` produksi | lintas domain Vercel↔Railway |
| `S3_ENDPOINT` | `http://localhost:9000` | R2: `https://<account>.r2.cloudflarestorage.com` |
| `S3_BUCKET` | `situpay-documents` | |
| `S3_ACCESS_KEY_ID`, `S3_SECRET_ACCESS_KEY` | dummy lokal / R2 token | jangan commit |
| `S3_FORCE_PATH_STYLE` | `true` lokal, `false` R2 | |
| `RESEND_API_KEY`, `MAIL_FROM` | opsional | jika kosong email di-skip & tautan undangan dicatat di log dev |
| `NEXT_PUBLIC_API_URL` | `http://localhost:8080` | web |

Validasi env dilakukan saat startup; aplikasi gagal cepat bila variabel wajib hilang.

## 4. Pengembangan lokal

```bash
cp .env.example .env
docker compose up -d postgres s3mock
pnpm install
pnpm --filter @situpay/api prisma:migrate
pnpm --filter @situpay/api seed          # data demo deterministik (idempotent)
# atau: pnpm --filter @situpay/api seed:reset  # kosongkan semua tabel lalu seed ulang (ditolak di production)
pnpm dev                                  # API :8080 + worker + web :3000
```

Alternatif terpisah: `pnpm --filter @situpay/api dev`, `pnpm --filter @situpay/api dev:worker`, `pnpm --filter @situpay/web dev`.

Health lokal:

```bash
curl -s localhost:8080/healthz
curl -s localhost:8080/readyz | jq
curl -s localhost:8080/metrics | head
```

Akun demo (sintetis, dari seed; reset dengan `pnpm --filter @situpay/api seed:reset`):

| Email | Role | Organisasi |
| --- | --- | --- |
| `admin@situpay.test` | Contractor Admin | PT Situpay Konstruksi (sintetis) |
| `qs@situpay.test` | QS Engineer | PT Situpay Konstruksi (sintetis) |
| `pm@situpay.test` | Project Manager | PT Situpay Konstruksi (sintetis) |
| `finance@situpay.test` | Finance AR | PT Situpay Konstruksi (sintetis) |
| `owner.reviewer@klien.test` | Owner Reviewer | PT Klien Swasta Nusantara (sintetis) |
| `owner.viewer@klien.test` | Owner Viewer | PT Klien Swasta Nusantara (sintetis) |
| `owner.reviewer@pemerintah.test` | Owner Reviewer | Kementerian Pekerjaan Sintetis |
| `owner.viewer@pemerintah.test` | Owner Viewer | Kementerian Pekerjaan Sintetis |

Kata sandi semua akun demo: `SitupayDemo123!` (hash Argon2id tetap di `api/prisma/seed.ts`; hanya untuk data sintetis, jangan dipakai di produksi). Seed deterministik berisi 1 org kontraktor, 2 org owner, proyek swasta (`PRJ-SWASTA-01`) & pemerintah (`PRJ-PEMERINTAH-01`), SOV 20 item untuk proyek swasta, periode/pengukuran/pengajuan/sertifikat/pembayaran, dan event PHO menunggu konfirmasi owner. `seed` idempotent (dilewati bila data demo sudah ada) dan menolak menimpa data non-demo; `seed:reset` menolak berjalan saat `NODE_ENV=production`.

## 5. Perintah pengujian & verifikasi

| Tujuan | Perintah (usulan) |
| --- | --- |
| Format, typecheck, lint | `pnpm format:check && pnpm typecheck && pnpm lint` |
| Unit domain + API | `pnpm test:unit` |
| Integrasi (butuh PostgreSQL test) | `make test-integration` |
| E2E API (butuh API + DB test hidup) | `make test-e2e` |
| Web unit/component | `pnpm test:web` |
| Security test suite (IDOR, CSRF, rate limit, sesi, verifikasi publik) | `pnpm test:security` (butuh PostgreSQL test termigrasi) |
| Browser E2E + axe (butuh API+worker+web hidup + DB ter-seed) | `pnpm test:browser` (lihat langkah di bawah) |
| OpenAPI lint & coverage | `make openapi-lint` |
| Security scan | `make security` (gitleaks, npm audit) |
| Benchmark engine & PDF | `pnpm benchmark` |
| Load test autocannon (API hidup + DB seed; mutasi draft addendum) | `LOAD_BASE_URL=... LOAD_WEB_ORIGIN=... pnpm test:load` |
| Ukur bundle web (setelah build) | `pnpm --filter @situpay/web build && pnpm measure:bundle` |
| Semua gate lokal | `make verify` |

Menjalankan browser E2E & axe lokal (contoh memakai DB `situpay_e2e` terpisah dan port 18080/13000):

```bash
# siapkan DB E2E + seed deterministik
DATABASE_URL='postgresql://situpay:situpay@localhost:54320/situpay_e2e?schema=public' \
  pnpm --filter @situpay/api prisma:migrate
DATABASE_URL='postgresql://situpay:situpay@localhost:54320/situpay_e2e?schema=public' \
  pnpm --filter @situpay/api seed:reset
# jalankan API, worker, web dengan env yang sama (DATABASE_URL, WEB_URL, WEB_ORIGINS, NEXT_PUBLIC_API_URL, PORT)
# lalu:
E2E_WEB_URL=http://localhost:13000 E2E_API_URL=http://localhost:18080 pnpm test:browser
```

Catatan: layar pembuatan proyek & kontrak draft belum tersedia di web; skenario browser membuat shell proyek/kontrak lewat API lalu menguji editor SOV, periode, opname, pengajuan, approval, review/certify owner, dokumen/verifikasi, pembayaran, dan penerimaan undangan lewat UI. CI menjalankan job `browser` dengan PostgreSQL service, seed deterministik, worker, API, dan web.

## 6. Deploy produksi

Urutan:

1. **Neon**: buat project & branch produksi; ambil `DATABASE_URL` (pooled) dan `DIRECT_DATABASE_URL` (direct). Jalankan `prisma migrate deploy` memakai direct URL pada release command Railway (atau manual pada rilis pertama).
2. **Cloudflare R2**: buat bucket privat `situpay-documents`; buat API token dengan izin object read/write; catat endpoint, access key, secret.
3. **Railway**: satu project, dua service dari repo yang sama:
   - `api`: Dockerfile `api/`, command HTTP (`start:prod`), port dari env, health check `/readyz`;
   - `worker`: image sama, command `start:worker:prod`; jalankan minimal 1 replika.
   - Set env bersama (`DATABASE_URL`, `DIRECT_DATABASE_URL`, `SESSION_SECRET`, `WEB_ORIGINS`, `S3_*`, `RESEND_*`, `COOKIE_SECURE=true`, `COOKIE_SAMESITE=none`).
4. **Vercel**: project `web/`; env `NEXT_PUBLIC_API_URL=https://<api>.up.railway.app`; deploy; catat URL produksi, lalu masukkan ke `WEB_ORIGINS`/`WEB_URL` di Railway dan redeploy API.
5. **Seed demo** (opsional di produksi): jalankan `seed` sekali (idempotent; tidak menimpa data non-demo); `seed:reset` hanya untuk lingkungan sintetis dan ditolak di production.
6. **Smoke test**: `/healthz`, `/readyz` 200; login demo; buat/muat proyek; verifikasi dokumen; Playwright smoke terhadap URL produksi.

Catatan cookie lintas domain: web di `*.vercel.app`, API di `*.up.railway.app` → `SameSite=None; Secure`; tanpa ini browser tidak mengirim cookie sesi. Jika memakai custom domain, perbarui `WEB_ORIGINS` & `WEB_URL`.

## 7. Rollback & migrasi

- Rollback aplikasi: redeploy deployment Railway/Vercel sebelumnya (build sebelumnya).
- Migrasi bersifat forward-only di produksi; tidak ada `migrate reset`. Sebelum migrasi berisiko, andalkan Neon PITR/branch.
- Jika migrasi gagal: hentikan deploy, periksa log release command, perbaiki migrasi, restore branch bila data rusak.
- Perubahan skema yang memutus kompatibilitas: rilis dua tahap (add column → deploy → backfill → drop di rilis berikutnya).

## 8. Insiden umum

| Gejala | Kemungkinan penyebab | Tindakan |
| --- | --- | --- |
| `/readyz` 503 | DB/Storage env salah atau Neon suspend | cek env, konektivitas, kredensial S3; cek log startup |
| Login sukses tapi sesi hilang | Cookie tidak terkirim lintas domain | cek `SameSite=None; Secure`, `WEB_ORIGINS`, `credentials: include`, HTTPS |
| Dokumen tetap `PENDING` | Worker mati / job gagal | cek service worker, tabel `jobs`, status `attempts/last_error`; restart worker; job retry |
| Dokumen `FAILED` | Bug render / storage error | cek log worker, perbaiki, retry job lewat skrip admin (idempotent) — jangan edit dokumen |
| 409 `APPLICATION_STALE`/`APPROVAL_STALE` | Data berubah (pengukuran/addendum/approval lain) | refresh halaman/revisi; ulangi aksi |
| 409 `PERIOD_CLOSE_BLOCKED` | Masih ada pengajuan aktif/draft/job | selesaikan/batalkan pengajuan; tunggu job selesai; coba lagi |
| Owner tidak melihat proyek | `owner_org_id` proyek salah, belum anggota org owner, atau belum punya `project_owner_access` (undangan belum diterima/dicabut) | perbaiki relasi proyek; cek membership & undangan; kirim/terima ulang undangan |
| `CONTRACT_CLOSE_BLOCKED` | Masih ada periode OPEN, pengajuan berjalan, FHO belum confirmed, atau saldo retensi > 0 | selesaikan penghambat; cek ringkasan proyek & daftar penghambat di respons |
| Rate limit 429 pada verifikasi/login | terlalu banyak request | tunggu `Retry-After`; cek sumber |
| Payload idempotency bentrok | key sama dipakai dengan payload berbeda | gunakan key baru; jangan reuse |

## 9. Observability & operasi rutin

- Log JSON: cari dengan `requestId`.
- `/metrics`: pantau error rate, latensi, job queue depth/umur, kegagalan render.
- Housekeeping: job `SUCCEEDED`/`FAILED` lama dan idempotency key kedaluwarsa dapat dibersihkan berkala (skrip/cron; belum ada di v1).
- Backup: Neon PITR; dump lokal `pg_dump` sesuai kebutuhan.

## 10. Referensi

- `10-srs.md` §8 (deployment), `11-architecture.md` §11.
- ADR deployment: `adr/0011-deployment-jobs.md`.
- Konfigurasi CI: `adr/0012-testing-quality-gates.md`.
