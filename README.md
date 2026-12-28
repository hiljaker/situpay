# Situpay

**Construction progress billing & financial operations** untuk kontraktor utama menengah di Indonesia — *billing certification & receivables control plane*.

> Database menyimpan fakta kontrak, pengukuran, dan keputusan. Billing Engine murni menghitung konsekuensi tagihan. Dokumen terbit adalah snapshot immutable; koreksi lewat revisi dan adjustment, bukan edit.

## Status

Perancangan v0.1 selesai (2026-12-28). Implementasi berjalan per sprint di Jira **STP**:

- **Sprint 1 — Fondasi, Auth & Akses** (sedang dikerjakan): monorepo NestJS 11 + Next.js 16, Docker Compose (PostgreSQL 16 + S3Mock), Prisma baseline, auth/session, organisasi/RBAC, undangan owner, OpenAPI, CI.
- Sprint 2–11 masih di backlog.

Metrik hasil di `docs/17-case-study.md` tetap `TBD` sampai diukur.

## Menjalankan lokal

Prasyarat: Node.js 24+, pnpm 10+, Docker Desktop.

```bash
cp .env.example .env
pnpm install
docker compose up -d postgres s3mock   # PostgreSQL :54320 dan S3Mock :9010 (port dapat diubah di .env)
pnpm --filter @situpay/api prisma:generate
pnpm --filter @situpay/api prisma:migrate
pnpm --filter @situpay/api seed         # data demo deterministik (sintetis)
pnpm dev                                # API :8080 + web :3000
```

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
pnpm test:unit                          # unit API + test web (Vitest)
pnpm test:integration                   # butuh PostgreSQL test (Docker) — membuat/migrasi DB situpay_test
pnpm openapi:lint                       # validasi api/openapi.yaml + cek cakupan operasi
pnpm build
```

CI (`.github/workflows/ci.yml`) menjalankan tiga job: **quality** (format, lint, typecheck, unit, OpenAPI, build), **integration** (PostgreSQL service + Prisma migrate deploy + Jest integration), dan **security** (gitleaks + `pnpm audit --audit-level high`).

## Yang akan dibangun (v1)

- Kontrak & SOV/BOQ berversi (harga satuan + lump-sum berbobot, impor CSV/XLSX), kebijakan kontrak policy-driven (preset Swasta & Pemerintah), addendum dengan cap variasi.
- Periode termin & pengukuran progres kumulatif; payment application berversi; approval internal PM → Finance (four-eyes); **sertifikasi owner lintas tenant** per item.
- Billing engine deterministik: DP recovery proporsional/FIDIC, retensi berplafon, adjustment, PPN/PPh berversi, net payable, guard anti-overbilling.
- Ledger DP & retensi append-only, pelepasan retensi lewat PHO/FHO, pembayaran & alokasi, AR aging.
- Dokumen immutable (snapshot + SHA-256 + QR verifikasi publik), PDF async via worker.
- Audit trail append-only, notifikasi in-app, seed demo deterministik.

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
- [Test strategy](docs/14-test-strategy.md) · [Acceptance](docs/15-acceptance.md) · [Runbook](docs/16-runbook.md) · [Case study](docs/17-case-study.md) · [Referensi](docs/99-references.md) · [ADR](docs/adr/)

## Backlog

Jira project **STP** — *Situpay - Construction Progress Billing & Financial Ops* (board `STP board`): Epic per milestone, Story dengan acceptance criteria & story point.
