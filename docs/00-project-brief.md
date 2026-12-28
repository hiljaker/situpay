# Project Brief — Situpay

> Status: draft (v0.1, 2026-12-28)
> Audience: owner, implementation agent, portfolio reviewer
> Depends on: riset domain 2026-12-28 (`99-references.md`)
> Feeds: glossary, domain 02–06, BRD/PRD/SRS, arsitektur

## 1. Ringkasan

Situpay adalah **construction progress billing & financial operations** untuk kontraktor utama menengah di Indonesia: *billing certification & receivables control plane*.

Situpay membantu kontraktor utama:

- menyusun pengukuran progres (opname) per item pekerjaan,
- menghitung tagihan termin secara kumulatif dan deterministik (DP, retensi, pajak, denda, koreksi),
- menerbitkan dokumen tagihan berversi yang tidak bisa diubah diam-diam,
- menjalankan approval berjenjang internal dan **sertifikasi oleh owner lintas organisasi**,
- melacak retensi, piutang, pembayaran, dan sisa uang kontrak sampai selesai.

Situpay **tidak memproses pembayaran**, **tidak memindahkan uang**, dan **bukan general ledger/ERP**. Produk menerima fakta kontrak, pengukuran, pembayaran, dan keputusan, lalu menghitung konsekuensinya.

Maskot produk adalah **tupai**: tupai menimbun untuk masa depan, sama seperti retensi dan uang muka yang harus dilacak, bukan sekadar dicatat.

## 2. Masalah

Progress billing konstruksi adalah **proses kontrak**, bukan sekadar proses akuntansi:

`opname/pengukuran → berita acara → sertifikasi → invoice → pajak → pembayaran → retensi → BAST`

Di kontraktor menengah, proses ini biasanya hidup di spreadsheet dan berkas PDF yang beredar lewat chat/email:

- **tagihan kumulatif salah**: nilai periode ini dihitung ulang dari nol atau formulanya bergeser; tagihan periode lalu tidak membawa *previous certified* dengan benar;
- **DP dan retensi salah**: amortisasi DP tidak proporsional terhadap progres, retensi tidak mentok di plafon, retensi dilepas otomatis tanpa bukti PHO/FHO;
- **pajak salah**: PPN/PPh dipotong dari basis yang berbeda tiap periode, tarif berubah tanpa versi;
- **overbilling/underbilling tidak terlihat**: pekerjaan yang sudah *earned* belum ditagih, atau sebaliknya;
- **approval dan bukti tersebar**: siapa menyetujui angka berapa, kapan, dengan alasan apa, tidak bisa ditelusuri;
- **owner tidak punya kanal resmi** untuk mereview dan menyertifikasi tagihan, sehingga siklus pembayaran panjang;
- **dokumen berubah diam-diam**: PDF yang sudah terkirim bisa diedit ulang tanpa jejak.

Riset mendukung biaya masalah ini: audit spreadsheet menemukan error pada **94%** spreadsheet dengan cell error rate rata-rata **5,1–5,2%** (Panko, 2015); survei industri konstruksi AS/AU mencatat *days sales outstanding* 55,6 hari dan 56% perusahaan mengalami *structural funding gap* (McGrathNicol, 2025); studi Indonesia menemukan keterlambatan pembayaran owner menjalar ke subkontraktor dan mengganggu cash flow (Hatmoko et al., 2022). Angka industri tersebut indikasi, bukan statistik nasional Indonesia.

Yang sudah ada di pasar: suite konstruksi lokal all-in-one (Kurvas, KontraktorOS, DataProyek, ADJOBX, GoBuild, MANPRO, Vasco) dan software akuntansi (Accurate, Zahir). Global: Procore, Autodesk Build/Payapps, Buildertrend, RIB, Kahua, CMiC, Vista. Celah yang dituju Situpay bukan "lebih banyak modul", melainkan **kedalaman kontrol billing yang dapat diaudit untuk aturan kontrak Indonesia** (DP, retensi, PPN/PPh, termin, dokumen, approval owner).

## 3. Thesis produk

> **Database menyimpan fakta kontrak, pengukuran, dan keputusan. Billing Engine murni dan deterministik menghitung konsekuensi tagihan. Dokumen terbit adalah snapshot immutable; koreksi lewat revisi dan adjustment, bukan edit.**

- **Fakta**: kontrak, versi SOV, addendum, kebijakan kontrak, pengukuran progres kumulatif, pengajuan pembayaran, sertifikasi owner, adjustment, pembayaran, event PHO/FHO.
- **Turunan (tidak pernah dipersistensi sebagai kebenaran)**: nilai pekerjaan earned, nilai tagihan periode ini, sisa DP, retensi berjalan, PPN/PPh, net payable, status AR/aging, underbilling.
- **Snapshot**: setiap dokumen terbit menyimpan salinan data + hash; mengubah fakta setelah terbit tidak mengubah dokumen lama.

## 4. Pengguna dan tenancy

Satu tenant = satu organisasi (badan usaha). Owner/klien adalah **organisasi terpisah** dengan akses per proyek yang terhubung. Keanggotaan organisasi owner saja tidak cukup: akses ke suatu proyek diberikan lewat undangan (`project_owner_access`), sehingga anggota owner org tidak otomatis melihat proyek yang tidak diundang.

### Organisasi kontraktor (tenant utama)

| Role                | Tanggung jawab utama                                                                   |
| ------------------- | -------------------------------------------------------------------------------------- |
| Contractor Admin    | Organisasi, pengguna, undangan, tax rule set, preset, proyek, aktivasi kontrak         |
| Quantity Surveyor   | SOV, pengukuran/opname kumulatif, draft pengajuan pembayaran, addendum                 |
| Project Manager     | Konfirmasi pengukuran, approval internal, addendum, monitoring komersial               |
| Finance AR          | Approval internal keuangan, penerbitan sertifikat/invoice, pembayaran, AR, tutup periode |

### Organisasi owner (tenant eksternal, project-scoped)

| Role           | Tanggung jawab utama                                                              |
| -------------- | --------------------------------------------------------------------------------- |
| Owner Reviewer | Review pengajuan, sertifikasi angka per item, minta revisi/tolak, setujui addendum, konfirmasi PHO/FHO |
| Owner Viewer   | Read-only: melihat pengajuan terkirim, sertifikat, dokumen, dan ringkasan proyek    |

Owner tidak pernah melihat draft internal kontraktor. Semua resource tenant lain mengembalikan `404`.

## 5. Scope v1

### Inti billing & kontrak

- Project & kontrak: satu kontrak aktif per proyek, IDR, kebijakan kontrak immutable sejak aktivasi.
- SOV/BOQ: baris `QUANTITY` (qty × harga satuan) dan `WEIGHT` (lump-sum, progres dalam persen); input manual + impor CSV/XLSX dengan preview dan commit atomik.
- Addendum/change order: baris tambah dan kurang (baris negatif terpisah), versi SOV baru, cap variasi divalidasi sesuai policy.
- Periode termin: satu periode `OPEN` per kontrak; pengukuran progres kumulatif (`DRAFT → CONFIRMED`, revisi dengan versi); tutup periode tanpa reopen.
- Payment application: klaim kumulatif ≤ earned, ≥ certified sebelumnya; revisi sebelum sertifikasi; approval internal PM → Finance; submit ke owner.
- Sertifikasi owner: owner menetapkan angka tersertifikasi per item (≤ klaim), minta perubahan, atau tolak; sertifikat terbit immutable.
- Billing Engine: nilai periode = kumulatif sekarang − kumulatif tersertifikasi sebelumnya; amortisasi DP (`PROPORTIONAL` / `FIDIC_THRESHOLD`); retensi dengan plafon; adjustment; PPN/PPh dari tax rule set berlaku; net payable; pembulatan half-up.
- Ledger DP & retensi terpisah; pelepasan retensi lewat event PHO/FHO yang dikonfirmasi owner.
- Piutang & pembayaran: sertifikat → invoice/receivable; catat pembayaran dan alokasi ke satu/banyak sertifikat; aging piutang turunan.
- Laporan: posisi termin proyek (earned vs certified vs paid), underbilling, retensi & DP berjalan, AR aging, ekspor CSV.

### Dokumen, approval, portal, audit

- Dokumen berversi: Payment Application, Payment Certificate (progress & retention release), Invoice, Change Order; PDF snapshot di object storage + SHA-256 + halaman verifikasi QR.
- Approval engine reusable: langkah berbasis role, berurutan, menolak aktor yang sama untuk dua langkah berurutan (four-eyes).
- Portal owner: undangan berbasis email + token, keanggotaan organisasi owner, akses hanya ke proyeknya.
- Audit trail append-only untuk aksi finansial dan konfigurasi.
- Notifikasi in-app; email undangan/notifikasi lewat adapter opsional (Resend).
- Preset kebijakan: **Swasta** dan **Pemerintah** (Perpres 46/2025 + Peraturan LKPP 3/2026) sebagai data yang bisa dikonfirmasi per kontrak.

### Platform

- Auth email + kata sandi (Argon2id, session cookie HttpOnly), RBAC, rate limit, CSRF/Origin.
- Idempotency key untuk aksi transisi; row lock + unique constraint untuk konkurensi.
- Observability: structured log tanpa PII, `/healthz`, `/readyz`, `/metrics`.
- Web: Next.js App Router, TypeScript strict, MUI, TanStack Query, React Hook Form + Zod, tipe generated dari OpenAPI.
- Bahasa UI Indonesia; kode/identifier Inggris; WCAG 2.1 AA target.

## 6. Non-goals v1

- General ledger/akuntansi penuh, jurnal double-entry, payroll/HR, procurement/inventory.
- BIM/takeoff, daily field log, RFI/submittal, foto lapangan.
- Integrasi langsung Coretax/e-Faktur/e-Bupot; integrasi API bank/payment gateway/escrow.
- Melacak sub-SOV dan pay application subkontraktor penuh (hanya non-goal; mungkin v2).
- Multi-currency/FX, e-signature pihak ketiga, lien waiver.
- S-curve/planned progress dan cash flow forecast (v1.1), rekonsiliasi mutasi bank CSV (v1.1).
- AI generatif sebagai fitur inti.
- Nasihat hukum/pajak atau klaim kepatuhan.

## 7. Batasan

- Proyek solo untuk portofolio, bukan produk komersial; data demo sintetis tanpa PII nyata.
- Aturan pajak dan regulasi berubah; dokumen mencatat asumsi per 2026-12-28 dan bukan nasihat profesional.
- Regulasi proyek pemerintah dipakai sebagai preset/benchmark; kontrak swasta bebas dan dikonfigurasi.
- Deploy: Vercel (web) + Railway (API & worker) + Neon (PostgreSQL) + Cloudflare R2 (dokumen); lokal via Docker Compose + S3Mock.
- Tidak ada deadline eksternal; urutan pengerjaan mengikuti dependensi.

## 8. Prinsip produk

1. **Correctness dan auditability di atas otomasi.** Lebih baik menolak transisi yang melanggar invariant daripada menerbitkan angka yang tidak bisa dipertanggungjawabkan.
2. **Satu sumber angka.** Semua angka finansial berasal dari API/billing engine; UI hanya menampilkan dan memformat.
3. **Kumulatif adalah kebenaran.** Nilai periode diturunkan dari selisih kumulatif; tidak ada edit diam-diam atas periode lalu.
4. **Dokumen terbit immutable.** Koreksi membuat dokumen/versi baru dengan alasan yang tercatat.
5. **Policy-driven, bukan hardcode.** DP, retensi, pajak, denda, dan cap adalah data kontrak, bukan if-else di kode.
6. **Owner adalah pihak kedua, bukan lampiran.** Sertifikasi owner adalah keputusan yang tercatat, bukan tanda tangan di PDF.

## 9. Kriteria sukses

- Golden test engine deterministik: DP proporsional & FIDIC, cap retensi, addendum negatif, koreksi, PPN/PPh swasta vs pemerintah, pembulatan konservasi.
- Invariant anti-overbilling terbukti: tidak ada sertifikasi melebihi earned; tidak ada retensi melebihi plafon; tidak ada DP recovery melebihi saldo.
- Alur end-to-end di URL publik: buat kontrak → impor SOV → opname → ajukan → owner certifikasi → sertifikat/invoice → pembayaran → tutup periode.
- Isolasi lintas tenant terbukti dengan test keamanan; dokumen terbit tidak dapat diubah.
- Gate otomatis hijau: typecheck, lint, unit, integrasi, E2E API, Playwright + axe, OpenAPI, security scan, load test.
- Case study hanya memuat angka yang diukur dengan tanggal dan environment.

## 10. Brand

- Nama: **Situpay**, ditulis utuh tanpa pemotongan.
- Tagline kerja: *"Setiap termin punya jejak."*
- Maskot: tupai — muncul fungsional di empty state, onboarding, dan halaman verifikasi dokumen; bukan dekorasi di semua tempat.
- Voice: Bahasa Indonesia yang langsung dan praktis, tanpa bahasa korporat berlebihan. Istilah domain memakai istilah lapangan (opname, berita acara, retensi, uang muka) di UI, dengan padanan Inggris di dokumen teknis.
- Arah visual ditetapkan di `DESIGN.md` terpisah sebelum implementasi frontend.

## 11. Referensi utama

Lihat `99-references.md` untuk daftar lengkap. Sumber kunci: UU 2/2017; PP 22/2020; Perpres 46/2025; Peraturan LKPP 3/2026; PMK 131/2024; PP 9/2022; publikasi DJP 2026; RICS *Interim valuations and payment* (2025), *Commercial management of construction* (2024), *Final account procedures* (2024); FIDIC Red Book 2017; AIA G702/G703; dokumentasi Procore/Autodesk Build/Kahua/CMiC; Panko (2015); CFMA Benchmarker 2026; studi Undip 2022 dan UGM 2025.
