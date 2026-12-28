# Case Study — Situpay

> Status: **terimplementasi & terverifikasi (v1, 2026-12-28)**
> Aturan: semua angka di dokumen ini berasal dari eksekusi nyata yang tercatat di `docs/18-security-report.md`, `docs/19-performance-report.md`, CI, atau smoke test produksi. Tidak ada testimoni atau metrik karangan.

## 1. Ringkasan

Situpay adalah *billing certification & receivables control plane* untuk kontraktor utama menengah di Indonesia: mengubah kontrak, pengukuran progres, dan keputusan approval menjadi sertifikat pembayaran yang deterministik, dokumen immutable yang bisa diverifikasi, dan piutang yang terlacak.

## 2. Konteks dan masalah

- Progress billing konstruksi adalah proses kontrak (`opname → berita acara → sertifikasi → invoice → pajak → pembayaran → retensi → BAST`), bukan sekadar pencatatan.
- Di kontraktor menengah proses ini sering hidup di spreadsheet: error kumulatif, DP/retensi/pajak dihitung ulang manual, approval tidak berjejak, dokumen bisa diedit setelah dikirim, owner tidak punya kanal sertifikasi resmi.
- Celah yang dituju adalah kedalaman kontrol billing yang dapat diaudit dan sesuai aturan kontrak Indonesia (DP, retensi 5%, PPN/PPh, cap variasi, dokumen immutable) — bukan suite all-in-one. Referensi regulasi/standar ada di `99-references.md`.

## 3. Tujuan dan batasan

- Menunjukkan kompetensi full stack: NestJS/TypeScript modular monolith + worker, PostgreSQL/Prisma, Next.js, object storage, testing, security, deploy.
- Domain correctness di atas fitur: engine deterministik, invariant teruji, dokumen immutable.
- Solo, data sintetis, bukan nasihat pajak/hukum, tanpa integrasi produksi ke instansi/bank.

## 4. Solusi

- **Policy-driven contract**: SOV berversi (item `QUANTITY`/`WEIGHT`, baris kurang), kebijakan dibekukan saat aktivasi, preset Swasta & Pemerintah.
- **Progres kumulatif terpisah**: pengukuran QS → konfirmasi PM; earned value; anti-overbilling invariant.
- **Payment application & certification**: klaim kumulatif, revisi berversi, approval PM → Finance (four-eyes), owner certify per item di portal lintas tenant.
- **Billing engine murni**: nilai periode = delta kumulatif; DP recovery proporsional/FIDIC; retensi berplafon; adjustment; PPN/PPh dari tax rule set berversi; net payable; guard.
- **Ledger & dokumen**: ledger DP/retensi append-only; release via PHO/FHO; sertifikat/invoice immutable dengan snapshot, SHA-256, QR verifikasi; PDF async via worker ke object storage S3-compatible (Cloudflare R2 di produksi).
- **AR & pembayaran**: alokasi parsial banyak-ke-banyak, unallocated credit, reversal, aging turunan.
- **Portal owner & notifikasi**: ringkasan proyek, antrean review, riwayat aktivitas owner-safe, notifikasi in-app dengan batas organisasi/proyek.

Detail: `02`–`06` domain, `11-architecture.md`, `12-data-model.md`, `13-api.md`.

## 5. Keputusan teknis utama

1. **Stack NestJS + TypeScript + PostgreSQL** (ADR-0001/0002) — satu bahasa untuk API/web, modular monolith + worker.
2. **Engine murni + snapshot** (ADR-0004) — semua angka dapat direproduksi dari input, policy, tax rule set; dokumen terbit immutable.
3. **Policy & pajak sebagai data berversi** (ADR-0003) — preset & tax rule set dengan tanggal efektif, bukan hardcode.
4. **Portal owner sebagai tenant terpisah project-scoped** (ADR-0005) — isolasi 404, undangan token, visibilitas terbatas.
5. **Job table PostgreSQL + worker** (ADR-0011) — tanpa Redis/RabbitMQ; dua service Railway (API + worker) dari image Docker yang sama.
6. **Prisma dipin 6.19.3** — migrasi ke Prisma 7 (driver adapter + `prisma.config.ts`) dicatat sebagai pekerjaan terpisah; CLI harus dipanggil lewat `pnpm exec prisma`, bukan `npx prisma`.

## 6. Verifikasi dan bukti

Diukur 2026-12-28 di Apple M1 8 GB, macOS (darwin-arm64), Node v24.19.0, pnpm 10.14.0, PostgreSQL 16 lokal; CI GitHub Actions; produksi Railway + Neon + Cloudflare R2 + Vercel.

| Metrik | Target | Hasil | Tanggal / environment / perintah |
| --- | --- | --- | --- |
| Golden case engine | 10/10 lulus | **10/10 lulus** (G-01..G-10 di `billing-engine.spec.ts`) | 2026-12-28, lokal — `pnpm --filter @situpay/api test:unit` (60 test API lulus, 8 suite) |
| Property tests invariant | lulus semua | **Lulus** — fast-check: konservasi nilai, DP/retensi cap, determinisme & urutan input, release ≤ saldo | 2026-12-28, lokal — `pnpm --filter @situpay/api test:unit` |
| Unit & integration tests | semua hijau | **Unit API 60 test + Web 25 test lulus; integration 40 suite / 120 test lulus** | 2026-12-28, lokal — `pnpm test:unit`; `pnpm test:integration` (PostgreSQL 16) |
| E2E API | 10 skenario lulus | **Sebagian** — tidak ada runner `test:e2e` terpisah; skenario utama dicakup 40 suite integrasi + 5 skenario browser Playwright (login, setup SOV/periode, opname/pengajuan/approval, review/certify + dokumen/verifikasi + pembayaran, undangan owner, verifikasi publik) | 2026-12-28, lokal — `pnpm test:integration`, `pnpm test:browser` |
| Playwright + axe | 0 critical/serious | **7 test browser lulus** (5 alur + 2 axe desktop/mobile); **0 pelanggaran critical/serious** di rute utama | 2026-12-28, lokal + CI job `browser` — `pnpm test:browser` |
| Benchmark engine 5.000 item | < 50 ms | **p95 1,325 ms** · mean 0,735 ms · max 10,036 ms (50 run) | 2026-12-28, Apple M1 — `pnpm benchmark` (`docs/19-performance-report.md`) |
| API baca p95 | ≤ 300 ms lokal | **p99 187 ms** (avg 70,7 ms, p50 57 ms) pada 50 koneksi × 60 s; 42.132 request, 0 error/timeout/non-2xx → p95 ≤ 300 ms | 2026-12-28, Apple M1 — `pnpm test:load` (`docs/19-performance-report.md`) |
| Render PDF 500 baris | ≤ 2 detik, ≤ 2 MB | **p95 69,096 ms**, ukuran **41,6 KB** (42.619 byte), deterministik | 2026-12-28, Apple M1 — `pnpm benchmark` |
| Security scan | 0 high/critical, 0 secret | **CI gitleaks lulus (0 secret); `pnpm audit --audit-level high` 0 high/critical (7 moderate); 4 test security suite lulus** | 2026-12-28, lokal + CI — `pnpm test:security`, job `security` (`docs/18-security-report.md`) |
| Load test | p95 & error rate | **Baca: p99 187 ms, 0 error. Tulis draft addendum: p99 450 ms, 0 error (15.050 req, 250,8 req/s)** — target tulis 500 ms terpenuhi sebagai batas atas; transisi approval/certify belum diuji beban terpisah | 2026-12-28, Apple M1 — `pnpm test:load` (`docs/19-performance-report.md`) |
| Bundle web | diukur (tanpa target SRS) | Root JS 168,8 KB gzip (544,7 KB raw); seluruh client JS 649,9 KB gzip (2.050,5 KB raw, 73 chunk) | 2026-12-28 — `pnpm --filter @situpay/web build && pnpm measure:bundle` |
| Deploy publik | sehat + smoke lulus | **API `https://situpayapi-production.up.railway.app`** (`/healthz` 200, `/readyz` 200 `database up`, `storage up`); **Web `https://situpay.vercel.app`**; smoke `pnpm smoke` ok; smoke produksi: owner certify `PA-KTR-SWASTA-01-3` → `PC-KTR-SWASTA-01-3`/`INV-KTR-SWASTA-01-3`, 2 dokumen READY via worker, unduh PDF 9.078 byte dari R2 signed URL (SHA-256 cocok), verifikasi API & halaman web 200 | 2026-12-28 — Railway + Neon + Cloudflare R2 + Vercel; `SMOKE_API_URL=... SMOKE_WEB_URL=... pnpm smoke` + Playwright smoke |

## 7. Pembelajaran

- **Engine murni + BigInt** membuat hasil deterministik dan sangat cepat (p95 1,3 ms untuk 5.000 item), serta memudahkan property test; seluruh aturan pajak/DP/retensi bisa diuji tanpa DB.
- **Snapshot & trigger DB** untuk dokumen READY dan audit menghilangkan kelas bug "dokumen berubah diam-diam"; koreksi lewat revisi baru dengan `verification_code` baru.
- **Empat lapis isolasi owner** (org owner + `project_owner_access` + role + status kontrak) perlu diuji sebagai matriks; test security menemukan dan mengunci perilaku `404 NOT_FOUND` untuk lintas tenant.
- **Konsistensi build container**: pin `pdfkit@0.17.2` (fontkit 3 ESM gagal di Jest), pin Prisma 6.19.3, dan install `openssl` di `node:24-bookworm-slim` untuk menghilangkan warning engine Prisma. Railway perlu Builder Dockerfile untuk API & worker agar image dan start command konsisten.
- **Produksi lintas domain**: cookie `SameSite=None; Secure` + `WEB_ORIGINS` exact match wajib; cookie/localhost tidak bisa diandalkan. Smoke test nyata (certify → worker → R2 → signed URL → hash cocok → halaman `/verify`) membuktikan seluruh rantai berjalan, bukan hanya health check.
- **Bottleneck terukur**: jalur tulis draft addendum p99 450 ms pada 50 koneksi (mendekati target 500 ms); load test transisi approval/certify dan pagination seragam masih tindak lanjut.
- **Prisma 7** menghapus `url` di schema; memanggil `npx prisma` (latest) memicu error. Selalu gunakan CLI lokal (`pnpm exec prisma`) dan rencanakan upgrade terpisah.

## 8. Keterbatasan yang diketahui

- Bukan produk komersial; data sintetis; tidak ada integrasi pajak/bank/payment nyata; bukan nasihat profesional.
- Belum ada layar pembuatan proyek/kontrak draft di web (browser E2E membuat shell proyek/kontrak lewat API lalu menguji SOV, periode, opname, pengajuan, approval, review/certify, dokumen, pembayaran, undangan lewat UI).
- Tidak ada runner E2E API terpisah (`test:e2e`); skenario dicakup integration test + Playwright.
- Rate limiter in-memory per instance (multi-replika butuh store bersama); belum ada PostgreSQL RLS (enforcement di aplikasi + test).
- Pagination belum seragam (`/audit-events` & `/notifications` ber-limit; list per kontrak masih array penuh).
- Load test transisi approval/certify/payment allocation belum diukur terpisah; write load test memakai draft addendum.
- Tanpa reopen periode, multi-currency, sub-SOV subkontraktor, impor mutasi bank/S-curve, uji penetrasi eksternal, atau uji screen reader manual.
- Upgrade Prisma 7 (`prisma.config.ts` + driver adapter) belum dilakukan.

## 9. Deploy publik

| Komponen | Provider | URL / catatan |
| --- | --- | --- |
| Web | Vercel | `https://situpay.vercel.app` |
| API | Railway (`@situpay/api`, Dockerfile `api/Dockerfile`) | `https://situpayapi-production.up.railway.app` |
| Worker | Railway (`situpay-worker`, image sama, `node dist/worker.js`) | tanpa public domain |
| Database | Neon PostgreSQL | pooled untuk runtime, direct untuk migrasi |
| Dokumen | Cloudflare R2 (bucket privat `situpay-documents`) | signed URL ≤ 300 detik |

Akun demo sintetis & kata sandi terdokumentasi di README / `docs/16-runbook.md`; `seed:reset` ditolak saat `NODE_ENV=production`. Rollback aplikasi: redeploy deployment sebelumnya di Vercel/Railway; migrasi forward-only dengan Neon PITR/branch sebagai jaring pengaman.
