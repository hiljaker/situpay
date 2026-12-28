# Runbook — Situpay v1

> Status: **terverifikasi (v1, 2026-12-28)** — deployment produksi sudah dijalankan dan di-smoke test; keterbatasan operasional dicatat di §11.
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
pnpm dev                                  # satu perintah: Docker + migrasi + seed + API + worker + web :3000
```

`pnpm dev` sekarang menjalankan seluruh aplikasi (Docker PostgreSQL + S3Mock, `prisma migrate deploy`,
seed demo idempotent, API + worker + web) dengan log ber-prefix. Pilih environment dengan:

```bash
pnpm dev --env local          # default: .env + .env.local
pnpm dev --env staging        # .env.staging (+ .env.staging.local)
pnpm dev --env-file .env.foo  # file env eksplisit
pnpm dev --list-envs          # daftar profil yang tersedia
```

Opsi: `--no-docker`, `--no-migrate`, `--no-seed`, `--migrate`, `--seed`, `--stop-docker`.
Env non-local (`staging`, dll.) tidak otomatis menjalankan Docker/migrasi/seed; minta eksplisit
dengan `--migrate`/`--seed` bila diperlukan. Nilai env dari shell menang atas nilai dari file.

Alternatif proses terpisah: `pnpm --filter @situpay/api dev`, `pnpm --filter @situpay/api dev:worker`, `pnpm --filter @situpay/web dev`.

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
| Smoke test API + web (read-only) | `SMOKE_API_URL=... SMOKE_WEB_URL=... pnpm smoke` |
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

## 6. Deploy produksi (terpasang)

URL produksi (2026-12-28):

| Komponen | Provider | URL / konfigurasi |
| --- | --- | --- |
| Web | Vercel | `https://situpay.vercel.app` (Root Directory `web`, include files outside root, `NEXT_PUBLIC_API_URL=https://situpayapi-production.up.railway.app`) |
| API | Railway `@situpay/api` | `https://situpayapi-production.up.railway.app` — Builder Dockerfile `api/Dockerfile`, healthcheck `/readyz`, port 8080 |
| Worker | Railway `situpay-worker` | tanpa public domain — image sama, Custom Start Command `node dist/worker.js` |
| Database | Neon PostgreSQL | pooled untuk runtime (`DATABASE_URL` + `&schema=public`), direct untuk migrasi |
| Dokumen | Cloudflare R2 | bucket privat `situpay-documents`, `S3_REGION=auto`, `S3_FORCE_PATH_STYLE=false` |

Langkah yang dijalankan:

1. **Neon**: buat database; jalankan migrasi dari laptop memakai **direct URL** (Prisma dipin 6.19.3; jangan pakai `npx prisma` karena akan mengunduh Prisma 7 yang menolak `url` di `schema.prisma`):
   ```bash
   DATABASE_URL="<NEON_DIRECT_URL>&schema=public" \
     pnpm --filter @situpay/api exec prisma migrate deploy
   DATABASE_URL="<NEON_DIRECT_URL>&schema=public" NODE_ENV=production \
     pnpm --filter @situpay/api seed   # sekali; idempotent; jangan seed:reset di production
   ```
2. **Cloudflare R2**: bucket privat `situpay-documents`; token Object Read & Write; endpoint `https://<account_id>.r2.cloudflarestorage.com`; bucket kosong terverifikasi via HeadBucket/ListObjects.
3. **Railway**: satu project, dua service dari repo `hiljaker/situpay` branch `main`:
   - Keduanya memakai **Builder Dockerfile** dengan Dockerfile Path `api/Dockerfile` (root directory kosong, Build Command kosong, pre-deploy step kosong, Config-as-code kosong).
   - `@situpay/api`: Custom Start Command `node dist/main.js`, Public Networking aktif (port 8080), Healthcheck `/readyz`.
   - `situpay-worker`: Custom Start Command `node dist/worker.js`, tanpa public domain, tanpa healthcheck HTTP.
   - Env (sama persis di kedua service): `NODE_ENV=production`, `PORT=8080`, `DATABASE_URL`, `SESSION_SECRET`, `SESSION_TTL_DAYS=7`, `COOKIE_SECURE=true`, `COOKIE_SAMESITE=none`, `LOG_LEVEL=info`, `WORKER_POLL_MS=1000`, `S3_ENDPOINT`, `S3_REGION=auto`, `S3_BUCKET`, `S3_ACCESS_KEY_ID`, `S3_SECRET_ACCESS_KEY`, `S3_FORCE_PATH_STYLE=false`, `WEB_ORIGINS=https://situpay.vercel.app`, `WEB_URL=https://situpay.vercel.app`.
   - Image Docker menginstal `openssl` + `ca-certificates` agar Prisma mendeteksi versi OpenSSL (menghilangkan warning `Prisma failed to detect the libssl/openssl version`).
4. **Vercel**: import repo, Root Directory `web`, aktifkan include source files outside root, Node 24.x, env `NEXT_PUBLIC_API_URL=https://situpayapi-production.up.railway.app`, deploy. Setelah domain didapat, update `WEB_ORIGINS` & `WEB_URL` di kedua service Railway lalu redeploy.
5. **Smoke test** (read-only):
   ```bash
   SMOKE_API_URL=https://situpayapi-production.up.railway.app \
   SMOKE_WEB_URL=https://situpay.vercel.app \
     pnpm smoke
   ```
   Hasil 2026-12-28: `ok: true` — `/healthz` ok, `/readyz` database up & storage up, web `/` & `/login` 200, login admin & owner demo berhasil (cookie HttpOnly/Secure/SameSite=None), proyek seed terlihat, verifikasi kode acak 404.
6. **Smoke alur dokumen di produksi** (2026-12-28): owner `owner.reviewer@klien.test` menyertifikasi `PA-KTR-SWASTA-01-3` → `PC-KTR-SWASTA-01-3` / `INV-KTR-SWASTA-01-3`; worker merender 2 dokumen hingga `READY`; unduh PDF via signed URL R2 (9.078 byte, `%PDF-`); SHA-256 PDF cocok dengan `pdf_sha256` verifikasi publik; `GET /api/v1/verify/{code}` & halaman `https://situpay.vercel.app/verify/{code}` 200. Smoke browser Playwright (admin dashboard, portal owner, halaman verifikasi) juga lulus.

Catatan cookie lintas domain: web di `*.vercel.app`, API di `*.up.railway.app` → `SameSite=None; Secure`; tanpa ini browser tidak mengirim cookie sesi. Jika memakai custom domain, perbarui `WEB_ORIGINS` & `WEB_URL` di kedua service Railway.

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

## 11. Keterbatasan operasional yang diketahui

- Rate limiter in-memory per instance API; jika API diskalakan >1 replika, butuh store bersama (Redis) atau rate limit di edge.
- Belum ada PostgreSQL RLS; isolasi tenant ditegakkan di service + test (`docs/18-security-report.md`).
- Prisma dipin 6.19.3; upgrade ke Prisma 7 membutuhkan `prisma.config.ts` + driver adapter (belum dilakukan). Selalu panggil `pnpm exec prisma`, jangan `npx prisma`.
- Layar web pembuatan proyek/kontrak draft belum ada.
- Worker berjalan 1 replika; aman untuk skala demo. Job queue berbasis tabel PostgreSQL; housekeeping job/idempotency lama belum otomatis.
- Belum ada runner E2E API terpisah (`test:e2e`); cakupan ada di integration test + Playwright.
- Pagination belum seragam pada semua list per kontrak; load test transisi approval/certify belum diukur terpisah (`docs/19-performance-report.md` §4).
- Bucket R2 privat; jangan tambahkan public access. Signed URL dokumen maksimum 300 detik.
