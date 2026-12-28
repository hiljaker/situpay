# PRD — Product Requirements Document

> Status: draft (v0.1, 2026-12-28)
> Audience: implementation agent, portfolio reviewer
> Depends on: 08-brd, 02–06 domain
> Feeds: 10-srs, 11-architecture, 13-api, 14-test-strategy, 15-acceptance

## 1. Ringkasan produk

Situpay adalah aplikasi web untuk kontraktor utama menengah dan owner proyeknya:

- menyiapkan kontrak, SOV/BOQ, kebijakan komersial, dan addendum;
- mengukur progres kumulatif per item (opname);
- menyusun pengajuan pembayaran dengan approval internal;
- owner menyertifikasi angka per item, lalu sertifikat & invoice terbit otomatis;
- melacak DP, retensi, pembayaran, piutang, dan aging;
- menyimpan dokumen immutable yang bisa diverifikasi publik.

## 2. Persona dan job to be done

| Persona | Job utama |
| --- | --- |
| QS (Quantity Surveyor) | "Saat periode tutup, saya ingin mengisi opname kumulatif dan menyusun klaim tanpa menghitung ulang spreadsheet." |
| Project Manager | "Saya ingin memastikan angka klaim & addendum benar sebelum dikirim ke owner." |
| Finance AR | "Saya ingin menerbitkan sertifikat, mencatat uang masuk, dan tahu siapa yang belum bayar." |
| Owner Reviewer | "Saya ingin mereview klaim dengan angka kumulatif yang jelas dan menyertifikasi tanpa tanda tangan di PDF yang bisa diedit." |
| Contractor Admin | "Saya ingin mengatur pengguna, kebijakan, dan pajak dengan jejak audit." |

## 3. User journey

### 3.1 Setup kontrak (Admin + QS)

1. Admin membuat proyek, mengisi organisasi owner.
2. QS membuat kontrak draft: nomor, judul, tanggal, masa pemeliharaan.
3. QS menambah item SOV manual atau impor CSV/XLSX (preview → commit).
4. QS memilih preset kebijakan (Swasta/Pemerintah), menyesuaikan nilai, melihat validasi.
5. Admin mengaktivasi kontrak; sistem membuat entri DP `ESTABLISHED` dan mengunci kontrak.

### 3.2 Siklus bulanan (QS → PM → Finance → Owner)

1. Finance membuat periode baru (`OPEN`) dan QS membuka pengukuran.
2. QS mengisi progres kumulatif per item → simpan draft → PM konfirmasi.
3. QS membuat pengajuan draft (klaim prefill dari earned) → tambah adjustment bila ada → submit.
4. PM approve → Finance approve (four-eyes) → status `OWNER_REVIEW`; dokumen pengajuan dibuat.
5. Owner Reviewer membuka detail, menyesuaikan angka tersertifikasi bila perlu (dengan alasan) → `CERTIFY`.
6. Sistem menerbitkan sertifikat & invoice, posting ledger DP/retensi, membuat PDF + hash.
7. Finance mencatat pembayaran & alokasi; status sertifikat menjadi `PARTIALLY_PAID`/`PAID`.
8. Setelah semua pengajuan selesai, Finance menutup periode; siklus berlanjut ke periode berikutnya.

### 3.3 Revisi pengajuan

1. PM/Finance/Owner meminta perubahan dengan komentar.
2. Status `CHANGES_REQUESTED`; pembuat membuat revisi (nomor revisi naik), isi lama tetap tersimpan.
3. Revisi diajukan ulang: approval internal diulang → `OWNER_REVIEW` → owner decide.

### 3.4 Addendum

1. QS membuat draft addendum dengan baris tambah/kurang.
2. Submit → PM approve → Finance approve → Owner Reviewer setujui / minta perubahan / tolak.
3. Jika approve: versi kontrak & SOV baru dibuat, cap variasi diperiksa, draft pengajuan lama menjadi stale.

### 3.5 Retensi & serah terima

1. Finance mencatat event PHO (dan nanti FHO); status `PENDING_OWNER`.
2. Owner Reviewer mengonfirmasi event.
3. Finance menerbitkan sertifikat pelepasan retensi; ledger retensi berkurang; invoice menjadi piutang.

## 4. Peta halaman

**Publik**: landing, `/verify/{code}`, login, register (kontraktor), terima undangan (`/invite/{token}`).

**Kontraktor** (navigasi sesuai role): dashboard (antrean & peringatan), proyek, detail proyek (ringkasan, kontrak & SOV, addendum, periode, pengukuran, pengajuan, sertifikat, retensi & DP, pembayaran, piutang, dokumen, audit), antrean approval, notifikasi, pengaturan (pengguna, undangan owner, preset, tax rule set, profil organisasi).

**Owner**: ringkasan proyek, antrean persetujuan, detail pengajuan (review & sertifikasi), kontrak & addendum, sertifikat & invoice, event PHO/FHO, riwayat aktivitas, notifikasi.

Detail tata letak & sistem visual ada di `DESIGN.md` (dibuat sebelum implementasi frontend).

## 5. Functional requirements

Prioritas: `M` must, `S` should, `C` could.

### 5.1 Identitas, organisasi, akses

| ID | Requirement | Prioritas |
| --- | --- | --- |
| PRD-IDN-01 | Registrasi organisasi kontraktor + user Admin pertama; login/logout/`me`; Argon2id; session cookie HttpOnly | M |
| PRD-IDN-02 | Switch organisasi aktif untuk user multi-org; navigasi & aksi mengikuti role di org aktif | M |
| PRD-IDN-03 | Admin melihat daftar anggota, mengubah role (multi-role), melepas anggota (bukan Admin terakhir) | M |
| PRD-IDN-04 | Undangan owner: buat (email, org owner, role, proyek), cabut, status; terima via token (daftar akun bila perlu) → membuat membership org owner + `project_owner_access` proyek; token hash, 7 hari, sekali pakai | M |
| PRD-IDN-05 | Ubah nama profil & kata sandi | S |
| PRD-IDN-06 | Resource tenant lain → 404; halaman tanpa izin menampilkan pesan aman tanpa membocorkan data | M |

### 5.2 Proyek dan kontrak

| ID | Requirement | Prioritas |
| --- | --- | --- |
| PRD-PRJ-01 | Admin membuat/mengubah proyek (kode unik, nama, lokasi, owner org) | M |
| PRD-PRJ-02 | Daftar & detail proyek dengan ringkasan status kontrak/termin | M |
| PRD-CON-01 | Membuat/mengubah kontrak draft: nomor, judul, tanggal, masa pemeliharaan (owner org diatur di proyek — PRD-PRJ-01) | M |
| PRD-CON-02 | SOV manual saat draft: tambah/ubah/hapus item `QUANTITY`/`WEIGHT`, validasi CT-01..CT-04 | M |
| PRD-CON-03 | Impor SOV CSV/XLSX: unggah, preview (baris valid/error + total), commit atomik, tolak duplikat/kode bentrok | M |
| PRD-CON-04 | Editor kebijakan: pilih preset (Swasta/Pemerintah), ubah field, validasi termasuk batas DP Pemerintah & jumlah release 100% | M |
| PRD-CON-05 | Aktivasi kontrak: validasi total & kebijakan, kunci kontrak, buat entri DP `ESTABLISHED` | M |
| PRD-CON-06 | Tampilan kontrak & semua versi (baseline/addendum), SOV per versi, snapshot kebijakan | M |
| PRD-CON-07 | Menutup kontrak (`ACTIVE → CLOSED`) oleh Contractor Admin setelah prasyarat CT-19 (FHO terkonfirmasi, semua periode CLOSED, tidak ada pengajuan berjalan, saldo retensi 0); konfirmasi eksplisit, idempotent, audit; setelah CLOSED tidak ada periode/pengajuan baru | M |

### 5.3 Addendum / change order

| ID | Requirement | Prioritas |
| --- | --- | --- |
| PRD-CO-01 | Buat/ubah draft addendum: judul, alasan, baris tambah/kurang (`WEIGHT` negatif), validasi kode baru & amount | M |
| PRD-CO-02 | Submit addendum ke approval internal PM → Finance lalu keputusan Owner Reviewer (`APPROVE` / `REQUEST_CHANGES` / `REJECT`, komentar wajib untuk dua yang terakhir) | M |
| PRD-CO-03 | Approval owner membuat versi kontrak baru; cap variasi `BLOCK`/`WARN`; item baru masuk SOV; draft pengajuan lama stale | M |
| PRD-CO-04 | Daftar/detail addendum dengan riwayat keputusan dan dokumen PDF saat approved | M |

### 5.4 Periode termin

| ID | Requirement | Prioritas |
| --- | --- | --- |
| PRD-PER-01 | Membuat periode (label, tanggal, cutoff) dengan nomor urut otomatis; mengubah saat masih `OPEN` | M |
| PRD-PER-02 | Satu periode `OPEN` per kontrak; validasi urutan & tidak tumpang tindih | M |
| PRD-PER-03 | Tutup periode dengan prasyarat PG-04, konfirmasi eksplisit; kunci seluruh data periode | M |
| PRD-PER-04 | Melihat daftar periode `OPEN`/`CLOSED` beserta status pengukuran & pengajuan | M |
| PRD-PER-05 | Tidak ada reopen; UI menjelaskan koreksi data terlambat lewat periode berikutnya | M |

### 5.5 Pengukuran progres

| ID | Requirement | Prioritas |
| --- | --- | --- |
| PRD-MSR-01 | Membuka pengukuran draft untuk periode `OPEN`, prefill dari revisi `CONFIRMED` sebelumnya (atau 0) | M |
| PRD-MSR-02 | Mengisi & menyimpan baris kumulatif per item (`cum_qty`/`cum_percent_bp`) dengan validasi range PG-06 | M |
| PRD-MSR-03 | PM mengonfirmasi pengukuran; validasi PG-06..PG-09; revisi lama menjadi `SUPERSEDED` | M |
| PRD-MSR-04 | Revisi pengukuran `CONFIRMED` selama periode `OPEN` dengan alasan; riwayat revisi terlihat | M |
| PRD-MSR-05 | Pengajuan draft yang merujuk pengukuran lama ditandai stale dan dapat di-refresh | M |
| PRD-MSR-06 | Tampilan earned kumulatif per item & total, bobot item, progress fisik proyek | M |

### 5.6 Pengajuan pembayaran

| ID | Requirement | Prioritas |
| --- | --- | --- |
| PRD-APP-01 | Membuat pengajuan draft untuk periode `OPEN` dengan pengukuran `CONFIRMED`; klaim prefill = earned | M |
| PRD-APP-02 | Mengubah klaim kumulatif per item dalam batas `prev_certified ≤ claimed ≤ earned`; simpan draft | M |
| PRD-APP-03 | Menambah/mengubah/menghapus adjustment draft: kategori, deskripsi, amount, `affectsInvoiceDpp`, referensi sertifikat, metadata | M |
| PRD-APP-04 | Preview estimasi klaim (ringkasan engine dengan asumsi sertifikasi penuh) diberi label jelas "estimasi" | S |
| PRD-APP-05 | Submit pengajuan: validasi stale, membuat approval request internal, membekukan revisi | M |
| PRD-APP-06 | Revisi setelah `CHANGES_REQUESTED` (internal/owner): nomor revisi naik, alasan wajib, approval diulang | M |
| PRD-APP-07 | Membatalkan pengajuan (`CANCELLED`) sebelum keputusan owner — termasuk selama `OWNER_REVIEW` selama belum ada keputusan; pengajuan `REJECTED`/`CANCELLED` memungkinkan pengajuan baru di periode sama | M |
| PRD-APP-08 | Daftar & detail pengajuan: status timeline, baris, adjustment, riwayat revisi, dokumen, tautan sertifikat | M |

### 5.7 Approval internal

| ID | Requirement | Prioritas |
| --- | --- | --- |
| PRD-APR-01 | Antrean approval internal untuk PM/Finance berisi pengajuan & addendum yang menunggu langkah mereka | M |
| PRD-APR-02 | Aksi `APPROVE`, `REQUEST_CHANGES`, `REJECT` dengan komentar wajib untuk dua aksi terakhir; four-eyes | M |
| PRD-APR-03 | Approval engine reusable untuk `PAYMENT_APPLICATION` & `CHANGE_ORDER`; menampilkan langkah & aktor | M |
| PRD-APR-04 | Setelah langkah terakhir disetujui: status domain → `OWNER_REVIEW`, dokumen pengajuan/addendum dibuat, notifikasi terkirim | M |
| PRD-APR-05 | Keputusan konkuren: satu menang, lainnya `APPROVAL_STALE` (409); idempotency key dihormati | M |

### 5.8 Sertifikasi owner

| ID | Requirement | Prioritas |
| --- | --- | --- |
| PRD-CRT-01 | Antrean owner: pengajuan `OWNER_REVIEW`, addendum `OWNER_REVIEW`, event PHO/FHO `PENDING_OWNER` | M |
| PRD-CRT-02 | Detail review: tabel kumulatif (prev, klaim, earned), input certified per item ≤ klaim, alasan wajib bila menurunkan, ringkasan angka | M |
| PRD-CRT-03 | `REQUEST_CHANGES` & `REJECT` dengan alasan; status pengajuan sesuai state machine | M |
| PRD-CRT-04 | `CERTIFY`: engine dijalankan, sertifikat & invoice terbit atomik, ledger diposting, dokumen `PENDING` | M |
| PRD-CRT-05 | Lihat & unduh sertifikat/invoice; status dokumen (`PENDING`/`READY`/`FAILED`) terlihat | M |
| PRD-CRT-06 | Riwayat sertifikasi per item & daftar sertifikat kontrak (progress & retention release) | M |

### 5.9 Billing engine

| ID | Requirement | Prioritas |
| --- | --- | --- |
| PRD-ENG-01 | Menghitung `current_work_value`, DP recovery (`PROPORTIONAL`/`FIDIC_THRESHOLD`), retensi berplafon | M |
| PRD-ENG-02 | Adjustment DPP vs post-tax; guard `INVOICE_DPP_NEGATIVE`, `NET_PAYABLE_NEGATIVE`, `NET_PAYABLE_ZERO` | M |
| PRD-ENG-03 | PPN & PPh dari tax rule set berdasarkan tanggal pajak; collector & withholding sesuai policy | M |
| PRD-ENG-04 | Determinisme, half-up per baris, konservasi total; golden cases & property test | M |
| PRD-ENG-05 | Engine release retensi: target PHO/FHO, PPN hanya bila `INVOICE_DPP`, PPh dipotong | M |

### 5.10 Pajak

| ID | Requirement | Prioritas |
| --- | --- | --- |
| PRD-TAX-01 | Admin melihat, menambah, dan mengubah tax rule set yang belum pernah dipakai; validasi rentang tidak tumpang tindih | M |
| PRD-TAX-02 | Lookup rule set berdasarkan tanggal pajak; error jelas bila tidak ada | M |
| PRD-TAX-03 | Sertifikat menyalin rule set id & tarif ke snapshot; rule set terpakai tidak dapat diedit | M |

### 5.11 Retensi, DP, dan serah terima

| ID | Requirement | Prioritas |
| --- | --- | --- |
| PRD-RET-01 | Mencatat event PHO/FHO (`PENDING_OWNER`) dengan validasi urutan & tanggal | M |
| PRD-RET-02 | Owner Reviewer mengonfirmasi/menolak event PHO/FHO di portal | M |
| PRD-RET-03 | Finance menerbitkan sertifikat pelepasan retensi: hitung amount, ledger `RELEASED`, pajak, invoice/piutang | M |
| PRD-RET-04 | Halaman ledger retensi: entri, saldo, cap kumulatif, riwayat release | M |
| PRD-RET-05 | Menolak release ganda, tidak eligible, atau `NOTHING_TO_RELEASE` | M |
| PRD-DP-01 | Halaman ledger DP: `advance_amount`, entri, saldo, riwayat recovery | M |
| PRD-DP-02 | Ringkasan DP (terpakai/sisa) tampil pada ringkasan proyek & sertifikat | S |

### 5.12 Pembayaran dan piutang

| ID | Requirement | Prioritas |
| --- | --- | --- |
| PRD-PAY-01 | Mencatat pembayaran (amount, tanggal, referensi, metode, catatan) | M |
| PRD-PAY-02 | Alokasi pembayaran ke satu/banyak sertifikat secara parsial; menampilkan unallocated credit | M |
| PRD-PAY-03 | Reversal alokasi dengan alasan; void pembayaran hanya bila tanpa alokasi aktif | M |
| PRD-PAY-04 | Status bayar sertifikat turunan (`UNPAID`/`PARTIALLY_PAID`/`PAID`) | M |
| PRD-PAY-05 | Daftar pembayaran & riwayat alokasi per kontrak | M |
| PRD-PAY-06 | Menolak over-allocation, lintas kontrak, dan duplikasi retry (idempotency) | M |
| PRD-AR-01 | Register piutang per sertifikat: net payable, terbayar, outstanding, due date | M |
| PRD-AR-02 | Laporan aging per tanggal (current, 1–30, 31–60, 61–90, >90) dengan filter proyek/kontrak | M |
| PRD-AR-03 | Ekspor CSV register piutang & aging (Finance AR, Contractor Admin) | S |

### 5.13 Laporan & dashboard

| ID | Requirement | Prioritas |
| --- | --- | --- |
| PRD-RPT-01 | Ringkasan proyek: earned vs certified vs paid, underbilling, DP tersisa, retensi ditahan, AR outstanding | M |
| PRD-RPT-02 | Ekspor CSV ringkasan proyek & daftar underbilling per item | S |
| PRD-RPT-03 | Dashboard exception-first: antrean approval, pengajuan stale, sertifikat jatuh tempo, retensi siap dilepas, event PHO/FHO menunggu, draft belum selesai | S |

### 5.14 Dokumen & verifikasi

| ID | Requirement | Prioritas |
| --- | --- | --- |
| PRD-DOC-01 | Nomor & urutan dokumen per kontrak: `PA`, `PC`, `INV`, `CO` (termasuk release certificate) | M |
| PRD-DOC-02 | Snapshot + hash; worker menghasilkan PDF & mengunggah ke object storage; status `PENDING`/`READY`/`FAILED`; retry | M |
| PRD-DOC-03 | Daftar dokumen per entitas & unduhan via signed URL terotorisasi | M |
| PRD-DOC-04 | Halaman verifikasi publik `/verify/{code}` + QR pada dokumen; hanya metadata & hash | M |
| PRD-DOC-05 | Isi minimum dokumen sesuai dokumen 06 §5.3 | M |
| PRD-DOC-06 | Dokumen `READY` immutable dan tidak ditimpa; perbaikan dokumen menerbitkan revisi dokumen baru (`revision + 1`, `verification_code` baru, alasan wajib & audit); `snapshotSha256` otoritatif untuk isi, `pdfSha256` untuk file revisi | M |
| PRD-DOC-07 | Owner hanya dapat mengakses dokumen proyeknya yang sudah terkirim/terbit | M |

### 5.15 Portal owner

| ID | Requirement | Prioritas |
| --- | --- | --- |
| PRD-POR-01 | Ringkasan proyek versi owner (tanpa draft/audit internal) | M |
| PRD-POR-02 | Antrean review owner terhubung ke aksi sertifikasi/addendum/PHO-FHO | M |
| PRD-POR-03 | Halaman kontrak & addendum (versi, SOV, dokumen) untuk owner | M |
| PRD-POR-04 | Halaman sertifikat & invoice beserta status pembayaran | M |
| PRD-POR-05 | Riwayat aktivitas proyek khusus owner (submit, keputusan, sertifikat, pembayaran) | S |
| PRD-POR-06 | Navigasi owner terpisah; menu & data internal kontraktor tidak terlihat | M |

### 5.16 Notifikasi, audit, konfigurasi

| ID | Requirement | Prioritas |
| --- | --- | --- |
| PRD-NOT-01 | Notifikasi in-app dengan unread count dan tandai dibaca | S |
| PRD-NOT-02 | Email undangan via adapter Resend opsional; fallback tautan undangan untuk dev | S |
| PRD-NOT-03 | Event notifikasi: submit, changes requested, certified, addendum, PHO/FHO, pembayaran | S |
| PRD-AUD-01 | Daftar audit trail dengan filter entitas/aktor/aksi/tanggal & detail metadata | M |
| PRD-AUD-02 | Ekspor audit CSV | C |
| PRD-AUD-03 | Audit append-only; tidak ada API edit/hapus; aksi konfigurasi tercatat | M |
| PRD-ADM-01 | Admin melihat preset kebijakan seed & membuat/mengubah preset custom | S |
| PRD-ADM-02 | Profil organisasi (nama, alamat opsional, NPWP opsional) | C |

### 5.17 UX dan demo

| ID | Requirement | Prioritas |
| --- | --- | --- |
| PRD-UX-01 | Landing page jujur tentang produk & tautan demo/repo; tanpa klaim/testimoni fiktif | S |
| PRD-UX-02 | Bahasa Indonesia; format angka & tanggal `id-ID`; nominal rata kanan, tabular | M |
| PRD-UX-03 | State loading/empty/error menjelaskan langkah berikutnya; error validasi menunjuk field | M |
| PRD-UX-04 | Responsif desktop/mobile; target WCAG 2.1 AA; axe 0 pelanggaran critical/serious pada rute utama | S |
| PRD-UX-05 | Identitas visual & maskot tupai sesuai `DESIGN.md` | S |
| PRD-DEMO-01 | Seed deterministik: kontraktor + 2 owner org + proyek swasta & pemerintah + siklus terisi | S |
| PRD-DEMO-02 | Skrip reset seed & akun demo terdokumentasi di runbook | S |

## 6. Non-functional (ringkas; detail di SRS)

- API NestJS + PostgreSQL; semua angka dihitung server; web tidak menghitung engine.
- IDR integer; tidak ada float untuk uang; waktu GMT+7 untuk tanggal bisnis.
- Konkurensi & idempotensi untuk submit/approve/certify/release/payment/close.
- Cross-tenant 404; session cookie + CSRF/Origin; rate limit auth; body limit.
- Observability: log terstruktur tanpa PII, `/healthz`, `/readyz`, `/metrics`.
- Web: Next.js App Router, TypeScript strict, MUI, TanStack Query, RHF + Zod, tipe generated dari OpenAPI.
- Deploy: Vercel + Railway + Neon + Cloudflare R2; lokal Docker Compose + S3Mock.

## 7. Di luar scope v1

Lihat `00-project-brief.md` §6 dan `07-decision-log.md` D-22. Tidak ada fitur yang boleh ditambahkan tanpa keputusan produk baru di decision log.

## 8. Traceability

Setiap ID PRD dipetakan ke requirement SRS (`10-srs.md`), test (`14-test-strategy.md`), dan acceptance (`15-acceptance.md`). Domain rule ID (`CT-*`, `PG-*`, `BL-*`, `DP-*`, `RT-*`, `PY-*`, `AR-*`, `AC-*`, `AP-*`, `DOC-*`, `AU-*`) dirujuk oleh test masing-masing.
