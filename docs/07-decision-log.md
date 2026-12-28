# Decision Log — Situpay v1

> Status: draft (v0.1, 2026-12-28)
> Aturan: keputusan produk/domain yang mengikat dicatat di sini; keputusan teknis mendalam ada di `adr/`. Status: `accepted`, `proposed`, `open`.
> Decider: owner (Hilmawan Zaky Rukmana) + implementation agent.

| ID | Keputusan | Status | Alasan & konsekuensi |
| --- | --- | --- | --- |
| D-01 | Positioning: **billing certification & receivables control plane** untuk kontraktor utama menengah; bukan ERP, bukan payment processor | accepted | Pasar lokal sudah ramai suite all-in-one; celah ada di kedalaman kontrol billing yang dapat diaudit. Konsekuensi: non-goals luas (GL, payroll, procurement, field log). |
| D-02 | Kebijakan kontrak **policy-driven** dengan preset Swasta & Pemerintah; kebijakan dibekukan saat aktivasi dan tidak diubah addendum di v1 | accepted | Kontrak pemerintah dan swasta berbeda tajam; angka harus dapat diuji dan diaudit. Konsekuensi: perubahan kebijakan setelah aktivasi di luar v1. |
| D-03 | Item SOV beridentitas stabil; addendum hanya menambah item baru (termasuk baris kurang negatif); SOV berversi lewat `ContractVersion` | accepted | Menjaga histori dan mencegah mutasi diam-diam; baris kurang terpisah menghindari hilangnya jejak. |
| D-04 | Pengukuran progres adalah fakta terpisah dari pengajuan; kumulatif; diinput QS, dikonfirmasi PM; revisi membentuk nomor revisi baru | accepted | Memungkinkan invariant anti-overbilling dan underbilling yang objektif. Konsekuensi: alur revisi & staleness harus dikelola. |
| D-05 | `advance_amount` ditetapkan saat aktivasi dan tetap; recovery mendukung `PROPORTIONAL` dan `FIDIC_THRESHOLD` | accepted | Praktik Indonesia proporsional, FIDIC default berbeda; keduanya lazim dan bisa diuji. Konsekuensi: addendum tidak mengubah DP. |
| D-06 | Retensi memakai ledger terpisah; cap kumulatif; pelepasan hanya lewat event PHO/FHO terkonfirmasi owner; `phoReleaseBp + fhoReleaseBp = 10000` bila retensi aktif | accepted | Retensi bukan sekadar field 5%; menghindari auto-release dan double counting. |
| D-07 | Fakta billing kumulatif; nilai periode = kumulatif sekarang − kumulatif tersertifikasi sebelumnya; tidak ada input nilai periode langsung | accepted | Mengikuti RICS/FIDIC/CMiC; koreksi dan carry-over bekerja alami. |
| D-08 | Sertifikat & dokumen terbit **immutable**; koreksi lewat adjustment di pengajuan periode berikutnya; periode ditutup tanpa reopen | accepted | Auditability lebih penting daripada kenyamanan edit. Konsekuensi: koreksi selalu ke depan. |
| D-09 | Tarif pajak berasal dari **tax rule set** berversi berdasarkan tanggal pajak; kebijakan kontrak hanya menyimpan profil pajak; tarif disalin ke snapshot sertifikat | accepted | Perubahan regulasi tidak mengubah kontrak/histori; hasil historis deterministik. |
| D-10 | **Billing DPP dipisahkan dari tax DPP**; `ppnBasis` dapat `INVOICE_DPP` atau `CERTIFIED_WORK_VALUE`; perlakuan PPN retensi mengikuti basis | accepted | Nuansa PPN retensi dan perbedaan swasta/pemerintah; menghindari hardcode. Perlu validasi konsultan pajak. |
| D-11 | Anti-overbilling sebagai invariant: `prev_certified ≤ claimed ≤ earned` dan `prev_certified ≤ certified ≤ claimed` per item | accepted | Menegakkan prinsip "pembayaran tidak melebihi kemajuan yang diterima". Overbilling exposure = 0 pada alur normal. |
| D-12 | Penurunan progres (qty/bp) di bawah progres tersertifikasi ditolak di v1 (tidak ada negative correction certificate) | open (v1.1) | Menjaga invariant; kasus lapangan langka ditangani manual/di luar sistem sampai fitur koreksi resmi dibuat. |
| D-13 | Portal owner memakai organisasi owner terpisah; akses **per proyek** lewat `project_owner_access` (dibuat saat undangan diterima), keanggotaan org owner saja tidak cukup; undangan token ber-hash | accepted | User yang diundang untuk satu proyek tidak otomatis melihat proyek lain milik org owner-nya. Konsekuensi: tabel akses proyek & filter query owner. |
| D-14 | Approval internal v1 tetap: `PROJECT_MANAGER` → `FINANCE_AR`, four-eyes; keputusan owner adalah aksi domain terpisah | accepted | Cukup untuk memisahkan tanggung jawab tanpa configuration engine berlebihan. |
| D-15 | Dokumen dibuat dari **snapshot**, PDF di object storage, SHA-256 + QR verifikasi publik; Change Order PDF hanya saat approved | accepted | Reviewer dapat memverifikasi keaslian tanpa akun; snapshot menjaga determinisme. |
| D-16 | Mata uang tunggal IDR; uang integer rupiah (BIGINT); qty/rate decimal; persentase basis poin; pembulatan half-up per baris | accepted | Menghindari error floating point dan ambiguitas pembulatan. |
| D-17 | Periode ditutup tanpa reopen; data terlambat memakai pengukuran kumulatif + adjustment periode berikutnya | accepted | Konsisten dengan D-08 dan menyederhanakan state. |
| D-18 | Tidak ada general ledger; subledger billing + ekspor CSV | accepted | Menjaga scope; integrasi akuntansi diserahkan ke software akuntansi. |
| D-19 | Impor mutasi bank CSV, S-curve/planned progress, dan cash flow forecast ditunda ke v1.1 | accepted | Menjaga v1 fokus pada billing/certification/portal; masing-masing layak sebagai increment berikutnya. |
| D-20 | Stack: NestJS + TypeScript + PostgreSQL (Prisma) untuk API & worker; Next.js 16 App Router + MUI + TanStack Query + RHF/Zod untuk web; Vercel + Railway + Neon + Cloudflare R2 | accepted | Menutup celah bukti NestJS/Node di CV, konsisten dengan gaya frontend sebelumnya; detail di ADR-0001..0013. |
| D-21 | Auth email + kata sandi (Argon2id, session cookie HttpOnly), RBAC multi-role, resource tenant lain → 404 | accepted | Sederhana, aman, konsisten dengan proyek sebelumnya. |
| D-22 | Non-goals v1: integrasi Coretax/e-Faktur/e-Bupot, payment gateway, API bank, multi-currency, e-sign pihak ketiga, sub-SOV subkontraktor, BIM/field log, AI inti | accepted | Fokus pada kedalaman billing & audit; mengurangi permukaan bug. |
| D-23 | Alur release retensi: owner mengonfirmasi event PHO/FHO; Finance menerbitkan sertifikat release; PPN release hanya jika `ppnBasis = INVOICE_DPP` | accepted | Menjadikan konfirmasi owner sebagai otorisasi; formula jelas. Asumsi pajak perlu validasi. |
| D-24 | Brand: **Situpay**, tagline "Setiap termin punya jejak.", maskot tupai dipakai fungsional (empty state, onboarding, verifikasi) | accepted | Membedakan identitas visual dari FORSETTI/PayManeSayMane; tetap profesional untuk produk finance. |
| D-25 | Preset Pemerintah: DP dibatasi sesuai Perpres 46/2025 berdasarkan kategori penyedia & nilai kontrak; denda 1‰/hari tanpa cap; cap variasi 10% BLOCK; retensi 5% lepas saat FHO | accepted | Benchmark konkret untuk test dan demo; nilai berupa data, bukan hardcode. Wajib verifikasi naskah resmi. |
| D-26 | Bahasa UI Indonesia; istilah lapangan Indonesia (opname, retensi, uang muka) dengan padanan Inggris di dokumen teknis | accepted | Sesuai pengguna nyata dan konsisten dengan proyek sebelumnya. |
| D-27 | Penutupan kontrak adalah aksi eksplisit `POST /contracts/{id}/close` (Contractor Admin) dengan prasyarat CT-19; setelah `CLOSED` tidak ada periode/pengajuan baru; koreksi setelah penutupan di luar sistem (open item) | accepted | Menghindari status kontrak menggantung; jalur koreksi setelah kontrak tutup dinyatakan tidak didukung v1. |
| D-28 | Plafon retensi memakai **high-water mark** `contract_sum` seluruh versi aktif; addendum kurang tidak menurunkan plafon | accepted | Menjaga invariant `withheld_total ≤ cap_amount` tanpa refund otomatis; mengoreksi interpretasi awal yang menyatakan cap ikut turun. |
| D-29 | Akses owner per proyek via `project_owner_access`; owner melihat earned di detail pengajuan terkirim & ringkasan, bukan record pengukuran mentah | accepted | Menutup ambiguitas "project-scoped" dan membatasi eksposur data internal. |
| D-30 | Dokumen `READY` tidak ditimpa; perbaikan dokumen menerbitkan revisi dokumen baru (`revision + 1`, `verification_code` baru); `snapshot_sha256` otoritatif untuk isi, `pdf_sha256` untuk file revisi | accepted | Verifikasi lama tetap valid; tidak ada hash yang berubah diam-diam. |
| D-31 | Asumsi pajak eksplisit v1: pajak atas DP tidak dimodelkan; PPh final selalu dari `invoice_dpp`; PPN mengikuti `ppnBasis`; wajib validasi konsultan pajak | accepted | Menghindari klaim kepatuhan; tercantum di dokumen 04 §10. |
| D-32 | Owner Reviewer dapat `REQUEST_CHANGES` pada addendum (`APPROVE`/`REQUEST_CHANGES`/`REJECT`) | accepted | Konsisten dengan alur pengajuan; status `CHANGES_REQUESTED` pada addendum kini terpakai. |
| D-33 | Event PHO/FHO `REJECTED` boleh diganti event baru; partial unique hanya untuk event non-`REJECTED` | accepted | Menghindari kontrak terkunci karena satu penolakan; riwayat tetap tersimpan. |
| D-34 | Reversal alokasi memakai baris baru `direction = REVERSE` dengan `amount` positif, `reverses_allocation_id` unik (reversal penuh), alasan wajib | accepted | Konsisten append-only; alokasi aktif = Σ ALLOCATE − Σ REVERSE. |

## Perubahan yang masih terbuka

- **O-01** — Negative correction certificate untuk penurunan progres/over-sertifikasi (D-12).
- **O-02** — Dukungan perubahan kebijakan kontrak lewat addendum (mis. perpanjangan termin).
- **O-03** — Pelacakan penerimaan kas DP dan jaminan (DP/maintenance bond).
- **O-04** — Impor mutasi bank dan rekonsiliasi pembayaran otomatis (v1.1).
- **O-05** — S-curve planned vs actual dan cash flow forecast (v1.1).
- **O-06** — Multi-currency/FX untuk proyek FIDIC internasional.
- **O-07** — Sub-SOV & pay application subkontraktor (back-to-back).
- **O-08** — Final account dan koreksi setelah periode terakhir ditutup atau kontrak `CLOSED` (di luar sistem di v1).
- **O-09** — Penyelesaian sisa DP bila total pekerjaan tersertifikasi tidak mencapai nilai kontrak setelah addendum kurang.
