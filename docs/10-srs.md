# SRS — System Requirements Specification

> Status: draft (v0.1, 2026-12-28)
> Audience: implementation agent, reviewer
> Depends on: 08-brd, 09-prd, 02–06 domain
> Feeds: 11-architecture, 12-data-model, 13-api, 14-test-strategy

Dokumen ini melengkapi PRD dengan requirement tingkat sistem yang dapat diuji. Requirement fungsional domain tetap merujuk ke `02–06` dan `09-prd.md`.

## 1. Asumsi dan dependensi sistem

- Runtime API/worker: Node.js 24 LTS, TypeScript strict, NestJS (versi stabil saat implementasi), Prisma ORM, PostgreSQL 16+ (Neon di produksi).
- Web: Next.js 16 App Router, React 19, TypeScript strict, MUI 9, TanStack Query 5, React Hook Form + Zod.
- Object storage: S3-compatible (Cloudflare R2 produksi; `adobe/s3mock` lokal).
- Tidak ada Redis/RabbitMQ di v1: job memakai tabel PostgreSQL (`jobs`) dan worker proses terpisah dari codebase yang sama.
- Semua tanggal bisnis memakai zona GMT+7; timestamp disimpan UTC.

## 2. Functional system requirements

| ID | Requirement |
| --- | --- |
| SRS-FN-01 | API REST ber-versi di `/api/v1`; request/response JSON; error memakai envelope konsisten `{ error: { code, message, details?, requestId } }`. |
| SRS-FN-02 | Tanggal bisnis dikirim/diterima sebagai `YYYY-MM-DD`; timestamp sebagai ISO-8601 UTC; nominal uang sebagai integer rupiah (JSON number dalam safe integer range); persentase sebagai basis poin integer; `quantity`/`unit_rate` sebagai string desimal. |
| SRS-FN-03 | Autentikasi memakai session cookie `situpay_session` (HttpOnly; `SameSite=Lax` lokal, `None` + `Secure` produksi lintas domain); token sesi opaque 256-bit, hanya hash SHA-256 yang disimpan; rotasi token saat login; Argon2id untuk kata sandi (parameter dikonfigurasi, minimal rekomendasi OWASP). |
| SRS-FN-04 | Otorisasi berbasis role membership pada organisasi aktif + kepemilikan proyek; khusus owner wajib memiliki `project_owner_access` untuk proyek; guard dijalankan sebelum handler; resource tenant lain atau tanpa akses → 404. |
| SRS-FN-05 | Aksi mutasi yang mengubah state keuangan/approval wajib `Idempotency-Key`, minimal pada: aktivasi & penutupan kontrak, submit pengajuan, keputusan approval, keputusan owner, submit/keputusan addendum, tutup periode, konfirmasi pengukuran, catat/alokasi/void/reversal pembayaran, penerbitan sertifikat, penerbitan release retensi, pembuatan & keputusan event PHO/FHO. Endpoint lain yang ditandai `[Idem]` di dokumen 13 juga wajib. Semantik: key disimpan per `user_id + method + path`; payload hash berbeda → `409 IDEMPOTENCY_KEY_REUSED`; key sama → respons tersimpan dikembalikan; kedaluwarsa 24 jam. |
| SRS-FN-06 | Transisi state domain berjalan dalam transaksi database dengan row lock pada entitas induk (`FOR UPDATE`) dan unique constraint pendukung; kegagalan aturan → rollback penuh. Tidak ada efek samping eksternal di dalam transaksi (upload storage/email lewat job setelah commit). |
| SRS-FN-07 | Validasi input di boundary memakai DTO + schema (class-validator / Zod) dan divalidasi ulang sebagai invariant domain di service/engine; error validasi memuat `details[].field` dan kode. |
| SRS-FN-08 | Dokumen dibuat lewat pola outbox: transaksi menyimpan snapshot + baris `documents` (`PENDING`) + `jobs` (`DOCUMENT_RENDER`); worker merender PDF, mengunggah ke object storage, mengisi hash/ukuran/status `READY`; retry maksimum 5 dengan backoff; gagal permanen → `FAILED` + notifikasi. |
| SRS-FN-09 | Worker adalah proses terpisah (`worker` entrypoint Nest standalone) yang mengklaim job dengan `FOR UPDATE SKIP LOCKED`, heartbeat/lock timeout, dan idempotensi per `job.id`. Aman dijalankan lebih dari satu instance. |
| SRS-FN-10 | Undangan: token acak 32 byte, disimpan sebagai hash, kedaluwarsa 7 hari, sekali pakai; endpoint preview token tidak membocorkan data selain nama org/proyek yang diundang. |
| SRS-FN-11 | Impor SOV CSV/XLSX: batas 5 MB / 5.000 baris, parser locale eksplisit per file, error per baris, commit atomik hanya bila 0 error, dedupe hash file per kontrak dalam 24 jam. |
| SRS-FN-12 | Kontrak API didokumentasikan OpenAPI 3.1 (`api/openapi.yaml`); client TypeScript web digenerate dari spesifikasi; CI memvalidasi lint OpenAPI dan coverage endpoint. |
| SRS-FN-13 | Endpoint publik verifikasi dokumen `GET /api/v1/verify/{code}` tidak butuh auth, rate-limited, hanya mengembalikan metadata & hash (dokumen 06 §5.4). |
| SRS-FN-14 | Notifikasi in-app dibuat dalam transaksi aksi terkait (atau job); email undangan/notifikasi lewat adapter Resend yang opsional (tidak menggagalkan aksi bila email gagal). |
| SRS-FN-15 | Logout mencabut sesi di DB; perubahan role/keanggotaan berlaku pada request berikutnya (sesi menyimpan referensi user, bukan salinan role). |
| SRS-FN-16 | Health check: `GET /healthz` (liveness), `GET /readyz` (DB + object storage), `GET /metrics` (Prometheus text) di luar prefix `/api/v1`, tanpa auth tetapi tidak membocorkan detail sensitif. |
| SRS-FN-17 | Migrasi database via Prisma Migrate; migrasi dijalankan sebagai release command/deploy step (bukan otomatis dalam request); seed demo deterministik tersedia. |
| SRS-FN-18 | Setiap respons mutasi menyertakan `requestId`; request id juga ada di log dan error envelope. |

## 3. Security requirements

| ID | Requirement |
| --- | --- |
| SRS-SEC-01 | Kata sandi di-hash Argon2id (memory ≥ 19 MiB, iterations ≥ 2, parallelism 1 sesuai OWASP minimum) dengan salt unik; tidak ada password di log/response. |
| SRS-SEC-02 | Cookie sesi HttpOnly, Secure (produksi), SameSite sesuai lingkungan; tidak ada token auth di localStorage. |
| SRS-SEC-03 | Proteksi CSRF: allowlist `Origin`/`Referer` untuk semua request mutasi lintas-origin + kewajiban header kustom (mis. `X-Requested-With`) dan SameSite cookie. |
| SRS-SEC-04 | Security headers (helmet): HSTS di produksi, `X-Content-Type-Options`, `Referrer-Policy`, CSP web via Next.js headers. |
| SRS-SEC-05 | Rate limit: login/registrasi/verifikasi publik/undangan (per IP + akun); respons 429 dengan `Retry-After`. |
| SRS-SEC-06 | Body limit default 1 MiB; upload impor 5 MiB; strict JSON parser; file upload divalidasi tipe & ukuran. |
| SRS-SEC-07 | Semua query tenant-scoped wajib melalui helper/repository yang memfilter `contractor_org_id`/`owner_org_id`, dan untuk owner ditambah syarat `project_owner_access(user_id, project_id)`; test IDOR lintas tenant untuk setiap resource. |
| SRS-SEC-08 | Secret (DB URL, session secret, S3/R2 credentials, Resend key) hanya dari environment/secret manager; `.env.example` tanpa nilai rahasia; gitleaks di CI. |
| SRS-SEC-09 | Log tidak memuat kata sandi, token, cookie, isi file, atau PII sensitif; payload finansial pada audit disimpan seperlunya (nomor, nominal, id). |
| SRS-SEC-10 | Dependensi diaudit (lockfile, `npm audit`/OSV scanner) dan `gitleaks`; temuan high/critical memblokir rilis. |
| SRS-SEC-11 | Signed URL unduhan dokumen berumur ≤ 5 menit; endpoint download memeriksa otorisasi sebelum memberikan URL/stream. |
| SRS-SEC-12 | Verifikasi publik memakai kode ≥ 60 bit entropi, rate-limited, tidak membocorkan nominal atau daftar item. |

## 4. Performance and scalability requirements

| ID | Requirement |
| --- | --- |
| SRS-PERF-01 | Engine billing menghitung 5.000 item SOV dalam < 50 ms (fungsi murni, benchmark lokal) tanpa alokasi berlebihan. |
| SRS-PERF-02 | Endpoint baca utama (detail proyek, pengajuan, sertifikat, receivables) p95 ≤ 300 ms pada dataset demo/load test lokal dengan 5.000 item SOV dan 50 pengajuan. |
| SRS-PERF-03 | Aksi transisi (submit, approve, certify, payment allocation) p95 ≤ 500 ms di lokal tanpa render PDF; render PDF berjalan async di worker. |
| SRS-PERF-04 | Render PDF 1 dokumen (≤ 500 baris) ≤ 2 detik di worker lokal; ukuran file wajar (≤ 2 MB). |
| SRS-PERF-05 | Semua daftar memakai pagination cursor/limit; tidak ada endpoint tanpa batas; query list memakai index yang relevan. |
| SRS-PERF-06 | Load test dasar (mis. 50 VU, 60 detik) terhadap endpoint baca & satu alur tulis harus lulus tanpa error 5xx dan melaporkan p95 sesuai target. |

## 5. Observability

| ID | Requirement |
| --- | --- |
| SRS-OBS-01 | Structured logging JSON (pino/nestjs-pino) dengan `requestId`, `userId`, `orgId`, `route`, status, durasi; tanpa PII. |
| SRS-OBS-02 | `/metrics` Prometheus: HTTP histogram, error counter, job queue depth/age, document render failures, certificate issued counter. |
| SRS-OBS-03 | Error tak tertangani dilaporkan ke log dengan stack (server-side) tanpa membocorkan ke client; exception filter global menghasilkan envelope konsisten. |
| SRS-OBS-04 | OpenTelemetry exporter opsional (disabled default) untuk HTTP/Prisma; tidak wajib untuk menjalankan aplikasi. |

## 6. Data requirements

| ID | Requirement |
| --- | --- |
| SRS-DATA-01 | PostgreSQL 16+; migration via Prisma Migrate; tidak ada DDL manual di produksi. |
| SRS-DATA-02 | Uang `BIGINT` rupiah; persentase integer basis poin; qty/rate `NUMERIC`; tidak ada kolom float untuk nilai finansial. |
| SRS-DATA-03 | Entitas finansial dan dokumen yang sudah aktif/terbit tidak dihapus (tanpa hard/soft delete); koreksi lewat status/reversal/versi; audit event trigger menolak UPDATE/DELETE. Draft yang belum final (kontrak `DRAFT`, item SOV draft, adjustment draft, pengajuan `DRAFT`/`CANCELLED`) boleh diubah/dihapus sesuai aturan domain. |
| SRS-DATA-04 | `audit_events` terpisah dari log aplikasi; retensi minimal selama umur proyek demo. |
| SRS-DATA-05 | Seed demo deterministik (ID dan angka tetap) dapat dijalankan ulang pada database bersih; data sintetis tanpa PII nyata. |
| SRS-DATA-06 | Backup/restore: Neon point-in-time recovery (produksi) dan prosedur dump lokal terdokumentasi di runbook. |
| SRS-DATA-07 | Semua tabel tenant-owned membawa `organization_id` atau dapat ditelusuri ke kontrak pemilik untuk enforcement & audit. |

## 7. Interface & frontend requirements

| ID | Requirement |
| --- | --- |
| SRS-UI-01 | Web Next.js App Router dengan route group publik, kontraktor, owner; proteksi rute berdasarkan sesi & role (UI) dan API (otoritatif). |
| SRS-UI-02 | Data server memakai TanStack Query; form memakai RHF + Zod dengan skema selaras kontrak API; tidak ada perhitungan engine di client (kecuali kalkulator denda sederhana yang ditandai). |
| SRS-UI-03 | Bahasa Indonesia; format angka `id-ID`; nominal rata kanan dengan `font-variant-numeric: tabular-nums`; tanggal `dd MMM yyyy`. |
| SRS-UI-04 | Aksesibilitas target WCAG 2.1 AA: kontras, keyboard, focus ring, label kontrol, error terkait field, `aria-live` untuk status; axe 0 critical/serious di rute utama. |
| SRS-UI-05 | Responsif: tabel lebar dapat di-scroll horizontal; aksi utama tetap dapat diakses di mobile (≥ 44px target sentuh). |
| SRS-UI-06 | Loading/empty/error state eksplisit; error API ditampilkan dengan pesan yang bisa ditindaklanjuti (memakai `code`/`message`). |
| SRS-UI-07 | Bundle: first-load JS halaman utama wajar (target ≤ 400 kB gzip untuk rute non-landing); tidak ada library tanggal/angka berat yang tidak perlu. |
| SRS-UI-08 | Halaman verifikasi publik & undangan dapat diakses tanpa login dan tidak memuat aset internal. |

## 8. Deployment and operations

| ID | Requirement |
| --- | --- |
| SRS-DEP-01 | Lingkungan: local (Docker Compose: PostgreSQL + S3Mock), test (DB test terpisah), production (Vercel web, Railway API+worker, Neon Postgres, Cloudflare R2). |
| SRS-DEP-02 | API & worker memakai image/build yang sama dengan command berbeda; konfigurasi 12-factor via env; env divalidasi saat startup (gagal cepat bila tidak lengkap). |
| SRS-DEP-03 | Domain terpisah web↔API: cookie `SameSite=None; Secure`, CORS allowlist origin web, CSRF Origin allowlist. |
| SRS-DEP-04 | Deploy tidak bergantung pada langkah manual tersembunyi; runbook memuat urutan migrasi, seed, verifikasi health, rollback aplikasi. |
| SRS-DEP-05 | CI (GitHub Actions): install, typecheck, lint, unit, integrasi DB, build API+web, test web, OpenAPI lint, security scan; status wajib hijau sebelum merge. |

## 9. Maintainability & traceability

| ID | Requirement |
| --- | --- |
| SRS-MNT-01 | Engine billing & policy berada di paket domain tanpa import NestJS/Prisma; dapat diuji unit murni. |
| SRS-MNT-02 | Semua error domain memakai kode stabil yang terdaftar di dokumen 13; test memverifikasi kode, bukan hanya status HTTP. |
| SRS-MNT-03 | Setiap ID requirement PRD/SRS/domain dirujuk minimal satu test atau item acceptance (`15-acceptance.md`). |
| SRS-MNT-04 | Kontrak API bersifat contract-first: `api/openapi.yaml` adalah sumber kebenaran yang di-review; client/tipe web digenerate darinya dan tidak ditulis manual; perubahan kontrak memicu regenerasi & review diff. |

## 10. Batasan yang diketahui

- Perhitungan pajak & retensi adalah model yang dapat dikonfigurasi; bukan nasihat pajak dan tidak menjamin kepatuhan otomatis.
- Job queue berbasis PostgreSQL cukup untuk skala portofolio; untuk skala besar dapat dipindah ke broker khusus (ADR mencatat trade-off).
- Tidak ada multi-region/HA di v1; mengandalkan layanan terkelola.
