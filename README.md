# Situpay

**Construction progress billing & financial operations** untuk kontraktor utama menengah di Indonesia — *billing certification & receivables control plane*.

> Database menyimpan fakta kontrak, pengukuran, dan keputusan. Billing Engine murni menghitung konsekuensi tagihan. Dokumen terbit adalah snapshot immutable; koreksi lewat revisi dan adjustment, bukan edit.

## Status

**Perancangan v0.1 selesai (draft, 2026-12-28). Implementasi belum dimulai.**  
Dokumen produk, domain, arsitektur, dan backlog Jira (project STP) disiapkan sebelum kode. Semua metrik hasil di dokumen masih `TBD`.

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
