# Acceptance & Traceability — Situpay v1

> Status: draft (v0.1, 2026-12-28) — **belum ada implementasi; semua status verifikasi masih `Rencana`.**
> Aturan: status hanya diubah menjadi `Terpenuhi` setelah test/verifikasi nyata dijalankan dan buktinya dicatat (perintah, tanggal, output). Jangan mengisi angka hasil sebelum diukur.

## 1. Ringkasan gate

| Gate | Status | Bukti |
| --- | --- | --- |
| Typecheck & lint API + web | Rencana | — |
| Unit domain & API (Jest) | Rencana | — |
| Integration API + PostgreSQL | Rencana | — |
| E2E API (alur utama) | Rencana | — |
| Web unit/component | Rencana | — |
| Playwright + axe | Rencana | — |
| OpenAPI lint & coverage | Rencana | — |
| Security scan (gitleaks, audit dependensi) | Rencana | — |
| Load test & benchmark engine | Rencana | — |
| Deploy publik + smoke test | Rencana | — |
| Dokumentasi lengkap (00–17 + ADR + referensi) | Draft | Dokumen draft tersedia |

## 2. Acceptance per area requirement

| Area | Requirement | Kriteria diterima | Bukti yang direncanakan | Status |
| --- | --- | --- | --- | --- |
| Identitas & akses | PRD-IDN-01..06, AC-01..10 | Register/login/sesi/switch org; undangan owner + `project_owner_access`; lintas tenant 404 | Integration auth/tenant, E2E E-07, test keamanan I-17 | Rencana |
| Proyek & kontrak | PRD-PRJ-01..02, PRD-CON-01..07, CT-01..CT-20 | Draft kontrak/SOV/policy; aktivasi & penutupan kontrak; versi tampil | Unit policy, integration contract, E2E E-01/E-02/E-09, I-19 | Rencana |
| Addendum | PRD-CO-01..04, CT-12..13 | Approval membuat versi baru; cap variasi; draft stale | Integration I-08, E2E E-04 | Rencana |
| Periode & pengukuran | PRD-PER-01..05, PRD-MSR-01..06, PG-01..PG-15 | Satu open; konfirmasi tervalidasi; revisi stale; tutup mengunci | Integration I-03, I-07, I-09, I-15; E2E E-01 | Rencana |
| Pengajuan & approval | PRD-APP-01..08, PRD-APR-01..05, BL-01..BL-10, AP-01..AP-09 | Batas klaim; revisi; approval PM→Finance four-eyes; stale 409 | Integration I-04..I-06; E2E E-01/E-03 | Rencana |
| Sertifikasi & engine | PRD-CRT-01..06, PRD-ENG-01..05, BL-11..BL-21 | Golden case G-01..G-10 lulus; guard; sertifikat atomic & immutable | Unit golden + property; integration I-01/I-10; E2E E-01/E-02/E-10 | Rencana |
| Pajak | PRD-TAX-01..03, BL-20..21 | Rule set berversi dipilih per tanggal; snapshot; in-use tak bisa diedit | Integration + golden G-05/G-09/G-10 | Rencana |
| Retensi, DP, PHO/FHO | PRD-RET-01..05, PRD-DP-01..02, DP-01..05, RT-01..11 | Ledger append-only; release hanya setelah konfirmasi owner; event REJECTED dapat diganti | Integration I-10/I-18, E2E E-05 | Rencana |
| Pembayaran & piutang | PRD-PAY-01..06, PRD-AR-01..03, PY-01..08, AR-01..03 | Alokasi parsial; unallocated credit; aging; reversal | Integration I-02/I-16, E2E E-06 | Rencana |
| Laporan | PRD-RPT-01..03 | Ringkasan proyek & underbilling akurat; CSV; dashboard antrean | Integration + E2E E-10 | Rencana |
| Dokumen & verifikasi | PRD-DOC-01..07, DOC-01..10 | Snapshot + hash; PDF READY; QR verify; dokumen READY tidak ditimpa (revisi baru) | Integration I-10/I-11/I-20, E2E E-08, test determinisme render | Rencana |
| Portal owner | PRD-POR-01..06, AC-02/AC-05/AC-10 | Owner hanya melihat data terkirim/terbit proyeknya yang punya `project_owner_access`; bukan pengukuran mentah; aksi review | E2E E-03/E-05/E-07, test keamanan I-17 | Rencana |
| Notifikasi & audit | PRD-NOT-01..03, PRD-AUD-01..03, PRD-ADM-01..02, AU-01..04 | Notifikasi in-app; audit filter; audit tak bisa diubah; preset & profil org | Integration + E2E | Rencana |
| UX & aksesibilitas | PRD-UX-01..05, SRS-UI-01..08 | Bahasa Indonesia; state jelas; axe 0 critical/serious | Playwright + axe | Rencana |
| Demo & deploy | PRD-DEMO-01..02, SRS-DEP-01..05 | Seed deterministik; URL publik hidup; smoke test | Runbook + smoke script | Rencana |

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
| Engine 5.000 item | < 50 ms lokal | Rencana (ukur nyata) |
| API baca p95 | ≤ 300 ms lokal | Rencana (ukur nyata) |
| Aksi transisi p95 | ≤ 500 ms lokal | Rencana (ukur nyata) |
| Render PDF 500 baris | ≤ 2 detik worker lokal | Rencana |
| Axe rute utama | 0 critical/serious | Rencana |
| Security scan | 0 high/critical, 0 secret | Rencana |
| Deploy publik | Web & API sehat, smoke E2E lulus | Rencana |

## 6. Yang belum diverifikasi / di luar scope v1

- Semua item di atas (belum ada kode).
- Integrasi Coretax/e-Faktur/e-Bupot, API bank, payment gateway, multi-currency, e-sign pihak ketiga, sub-SOV.
- Uji penetrasi eksternal & uji screen reader manual.
- Validasi profesional pajak/hukum atas preset & formula.

## 7. Cara mengisi status

1. Jalankan gate dengan perintah yang tercatat.
2. Lampirkan ringkasan hasil (tanggal, environment, commit, angka) di case study/runbook.
3. Ubah status baris terkait menjadi `Terpenuhi` hanya setelah bukti ada; jika gagal/parsial, tulis `Sebagian` dan jelaskan.
