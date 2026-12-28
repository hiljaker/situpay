# ADR-0011 — Deployment (Vercel + Railway + Neon + R2) dan background job

- Status: accepted
- Date: 2026-12-28
- Deciders: owner, implementation agent

## Context

- Owner memilih deploy **Vercel (web) + Railway (API) + Neon (PostgreSQL)** dan lokal untuk test.
- Dibutuhkan juga object storage untuk PDF (ADR-0006) dan proses async (render dokumen, email).
- Proyek sebelumnya memakai Render; Railway dipilih untuk API + worker.
- Tidak ingin menambah broker (Redis/RabbitMQ) untuk portofolio.

## Decision

- **Web**: Vercel (Next.js).
- **API & worker**: Railway, dua service dari repo yang sama (Dockerfile `api/`), command berbeda (`start:prod`, `start:worker:prod`); health check `/readyz`; minimal 1 worker.
- **Database**: Neon PostgreSQL; connection pooled untuk runtime, direct untuk `prisma migrate deploy` (release command/deploy step, bukan otomatis di request).
- **Object storage**: Cloudflare R2 (S3 API) di produksi; `adobe/s3mock` lokal via Docker Compose; bucket privat + signed URL.
- **Background jobs**: tabel `jobs` PostgreSQL + worker NestJS standalone; klaim `FOR UPDATE SKIP LOCKED`; retry backoff; job type v1: `DOCUMENT_RENDER`, `EMAIL_SEND`. Tidak ada Redis/RabbitMQ.
- **Email**: adapter Resend opsional; jika tidak dikonfigurasi, tautan undangan dicatat di log dev dan aksi tidak gagal.
- **Domain lintas situs**: cookie `SameSite=None; Secure`, CORS/CSRF allowlist `WEB_ORIGINS`; `NEXT_PUBLIC_API_URL` di web.
- Lokal: Docker Compose PostgreSQL + S3Mock; API/worker/web dijalankan host (atau compose).
- Migrasi forward-only di produksi; rollback aplikasi = redeploy sebelumnya; backup mengandalkan Neon PITR.

## Consequences

Positif:

- Sesuai pilihan owner & biaya ramah untuk portofolio.
- Worker terpisah menjaga transaksi API cepat; image sama mengurangi duplikasi.
- Neon branching membantu test/preview DB; R2 murah untuk objek kecil.

Negatif / risiko:

- Job queue DB kurang efisien dibanding broker; perlu housekeeping & monitoring queue depth.
- Railway/Neon/R2 adalah tiga layanan tambahan yang harus dikonfigurasi; env & cookie lintas domain rawan salah.
- Cold start Neon/Railway dapat memengaruhi latensi demo; dokumentasikan di runbook.

## Alternatif

- **Render (seperti proyek sebelumnya)**: valid, tetapi owner memilih Railway.
- **VPS tunggal (Docker Compose + Caddy)**: murah & sederhana, tetapi tidak memanfaatkan free-tier terkelola dan kurang menunjukkan deployment modern.
- **Vercel serverless untuk API**: tidak cocok untuk worker/long-running job & koneksi DB persisten.
- **BullMQ + Redis di Railway**: lebih kaya, tetapi menambah biaya/kompleksitas tanpa kebutuhan mendesak.

## Referensi

- [Architecture §11](../11-architecture.md), [Runbook](../16-runbook.md), [SRS §8](../10-srs.md).
