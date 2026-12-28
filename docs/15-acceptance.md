# Acceptance & Traceability — Situpay v1

> Status: **terverifikasi (v1, 2026-12-28)** — implementasi Sprint 1–11 selesai; status di bawah punya bukti test/smoke nyata.
> Aturan: status hanya diubah menjadi `Terpenuhi` setelah test/verifikasi nyata dijalankan dan buktinya dicatat (perintah, tanggal, output). Jangan mengisi angka hasil sebelum diukur.

## 1. Ringkasan gate

| Gate | Status | Bukti |
| --- | --- | --- |
| Typecheck & lint API + web | Terpenuhi | `pnpm format:check && pnpm lint && pnpm typecheck` lulus (2026-12-28) |
| Unit domain & API (Jest) | Terpenuhi | API 60 test / 8 suite lulus; golden G-01..G-10 + property fast-check (`pnpm test:unit`) |
| Integration API + PostgreSQL | Terpenuhi | 40 suite / 120 test lulus terhadap PostgreSQL 16 (`pnpm test:integration`, 2026-12-28) |
| E2E API (alur utama) | Sebagian | Tidak ada runner `test:e2e` terpisah; alur utama dicakup 40 suite integrasi + 5 skenario Playwright browser (`e2e/browser-flow.spec.ts`) |
| Web unit/component | Terpenuhi | Vitest 25 test / 8 file lulus (`pnpm test:web`) |
| Playwright + axe | Terpenuhi | 7 test lulus (5 alur + axe desktop & mobile); 0 pelanggaran critical/serious (`pnpm test:browser`; CI job `browser`) |
| OpenAPI lint & coverage | Terpenuhi | 110 operasi terdokumentasi, 108 operasi wajib lengkap (`pnpm openapi:lint`) |
| Security scan (gitleaks, audit dependensi) | Terpenuhi | CI gitleaks + audit lulus; 0 high/critical, 7 moderate; security suite 4 test lulus (`docs/18-security-report.md`) |
| Load test & benchmark engine | Terpenuhi | Engine p95 1,325 ms; PDF 500 baris p95 69,1 ms; baca p99 187 ms; tulis p99 450 ms; 0 error (`docs/19-performance-report.md`) |
| Deploy publik + smoke test | Terpenuhi | API `https://situpayapi-production.up.railway.app` & web `https://situpay.vercel.app`; `/healthz` & `/readyz` 200; `pnpm smoke` ok; smoke certify → worker → R2 → verifikasi publik lulus (2026-12-28) |
| Dokumentasi lengkap (00–19 + ADR + referensi) | Terpenuhi | Dokumen 00–19, ADR 0001–0013, `18-security-report.md`, `19-performance-report.md` tersedia |

## 2. Acceptance per area requirement

| Area | Requirement | Kriteria diterima | Bukti yang direncanakan | Status |
| --- | --- | --- | --- | --- |
| Identitas & akses | PRD-IDN-01..06, AC-01..10 | Register/login/sesi/switch org; undangan owner + `project_owner_access`; lintas tenant 404 | Integration auth/tenant + `security.e2e-spec.ts` + browser invitation flow | Terpenuhi |
| Proyek & kontrak | PRD-PRJ-01..02, PRD-CON-01..07, CT-01..CT-20 | Draft kontrak/SOV/policy; aktivasi & penutupan kontrak; versi tampil | Unit policy, integration contracts/sov/contract-close, browser SOV & periode | Terpenuhi |
| Addendum | PRD-CO-01..04, CT-12..13 | Approval membuat versi baru; cap variasi; draft stale | Integration addendum-owner & change-orders | Terpenuhi |
| Periode & pengukuran | PRD-PER-01..05, PRD-MSR-01..06, PG-01..PG-15 | Satu open; konfirmasi tervalidasi; revisi stale; tutup mengunci | Integration periods/measurements/measurement-confirm + browser opname | Terpenuhi |
| Pengajuan & approval | PRD-APP-01..08, PRD-APR-01..05, BL-01..BL-10, AP-01..AP-09 | Batas klaim; revisi; approval PM→Finance four-eyes; stale 409 | Integration payment-applications/approval/lifecycle + browser pengajuan & approval | Terpenuhi |
| Sertifikasi & engine | PRD-CRT-01..06, PRD-ENG-01..05, BL-11..BL-21 | Golden case G-01..G-10 lulus; guard; sertifikat atomic & immutable | Unit golden G-01..G-10 + property fast-check; integration certificate-invariants/certificates; browser certify | Terpenuhi |
| Pajak | PRD-TAX-01..03, BL-20..21 | Rule set berversi dipilih per tanggal; snapshot; in-use tak bisa diedit | Unit tax + golden G-05/G-09/G-10 + integration tax-rule-sets | Terpenuhi |
| Retensi, DP, PHO/FHO | PRD-RET-01..05, PRD-DP-01..02, DP-01..05, RT-01..11 | Ledger append-only; release hanya setelah konfirmasi owner; event REJECTED dapat diganti | Integration handover-events/retention/certificate-invariants + seed flow | Terpenuhi |
| Pembayaran & piutang | PRD-PAY-01..06, PRD-AR-01..03, PY-01..08, AR-01..03 | Alokasi parsial; unallocated credit; aging; reversal | Integration payments/ar-receivables + browser pencatatan pembayaran | Terpenuhi |
| Laporan | PRD-RPT-01..03 | Ringkasan proyek & underbilling akurat; CSV; dashboard antrean | Integration billing-summary/dashboard/project-position | Terpenuhi |
| Dokumen & verifikasi | PRD-DOC-01..07, DOC-01..10 | Snapshot + hash; PDF READY; QR verify; dokumen READY tidak ditimpa (revisi baru) | Unit documents-pdf + integration documents/document-render/document-revisions/verify + browser unduh & verifikasi + smoke produksi R2 | Terpenuhi |
| Portal owner | PRD-POR-01..06, AC-02/AC-05/AC-10 | Owner hanya melihat data terkirim/terbit proyeknya yang punya `project_owner_access`; bukan pengukuran mentah; aksi review | Integration portal/security/documents-access + browser review owner/certify | Terpenuhi |
| Notifikasi & audit | PRD-NOT-01..03, PRD-AUD-01..03, PRD-ADM-01..02, AU-01..04 | Notifikasi in-app; audit filter; audit tak bisa diubah; preset & profil org | Integration notifications/audit-idempotency/organizations + browser notifikasi | Terpenuhi |
| UX & aksesibilitas | PRD-UX-01..05, SRS-UI-01..08 | Bahasa Indonesia; state jelas; axe 0 critical/serious | Playwright + axe desktop/mobile (0 critical/serious) + landing page baru; uji screen reader manual di luar scope | Terpenuhi |
| Demo & deploy | PRD-DEMO-01..02, SRS-DEP-01..05 | Seed deterministik; URL publik hidup; smoke test | Integration seed + `pnpm smoke` produksi + smoke certify/R2/verify + Playwright smoke; runbook §6 | Terpenuhi |

## 3. Skenario acceptance utama (ringkas)

Format: **Given / When / Then**; detail langkah di test strategy §6.

| ID | Skenario | Then (kriteria lulus) |
| --- | --- | --- |
| A-01 | Swasta penuh 3 periode (G-01) | Sertifikat & invoice dengan net payable 243.787.500 / 325.050.000 / 243.787.500; DP lunas; retensi 50.000.000; dokumen READY |
| A-02 | Owner menurunkan satu item di bawah klaim | `certified_cum ≤ claimed`; alasan tercatat; sisa earned muncul sebagai underbilling di laporan |
| A-03 | Klaim melebihi earned | Submit ditolak `CLAIM_ABOVE_EARNED`; tidak ada state berubah |
| A-04 | Owner minta perubahan lalu kontraktor revisi | Revisi baru menaikkan nomor; revisi lama tetap; approval internal diulang |
| A-05 | Addendum melebihi cap `BLOCK` preset Pemerintah | Approval owner ditolak `VARIATION_CAP_EXCEEDED`; tidak ada versi baru |
| A-06 | Pengukuran baru menurunkan item di bawah certified | Konfirmasi ditolak `PROGRESS_BELOW_CERTIFIED` |
| A-07 | Dua request certify paralel | Tepat satu sertifikat; request kedua 409; ledger konsisten |
| A-08 | Dua alokasi paralel melebihi net payable | Satu ditolak `OVER_ALLOCATION`; total alokasi ≤ net payable |
| A-09 | Owner mengonfirmasi PHO | Finance dapat menerbitkan release certificate; ledger `RELEASED`; invoice piutang baru |
| A-10 | FHO + release sisa | Saldo retensi 0; kontrak memenuhi syarat `CLOSED` |
| A-11 | Akses tenant lain | Semua resource mengembalikan 404; tidak ada data bocor di body |
| A-12 | Verifikasi publik dokumen | Metadata & hash cocok; tidak ada nominal/item; kode acak tidak ditemukan → 404 |
| A-13 | Retry submit dengan Idempotency-Key sama | Respons sama; tidak ada approval request ganda |
| A-14 | Tutup periode dengan approval berjalan | Ditolak `PERIOD_CLOSE_BLOCKED` dengan daftar penghambat; setelah selesai, tutup berhasil |
| A-15 | User owner diundang ke proyek A milik org owner yang juga punya proyek B | Hanya proyek A yang dapat diakses; proyek B → 404; tanpa `project_owner_access` semua endpoint owner → 404 (I-17) |
| A-16 | Owner menolak event PHO dengan alasan | Event `REJECTED`; PM/Finance dapat membuat event PHO baru; setelah dikonfirmasi release retensi bisa diterbitkan (I-18) |
| A-17 | Addendum kurang disetujui setelah retensi mencapai cap lama | `withheld_total ≤ cap_amount` (high-water mark) tetap berlaku; tidak ada withholding baru; tidak ada refund otomatis (G-08) |
| A-18 | Penutupan kontrak sebelum dan sesudah prasyarat | Sebelum FHO/periode tutup/retensi 0 → `CONTRACT_CLOSE_BLOCKED`; sesudahnya `POST /contracts/{id}/close` sukses; periode & pengajuan baru ditolak setelah `CLOSED` (I-19) |
| A-19 | Perbaikan template dokumen setelah dokumen READY | Revisi dokumen baru (`revision + 1`, `verification_code` baru) terbit; dokumen revisi lama tetap READY & verifiable; tidak ada hash yang berubah diam-diam (I-20) |
| A-20 | Baris kurang `WEIGHT` negatif disertifikasi parsial | Klaim/sertifikasi memakai bp; `progress_gap ≥ 0`; `unbilled_deduction_total` benar; recovery/retensi 0 saat `current_work_value ≤ 0` (G-08) |

## 4. Traceability requirement sistem (SRS)

| Grup SRS | Requirement kunci | Diverifikasi oleh |
| --- | --- | --- |
| SRS-FN-01..18 | Envelope/format, auth, idempotensi, transaksi, job dokumen, impor, OpenAPI, verifikasi publik, notifikasi, health | Test integrasi/API E2E (`14` §5–6), test idempotensi I-06, job I-11, dokumen I-20 |
| SRS-SEC-01..12 | Argon2id, cookie, CSRF/Origin, rate limit, body limit, scope tenant, secret, log, signed URL, verifikasi | Security test suite (`14` §7), I-17, gitleaks/audit di CI |
| SRS-PERF-01..06 | Benchmark engine, p95 baca/tulis, render PDF, pagination, load test | Load test & benchmark (`14` §8), laporan performa |
| SRS-OBS-01..04 | Log JSON, metrics, exception filter, OTel opsional | Integration test `/healthz` `/readyz` `/metrics`, review log |
| SRS-DATA-01..07 | PostgreSQL/Prisma, tipe angka, no delete setelah terbit, audit, seed, backup | Migration test, trigger immutability I-10, seed deterministik |
| SRS-UI-01..08 | Route group, TanStack Query/RHF/Zod, format id-ID, WCAG AA, responsif, error state | Web component test, Playwright + axe (`14` §6) |
| SRS-DEP-01..05 | Lingkungan, 12-factor, cookie lintas domain, deploy/rollback, CI gates | Runbook §6–7, smoke test produksi, CI |
| SRS-MNT-01..04 | Domain murni, kode error stabil, traceability test, OpenAPI contract-first | Review struktur, unit test engine, matrix traceability, OpenAPI lint |

## 5. Kriteria non-functional

| Kriteria | Target | Status |
| --- | --- | --- |
| Engine 5.000 item | < 50 ms lokal | **Terpenuhi** — p95 1,325 ms, 50 run Apple M1 (`pnpm benchmark`) |
| API baca p95 | ≤ 300 ms lokal | **Terpenuhi** — p99 187 ms pada 50 koneksi × 60 s, 0 error (`pnpm test:load`) |
| Aksi transisi p95 | ≤ 500 ms lokal | **Sebagian** — draft addendum p99 450 ms / 0 error; transisi approval/certify/payment allocation belum diukur beban terpisah (lulus uji fungsional) |
| Render PDF 500 baris | ≤ 2 detik worker lokal | **Terpenuhi** — p95 69,096 ms, 41,6 KB (`pnpm benchmark`) |
| Axe rute utama | 0 critical/serious | **Terpenuhi** — desktop & mobile, 0 pelanggaran (`pnpm test:browser`) |
| Security scan | 0 high/critical, 0 secret | **Terpenuhi** — CI gitleaks lulus; audit 0 high/critical (7 moderate); `docs/18-security-report.md` |
| Deploy publik | Web & API sehat, smoke E2E lulus | **Terpenuhi** — `https://situpay.vercel.app` + `https://situpayapi-production.up.railway.app`; `/readyz` 200; `pnpm smoke` ok; smoke certify → worker → R2 → verify lulus |

## 6. Yang belum diverifikasi / di luar scope v1

- Runner E2E API terpisah (`pnpm test:e2e`) belum diimplementasikan; skenario utama tercakup integration test + Playwright browser.
- Layar web untuk membuat proyek/kontrak draft belum tersedia; browser E2E memakai API untuk shell proyek/kontrak.
- Load test transisi approval/certify/payment allocation dan pagination seragam belum diukur/diterapkan (lihat `docs/19-performance-report.md` §4).
- Integrasi Coretax/e-Faktur/e-Bupot, API bank, payment gateway, multi-currency, e-sign pihak ketiga, sub-SOV.
- Uji penetrasi eksternal & uji screen reader manual.
- Validasi profesional pajak/hukum atas preset & formula.
- Upgrade Prisma 7 (`prisma.config.ts` + driver adapter) belum dilakukan; project dipin Prisma 6.19.3.

## 7. Cara mengisi status

1. Jalankan gate dengan perintah yang tercatat.
2. Lampirkan ringkasan hasil (tanggal, environment, commit, angka) di case study/runbook.
3. Ubah status baris terkait menjadi `Terpenuhi` hanya setelah bukti ada; jika gagal/parsial, tulis `Sebagian` dan jelaskan.
