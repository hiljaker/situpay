# Situpay — Dokumentasi

Situpay adalah **construction progress billing & financial operations** untuk kontraktor utama menengah: *billing certification & receivables control plane* yang deterministik, dapat diaudit, dan melibatkan owner sebagai pihak kedua.

> **Database menyimpan fakta kontrak, pengukuran, dan keputusan. Billing Engine murni menghitung konsekuensi tagihan. Dokumen terbit adalah snapshot immutable; koreksi lewat revisi dan adjustment, bukan edit.**

> **Status keseluruhan:** implementasi v1 selesai (Sprint 1–11, 2026-12-28) dan terverifikasi; hasil terukur ada di `17-case-study.md`, `18-security-report.md`, `19-performance-report.md`, dan `15-acceptance.md`. Live: web `https://situpay.vercel.app`, API `https://situpayapi-production.up.railway.app`.

## Urutan baca

1. [Project brief](00-project-brief.md)
2. [Glossary](01-glossary.md)
3. [Domain 02 — Kontrak, SOV, kebijakan](02-domain-kontrak-sov.md)
4. [Domain 03 — Periode & pengukuran progres](03-domain-progress-valuasi.md)
5. [Domain 04 — Pengajuan, sertifikasi, billing engine](04-domain-billing-sertifikasi.md)
6. [Domain 05 — DP, retensi, pembayaran, piutang](05-domain-dp-retensi-pembayaran.md)
7. [Domain 06 — Akses, approval, dokumen, portal owner](06-domain-approval-dokumen-portal.md)
8. [Decision log](07-decision-log.md)
9. [BRD](08-brd.md) · [PRD](09-prd.md) · [SRS](10-srs.md)
10. [Arsitektur](11-architecture.md) · [Data model](12-data-model.md) · [API](13-api.md)
11. [Test strategy](14-test-strategy.md) · [Acceptance](15-acceptance.md) · [Runbook](16-runbook.md)
12. [Case study](17-case-study.md) · [Security report](18-security-report.md) · [Performance report](19-performance-report.md) · [ADR](adr/) · [Referensi](99-references.md)

## Status dokumen

| File | Isi | Status |
| --- | --- | --- |
| `00-project-brief.md` | Masalah, tujuan, scope, non-goals, kriteria sukses | draft |
| `01-glossary.md` | Istilah domain & representasi angka | draft |
| `02-domain-kontrak-sov.md` | Proyek, kontrak, versi, SOV, policy, preset, addendum | draft |
| `03-domain-progress-valuasi.md` | Periode termin, pengukuran kumulatif, earned, underbilling | draft |
| `04-domain-billing-sertifikasi.md` | Pengajuan, revisi, sertifikasi, engine, pajak, sertifikat | draft |
| `05-domain-dp-retensi-pembayaran.md` | Ledger DP/retensi, PHO/FHO, pembayaran, alokasi, aging | draft |
| `06-domain-approval-dokumen-portal.md` | Role, approval, dokumen berversi, portal owner, audit | draft |
| `07-decision-log.md` | Keputusan domain & trade-off | draft |
| `08-brd.md` | Business requirements & risiko | draft |
| `09-prd.md` | Persona, journey, halaman, PRD-ID | draft |
| `10-srs.md` | Requirement sistem, security, performa, deploy | draft |
| `11-architecture.md` | Modular monolith NestJS + worker + Next.js | draft |
| `12-data-model.md` | ERD, tabel, constraint, invariant | draft |
| `13-api.md` | Konvensi & daftar endpoint + error code | draft |
| `14-test-strategy.md` | Golden cases, property, integrasi, E2E, CI gates | draft |
| `15-acceptance.md` | Traceability & skenario acceptance | terverifikasi v1 |
| `16-runbook.md` | Lokal, deploy produksi, rollback, insiden, keterbatasan | terverifikasi v1 |
| `17-case-study.md` | Case study dengan hasil terukur & pembelajaran | final v1 |
| `18-security-report.md` | Bukti & hasil security test suite | terverifikasi Sprint 11 |
| `19-performance-report.md` | Hasil benchmark engine/PDF, load test, bundle web | terverifikasi Sprint 11 |
| `99-references.md` | Sumber regulasi, standar, kompetitor, teknis | draft |
| `adr/` | Keputusan teknis (0001–0013) | accepted |

## Aturan dokumen

1. Istilah domain hanya didefinisikan di `01-glossary.md`.
2. Keputusan produk/domain di `07-decision-log.md`; keputusan teknis di `adr/`.
3. BRD/PRD/SRS merujuk domain dan keputusan, bukan menyalin; setiap requirement punya ID dan dapat dilacak ke test/acceptance.
4. Semua data & angka contoh bersifat sintetis; tarif/regulasi adalah data per 2026-12-28 dan bukan nasihat hukum/pajak.
5. Dokumen tidak boleh menyatakan fitur sudah ada sebelum kode dan test membuktikannya; case study hanya memuat hasil terukur.
6. Perubahan scope/fitur memerlukan entri baru di decision log.

## Konteks proyek

- Nama produk: **Situpay** — tagline "Setiap termin punya jejak."; maskot tupai.
- Kategori: construction progress billing & financial operations (billing certification & receivables control plane).
- Pengguna: kontraktor utama menengah (Admin, QS, PM, Finance AR) + owner proyek (Owner Reviewer/Viewer) di organisasi terpisah.
- Mata uang v1: IDR, integer rupiah; persentase basis poin.
- Stack: NestJS + TypeScript + PostgreSQL (Prisma) + worker; Next.js 16 + MUI + TanStack Query + RHF/Zod; Vercel + Railway + Neon + Cloudflare R2.
- Tujuan: proyek portofolio full stack dengan bukti engineering terukur, bukan produk komersial.

## Backlog

Backlog implementasi ada di Jira project **STP** (board 4): Epic per milestone, Story dengan acceptance criteria + story point. Status backlog dibuat setelah dokumen v0.1 ini disepakati.
