# Architecture — Situpay v1

> Status: draft (v0.1, 2026-12-28)
> Depends on: 09-prd, 10-srs, 02–06 domain
> Feeds: 12-data-model, 13-api, ADR

## 1. Tujuan arsitektur

Sistem harus:

- benar secara finansial dan deterministik;
- aman lintas tenant (kontraktor ↔ owner);
- idempotent terhadap retry dan konkurensi;
- dapat diaudit (snapshot, hash, audit trail);
- cukup sederhana untuk proyek solo;
- menunjukkan kemampuan backend NestJS/TypeScript, database, async worker, object storage, dan frontend Next.js.

## 2. Gaya arsitektur

**Modular monolith NestJS + worker process** (codebase sama, entrypoint berbeda) + **Next.js web** + **PostgreSQL** + **object storage S3-compatible**.

- Satu API NestJS: HTTP, auth, domain services, transaksi.
- Satu worker NestJS standalone: merender dokumen PDF, mengunggah ke object storage, mengirim email opsional.
- Tidak ada microservices, tidak ada Redis/RabbitMQ di v1: antrean memakai tabel PostgreSQL `jobs` (`FOR UPDATE SKIP LOCKED`).
- Engine billing/policy adalah paket TypeScript murni tanpa ketergantungan NestJS/Prisma.

```mermaid
flowchart LR
  subgraph Client
    W[Next.js web<br/>Vercel]
    B[Browser]
  end
  subgraph Railway
    A[NestJS API]
    K[NestJS worker]
  end
  DB[(PostgreSQL<br/>Neon)]
  S3[(Object storage<br/>Cloudflare R2 / S3Mock)]
  M[Email adapter<br/>Resend opsional]
  B --> W --> A
  A --> DB
  K --> DB
  K --> S3
  K --> M
  A --> S3
```

Tidak ada akses browser langsung ke database/storage. Web memanggil API dengan session cookie.

## 3. Module boundary (API)

```text
apps/api/src/
├── main.ts                 # bootstrap HTTP
├── worker.ts               # bootstrap worker (standalone application context)
├── app.module.ts
├── platform/               # config, prisma, logging, metrics, crypto, storage adapter, mail adapter, jobs
├── modules/
│   ├── identity/           # auth, session, users, password
│   ├── organizations/      # org, membership, roles, invitations
│   ├── projects/           # project, owner org link
│   ├── contracts/          # contract, versions, SOV, policy, addendum, presets, import
│   ├── periods/            # billing period, progress measurement
│   ├── approvals/          # approval engine (request, steps, four-eyes)
│   ├── billing/            # payment application, certification, certificates, numbering
│   ├── ledgers/            # advance & retention ledgers, handover events, retention release
│   ├── payments/           # payments, allocations, receivables, aging, reports
│   ├── documents/          # snapshot, render jobs, verification, delivery
│   ├── notifications/      # in-app + email
│   ├── audit/              # audit events
│   └── settings/           # tax rule sets, policy presets
└── domain/                 # pure TypeScript, tanpa NestJS/Prisma
    ├── money/              # Money, BasisPoints, round_half_up, decimal helpers
    ├── policy/             # schema kebijakan, preset default, validasi
    ├── billing-engine/     # computeProgressCertificate, computeRetentionRelease
    ├── progress/           # earned value, validasi pengukuran
    └── tax/                # lookup rule set & formula PPN/PPh
```

Aturan dependency:

- `domain/*` hanya mengimpor `domain/*` dan library murni (decimal/helper). Tidak ada I/O, jam, env, random.
- Module NestJS boleh memanggil `domain/*`, tidak sebaliknya.
- Module lintas domain berkomunikasi lewat service publik/interface, bukan query ke tabel module lain secara langsung (kecuali read model laporan yang terdokumentasi).
- Controller hanya transport; service memegang use case & transaksi; Prisma dipakai di service/repository tipis (tidak ada abstraksi repository generik).

### 3.1 Approval engine

`approvals` module menyediakan `requestApproval(entityType, entityId, revisionNo, steps)` dan `decide(requestId, stepNo, userId, decision, comment)` yang dipanggil oleh `billing` (pengajuan) dan `contracts` (addendum). Domain service pemilik entitas mendaftarkan handler transisi saat request selesai (mis. aplikasi → `OWNER_REVIEW`, addendum → `OWNER_REVIEW`). Keputusan owner tetap di domain service masing-masing.

## 4. Alur utama

### 4.1 Submit pengajuan → approval internal

```mermaid
sequenceDiagram
  participant QS as QS/PM (web)
  participant API as NestJS API
  participant DB as PostgreSQL
  QS->>API: POST /payment-applications/:id/submit (Idempotency-Key)
  API->>DB: BEGIN; lock application; validasi status, stale, bounds
  API->>DB: buat approval_request + steps (PM, Finance); status INTERNAL_REVIEW
  API->>DB: audit_event; commit
  API-->>QS: 200 status INTERNAL_REVIEW
```

PM lalu Finance memutuskan lewat `POST /approvals/:id/steps/:stepNo/decision`. Setelah langkah terakhir:

- transaksi membuat snapshot dokumen pengajuan (`documents` PENDING, `jobs` DOCUMENT_RENDER), nomor `PA-...`;
- status pengajuan `OWNER_REVIEW`; notifikasi ke Owner Reviewer;
- setelah commit worker merender PDF & upload.

### 4.2 Sertifikasi owner → sertifikat & invoice

```mermaid
sequenceDiagram
  participant OR as Owner Reviewer (web)
  participant API as NestJS API
  participant ENG as Billing Engine (pure)
  participant DB as PostgreSQL
  participant WK as Worker
  participant S3 as Object storage
  OR->>API: POST /payment-applications/:id/owner-decision {CERTIFY, certifiedLines}
  API->>DB: BEGIN; lock application + contract; validasi OWNER_REVIEW, bounds
  API->>ENG: computeProgressCertificate(input)
  ENG-->>API: hasil + guard
  API->>DB: insert certificate (+lines), ledger DP/retensi, docs PENDING, jobs, audit; status CERTIFIED; commit
  API-->>OR: 200 certificate
  WK->>DB: klaim job DOCUMENT_RENDER (SKIP LOCKED)
  WK->>WK: render PDF dari snapshot + QR
  WK->>S3: PUT file
  WK->>DB: update document READY + pdf_sha256
```

Jika engine mengembalikan guard error, transaksi di-rollback dan client menerima `409` dengan kode (`INVOICE_DPP_NEGATIVE`, dll.); pengajuan tetap `OWNER_REVIEW`.

### 4.3 Impor SOV

`POST /contracts/:id/draft/sov-import` (multipart) → simpan file sementara/metadata → parse & validasi di service → respons preview (baris, error, total, hash file). `POST /contracts/:id/draft/sov-import/:importId/commit` membuat item secara atomik atau menolak bila ada error/kode bentrok/duplikat. Preview tidak menulis tabel kontrak.

## 5. Transaksi, konkurensi, idempotensi

Aksi kritis (semua dalam transaksi DB, `READ COMMITTED` + row lock / unique constraint):

| Aksi | Lock / constraint |
| --- | --- |
| Submit pengajuan, approve step, owner decision | lock `payment_applications`; unique `approval_requests(entity, revision)`; unique `payment_certificates(application_revision_id)` |
| Terbitkan addendum | lock `contracts`; unique `contract_versions(contract_id, version_no)`; unique `sov_items(contract_id, code)` |
| Konfirmasi pengukuran | lock `billing_periods`; unique `progress_measurements(period_id, revision_no)`; partial unique confirmed per period |
| Tutup periode | lock `billing_periods` + `contracts`; validasi tidak ada pengajuan aktif |
| Tutup kontrak (`ACTIVE → CLOSED`) | lock `contracts`; validasi CT-19 (FHO confirmed, semua periode CLOSED, tidak ada pengajuan berjalan, saldo retensi 0) |
| Release retensi | lock `contracts`; unique release per milestone; ledger append-only |
| Pembayaran & alokasi | lock `payments` + `payment_certificates`; constraint total alokasi ≤ amount/net payable (divalidasi dalam transaksi) |
| Ambil nomor dokumen | lock row `number_sequences` (`FOR UPDATE`) |
| Klaim job | `UPDATE … WHERE id = (SELECT … FOR UPDATE SKIP LOCKED)` |
| Idempotency | unique `(user_id, method, path, key)` + `request_hash`; respons tersimpan dikembalikan ulang |

Timeout transaksi wajar (mis. 5–10 detik); deadlock/retry terbatas di service untuk transaksi yang bisa diulang. Tidak ada panggilan HTTP/email/render di dalam transaksi.

## 6. Background jobs & worker

- Tabel `jobs`: `id`, `type`, `payload`, `status`, `attempts`, `max_attempts`, `run_at`, `locked_at`, `locked_by`, `last_error`, `created_at`, `finished_at`.
- Worker loop: klaim batch job `PENDING` dengan `run_at <= now()` → proses → `SUCCEEDED` atau jadwalkan retry (`attempts+1`, backoff eksponensial) → `FAILED` setelah maksimum.
- Job types v1: `DOCUMENT_RENDER`, `EMAIL_SEND`.
- Idempotensi: `DOCUMENT_RENDER` aman diulang (render dari snapshot; update status hanya bila belum `READY`); `EMAIL_SEND` memakai log dedupe per (template, entity, recipient).
- Worker dijalankan sebagai service Railway terpisah dengan command berbeda; lokal `pnpm start:worker`.

## 7. Dokumen & object storage

- Adapter `ObjectStorage`: `putObject(key, bytes, contentType)`, `getSignedUrl(key, ttl)`, `getObject` (untuk verify/stream).
- Implementasi: S3 client untuk R2 produksi; S3Mock lokal (`adobe/s3mock` via Docker Compose).
- PDF dirender dari snapshot JSON oleh worker; template berada di module `documents`; library PDF: `pdfkit` + helper tabel (ADR-0013), QR via `qrcode`, hash via `node:crypto`.
- Verifikasi publik: `verification_code` → lookup dokumen `READY`, kembalikan metadata & hash.
- Tidak ada bucket publik; akses lewat signed URL/stream.

## 8. Frontend architecture

- Next.js 16 App Router; route groups:
  - `(public)`: landing, `/verify/[code]`, `/login`, `/register`, `/invite/[token]`;
  - `(contractor)`: dashboard, projects, approvals, notifications, settings;
  - `(owner)`: portal proyek (menggunakan layout terpisah tanpa menu internal).
- Server Components untuk fetch awal (cookie diteruskan) atau TanStack Query di client untuk data interaktif; tipe API digenerate dari OpenAPI.
- State server di TanStack Query; form di RHF + Zod; tidak ada Redux.
- Auth lintas domain: cookie `SameSite=None; Secure` di produksi; `credentials: 'include'`; CORS allowlist origin web; header `X-Requested-With`.
- MUI theme & sistem visual mengikuti `DESIGN.md`; nominal memakai `tabular-nums`.

## 9. Konfigurasi & lingkungan

Env utama (contoh, detail di runbook):

```text
# API
NODE_ENV, PORT
DATABASE_URL, DIRECT_DATABASE_URL
SESSION_SECRET (≥ 32 byte), COOKIE_SECURE, COOKIE_SAMESITE, WEB_ORIGINS
S3_ENDPOINT, S3_REGION, S3_BUCKET, S3_ACCESS_KEY_ID, S3_SECRET_ACCESS_KEY
RESEND_API_KEY, MAIL_FROM, WEB_URL
# Web
NEXT_PUBLIC_API_URL
```

- Config divalidasi saat startup dengan Zod; env hilang → gagal cepat.
- `WEB_ORIGINS` dipakai untuk CORS & CSRF allowlist.

## 10. Security architecture

- Auth: session cookie opaque (hash di DB), Argon2id, rate limit, rotasi sesi.
- Otorisasi: guard role membership org aktif; helper scope tenant; 404 lintas tenant.
- Idempotensi & lock untuk aksi finansial; audit append-only.
- Dokumen: snapshot + hash; signed URL pendek; verifikasi publik minimal.
- Secrets di env; gitleaks & audit dependensi di CI.
- Detail requirement: `10-srs.md` §3.

## 11. Deployment

| Lingkungan | Komponen |
| --- | --- |
| Lokal | Docker Compose: PostgreSQL 16 + S3Mock; API `:8080`, worker, web `:3000` |
| Test/CI | PostgreSQL service container (atau Testcontainers), S3Mock/in-memory adapter |
| Produksi | Vercel (web), Railway (API + worker, Dockerfile), Neon PostgreSQL (pooled untuk runtime, direct untuk migrasi), Cloudflare R2 |

- Migrasi: `prisma migrate deploy` dijalankan saat release (Railway pre-deploy/deploy step atau manual via runbook) sebelum API start.
- Health check Railway memakai `/readyz`.
- Domain: web di Vercel, API di Railway → cookie lintas situs; pastikan `SameSite=None; Secure` dan allowlist origin.

## 12. Observability

- Log JSON terstruktur (pino) dengan request id; tanpa PII/secret.
- `/metrics` Prometheus: HTTP histograms, error counter, job queue depth, PDF failure, certificate issued.
- `/healthz`/`/readyz`.
- OTel opsional (disabled default).

## 13. Trade-off yang disadari

- **Tabel jobs di PostgreSQL** bukan broker khusus: cukup untuk portofolio, tanpa Redis/Kafka; batas throughput & perlu housekeeping.
- **PDF async**: sertifikat sah lebih dulu dari PDF; dokumen berstatus `PENDING` sesaat; trade-off agar transaksi DB tidak menunggu storage.
- **Kebijakan immutable tanpa addendum kebijakan**: sederhana & aman; perubahan termin/kebijakan setelah aktivasi belum didukung (open item).
- **Tanpa RLS Postgres** di v1: enforcement lewat helper/service + test lintas tenant; RLS bisa ditambah nanti.
- **Monolith modular**: batas module disiplin manual; lebih sederhana dioperasikan daripada microservices.

## 14. ADR terkait

`adr/0001`–`adr/0013` (lihat `docs/adr/`).
