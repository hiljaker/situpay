# Situpay

**Construction progress billing & financial operations** untuk kontraktor utama menengah di Indonesia — *billing certification & receivables control plane*.

> Database menyimpan fakta kontrak, pengukuran, dan keputusan. Billing Engine murni menghitung konsekuensi tagihan. Dokumen terbit adalah snapshot immutable; koreksi lewat revisi dan adjustment, bukan edit.

## Status

Selesai & terverifikasi (v1, 2026-12-28) — 11 sprint di Jira **STP**:

- **Live demo**: web [situpay.vercel.app](https://situpay.vercel.app) · API [situpayapi-production.up.railway.app](https://situpayapi-production.up.railway.app) (`/healthz`, `/readyz`)
- **Deploy**: Vercel (web) + Railway (API & worker, Docker `api/Dockerfile`) + Neon PostgreSQL + Cloudflare R2 (dokumen privat, signed URL ≤ 5 menit)
- **Bukti**: `docs/17-case-study.md` (hasil terukur), `docs/18-security-report.md`, `docs/19-performance-report.md`, `docs/15-acceptance.md`
- **Hasil utama**: unit API 60 + web 25 lulus; integration 40 suite / 120 test lulus; Playwright + axe 7 test lulus (0 critical/serious); engine 5.000 item p95 1,3 ms; PDF 500 baris p95 69 ms; load test 50 koneksi × 60 s 0 error (baca p99 187 ms, tulis p99 450 ms); smoke produksi certify → worker → R2 → verifikasi publik lulus.

## Menjalankan lokal

Prasyarat: Node.js 24+, pnpm 10+, Docker Desktop.

```bash
cp .env.example .env
pnpm install
docker compose up -d postgres s3mock   # PostgreSQL :54320 dan S3Mock :9010 (port dapat diubah di .env)
pnpm --filter @situpay/api prisma:generate
pnpm --filter @situpay/api prisma:migrate
pnpm --filter @situpay/api seed         # data demo deterministik (sintetis)
pnpm dev                                # satu perintah: Docker + migrasi + seed + API + worker + web
```

### Satu perintah untuk seluruh aplikasi + pilih env

`pnpm dev` menjalankan seluruh stack: `docker compose up` (PostgreSQL + S3Mock), migrasi Prisma,
seed demo (idempotent), lalu **API :8080 + worker + web :3000** dengan log ber-prefix `[api]`,
`[worker]`, `[web]`. Pilih environment lewat flag `--env <nama>` atau file env:

```bash
pnpm dev                      # env local (default): .env + .env.local
pnpm dev --env local
pnpm dev --env staging        # baca .env.staging (+ .env.staging.local)
pnpm dev --env-file .env.foo  # file env tertentu
pnpm dev --list-envs          # daftar profil env yang tersedia
```

Opsi: `--no-docker`, `--no-migrate`, `--no-seed`, `--migrate`, `--seed`, `--stop-docker`.
Untuk env selain `local`, Docker/migrasi/seed tidak dijalankan otomatis (gunakan flag bila perlu);
nilai env dari shell tetap menimpa nilai dari file `.env.*`.

### Data demo (sintetis)

Seed demo membuat 1 organisasi kontraktor, 2 organisasi owner, proyek swasta & pemerintah
masing-masing dengan SOV, periode, pengukuran, pengajuan, sertifikat, pembayaran, dan event PHO.
ID, nomor, dan angka bersifat tetap (deterministik) dan seluruh data sintetis memakai domain `.test`.

```bash
pnpm --filter @situpay/api seed         # idempotent: dilewati bila data demo sudah ada
pnpm --filter @situpay/api seed:reset   # kosongkan seluruh tabel lalu seed ulang (ditolak di production)
```

Semua akun demo memakai kata sandi `SitupayDemo123!` — hanya untuk data sintetis, jangan dipakai di produksi.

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

Perintah verifikasi:

```bash
pnpm format:check && pnpm lint && pnpm typecheck
pnpm test:unit                          # unit API (Jest, 60 test) + test web (Vitest, 25 test)
pnpm test:integration                   # butuh PostgreSQL test (Docker) — 40 suite / 120 test
pnpm test:security                      # suite keamanan (IDOR, CSRF, rate limit, sesi, verifikasi publik)
pnpm test:browser                       # Playwright E2E + axe (butuh API, worker, web hidup + DB ter-seed)
pnpm openapi:lint                       # validasi api/openapi.yaml + cek cakupan operasi
pnpm benchmark                          # benchmark engine 5.000 item & PDF 500 baris
pnpm test:load                          # load test autocannon (API hidup + seed; env LOAD_BASE_URL/LOAD_WEB_ORIGIN)
pnpm --filter @situpay/web build && pnpm measure:bundle
pnpm smoke                              # smoke read-only API + web (env SMOKE_API_URL/SMOKE_WEB_URL)
pnpm build
```

CI (`.github/workflows/ci.yml`) menjalankan empat job: **quality** (format, lint, typecheck, unit, OpenAPI, build), **integration** (PostgreSQL service + Prisma migrate deploy + Jest integration), **browser** (PostgreSQL + seed + API + worker + web + Playwright/axe), dan **security** (gitleaks + `pnpm audit --audit-level high`).

Catatan operasional: Prisma dipin **6.19.3** — selalu panggil CLI lewat `pnpm --filter @situpay/api exec prisma ...`, jangan `npx prisma` (Prisma 7 menolak `url` di `schema.prisma`). Migrasi Neon memakai direct URL; `seed:reset` ditolak saat `NODE_ENV=production`.

## Cakupan v1

- Kontrak & SOV/BOQ berversi (harga satuan + lump-sum berbobot, impor CSV/XLSX), kebijakan kontrak policy-driven (preset Swasta & Pemerintah), addendum dengan cap variasi.
- Periode termin & pengukuran progres kumulatif; payment application berversi; approval internal PM → Finance (four-eyes); **sertifikasi owner lintas tenant** per item.
- Billing engine deterministik: DP recovery proporsional/FIDIC, retensi berplafon, adjustment, PPN/PPh berversi, net payable, guard anti-overbilling.
- Ledger DP & retensi append-only, pelepasan retensi lewat PHO/FHO, pembayaran & alokasi, AR aging, laporan ringkasan/underbilling + CSV, dashboard exception-first.
- Dokumen immutable (snapshot + SHA-256 + QR verifikasi publik), PDF async via worker ke object storage, revisi dokumen berversi.
- Portal owner (ringkasan, antrean review, aktivitas owner-safe), notifikasi in-app + email Resend opsional, audit trail append-only, seed demo deterministik.

Keterbatasan yang diketahui ada di `docs/17-case-study.md` §8 dan `docs/16-runbook.md` §11.

## Stack

| Lapisan | Teknologi |
| --- | --- |
| API & worker | NestJS + TypeScript + Prisma + PostgreSQL |
| Web | Next.js 16 App Router + TypeScript + MUI + TanStack Query + React Hook Form + Zod |
| Deploy | Vercel (web) + Railway (API, worker) + Neon (PostgreSQL) + Cloudflare R2 (dokumen) |
| Lokal | Docker Compose (PostgreSQL + S3Mock) |

## Dokumentasi

Mulai dari [`docs/README.md`](docs/README.md).

- [Project brief](docs/00-project-brief.md) · [Glossary](docs/01-glossary.md)
- Domain: [Kontrak & SOV](docs/02-domain-kontrak-sov.md) · [Progres & periode](docs/03-domain-progress-valuasi.md) · [Billing & sertifikasi](docs/04-domain-billing-sertifikasi.md) · [DP, retensi, pembayaran](docs/05-domain-dp-retensi-pembayaran.md) · [Akses, dokumen, portal](docs/06-domain-approval-dokumen-portal.md)
- [Decision log](docs/07-decision-log.md) · [BRD](docs/08-brd.md) · [PRD](docs/09-prd.md) · [SRS](docs/10-srs.md)
- [Arsitektur](docs/11-architecture.md) · [Data model](docs/12-data-model.md) · [API](docs/13-api.md)
- [Test strategy](docs/14-test-strategy.md) · [Acceptance](docs/15-acceptance.md) · [Runbook](docs/16-runbook.md) · [Case study](docs/17-case-study.md) · [Security report](docs/18-security-report.md) · [Performance report](docs/19-performance-report.md) · [Referensi](docs/99-references.md) · [ADR](docs/adr/)

## Backlog

Jira project **STP** — *Situpay - Construction Progress Billing & Financial Ops* (board `STP board`): Epic per milestone, Story dengan acceptance criteria & story point.
