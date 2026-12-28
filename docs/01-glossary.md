# Glossary — Situpay

> Status: draft (v0.1, 2026-12-28)
> Aturan: istilah domain hanya didefinisikan di sini. Dokumen lain merujuk istilah ini.

## 1. Organisasi, pengguna, akses

| Istilah | Padanan Inggris | Definisi |
| --- | --- | --- |
| Organisasi kontraktor | Contractor organization / tenant | Badan usaha kontraktor utama yang berlangganan Situpay. Pemilik data proyek, kontrak, dan dokumen internal. |
| Organisasi owner | Owner organization | Organisasi klien/pemberi kerja yang menjadi pihak kedua kontrak. Akses hanya ke proyek yang terhubung ke organisasinya. |
| Keanggotaan | Membership | Relasi user ↔ organisasi dengan satu atau lebih role. |
| Contractor Admin | — | Role pengelola organisasi: pengguna, undangan, preset, tax rule set, proyek, aktivasi kontrak. |
| Quantity Surveyor (QS) | Quantity Surveyor | Role pengukur progres, penyusun SOV, draft pengajuan, dan addendum. |
| Project Manager (PM) | Project Manager | Role konfirmasi pengukuran, approval internal, addendum, monitoring komersial. |
| Finance AR | Finance / AR | Role approval internal keuangan, penerbitan sertifikat/invoice, pembayaran, AR, tutup periode. |
| Owner Reviewer | Owner reviewer / certifier | Role owner yang menyertifikasi, meminta revisi, menolak pengajuan, menyetujui addendum, dan mengonfirmasi PHO/FHO. |
| Owner Viewer | Owner viewer | Role owner read-only untuk proyeknya. |
| Four-eyes | Separation of duties | Aktor yang sama tidak boleh menyelesaikan dua langkah approval berurutan pada entitas yang sama. |

## 2. Proyek dan kontrak

| Istilah | Padanan Inggris | Definisi |
| --- | --- | --- |
| Proyek | Project | Unit kerja kontraktor; punya satu owner org dan (v1) satu kontrak aktif. |
| Kontrak | Contract | Perjanjian kerja konstruksi antara kontraktor dan owner; memiliki nomor, kode, nilai, kebijakan, versi SOV, dan status `DRAFT → ACTIVE → CLOSED`. |
| Versi kontrak | Contract version | Snapshot kontrak pada nomor versi tertentu. Versi 0 = baseline; versi N+1 dibuat saat addendum disetujui. Menyimpan nilai kontrak dan snapshot kebijakan. |
| Nilai kontrak | Contract sum | Jumlah nilai seluruh item SOV aktif (setelah addendum), dalam rupiah sebelum PPN. |
| SOV / BOQ | Schedule of Values / Bill of Quantities | Daftar item pekerjaan beserta satuan, volume, harga satuan/nilai, dan cara pengukurannya. |
| Item SOV | SOV item | Satu baris pekerjaan beridentitas stabil (`item_id` + `code`). Item tidak diubah setelah kontrak aktif; perubahan lewat addendum (item baru). |
| Mode pengukuran `QUANTITY` | Quantity measurement | Progres diukur volume kumulatif; nilai = qty × harga satuan. |
| Mode pengukuran `WEIGHT` | Weighted / lump-sum measurement | Progres diukur persen kumulatif (basis poin) dari nilai item; nilai = persen × `amount` item. Dipakai untuk lump-sum dan baris kurang (negatif). |
| Bobot | Weight | Porsi nilai item terhadap nilai kontrak: `amount / contract_sum × 100%`; turunan, bukan fakta. |
| Kebijakan kontrak | Contract policy | Aturan komersial kontrak yang dibekukan saat aktivasi: DP, retensi, profil pajak, termin pembayaran, denda, cap variasi, pembulatan. |
| Preset kebijakan | Policy preset | Templat nilai kebijakan: `PRIVATE_DEFAULT` dan `GOVERNMENT_PERPRE46_2025`. Nilai final tetap dikonfirmasi per kontrak. |
| Addendum / change order | Variation order / change order | Perubahan kontrak yang disetujui: menambah/mengurangi item SOV, menghasilkan versi kontrak baru. |
| Baris kurang | Deductive line | Item SOV bernilai negatif (mode `WEIGHT`) sebagai baris tersendiri; tidak mengurangi baris dasar. |
| Cap variasi | Variation cap | Batas kenaikan nilai kontrak akibat addendum terhadap nilai baseline (mis. 10% untuk preset Pemerintah). |
| Kategori penyedia | Provider category | Klasifikasi untuk preset Pemerintah: `UMK`, `NON_UMK`, `KONSULTAN`, `MULTIYEAR`; menentukan batas DP. |

## 3. Progres dan periode

| Istilah | Padanan Inggris | Definisi |
| --- | --- | --- |
| Periode termin | Billing period | Periode penagihan per kontrak (default bulanan) dengan `start_date`, `end_date`, `cutoff_date`, status `OPEN → CLOSED`. |
| Cutoff | Cutoff date | Tanggal batas pengukuran dan pengajuan periode. |
| Opname / pengukuran | Progress measurement / valuation | Fakta progres kumulatif per item SOV pada suatu periode, diinput QS dan dikonfirmasi PM. Memiliki status `DRAFT → CONFIRMED`; revisi membentuk nomor revisi baru, revisi lama `SUPERSEDED`. |
| Earned value | Earned value | Nilai pekerjaan kumulatif yang sudah terukur dan dikonfirmasi: `Σ earned_value_cum(item)`. Sumber kebenaran underbilling. |
| Nilai earned kumulatif | Cumulative earned value | Nilai earned per item sampai cutoff; untuk `QUANTITY`: round(qty_cum × unit_rate); untuk `WEIGHT`: round(amount × percent_cum_bp / 10000). |
| Underbilling | Underbilling | Pekerjaan earned yang belum disertifikasi. Dihitung per item dalam satuan progres (`progress_gap = earned_progress − certified_progress ≥ 0`); nilai rupiahnya `earned_cum_value − certified_cum_value` (positif untuk item pekerjaan, negatif untuk baris kurang). Laporan memisahkan `unbilled_work_total` dan `unbilled_deduction_total`. Turunan. |
| Overbilling | Overbilling | Kondisi sertifikasi melebihi earned. Dicegah sebagai invariant (progres tersertifikasi per item ≤ earned, dibandingkan dalam satuan progres qty/bp — berlaku juga untuk baris kurang). |
| Tutup periode | Period close | Transisi `OPEN → CLOSED` yang mengunci pengukuran, pengajuan, dan sertifikat periode tersebut. Tidak ada reopen di v1. |

## 4. Tagihan, sertifikasi, pajak

| Istilah | Padanan Inggris | Definisi |
| --- | --- | --- |
| Payment application | Payment application / progress claim | Pengajuan pembayaran kontraktor untuk satu periode; punya identitas tetap, nomor, banyak revisi, dan status approval. |
| Revisi pengajuan | Application revision | Snapshot isi pengajuan (versi SOV, revisi pengukuran, klaim kumulatif per item, ringkasan). Revisi baru dibuat saat mengubah pengajuan sebelum sertifikasi; revisi lama tetap tersimpan. |
| Klaim kumulatif | Claimed cumulative | Volume/persentase kumulatif per item yang diklaim kontraktor. Syarat: `prev_certified ≤ claimed ≤ earned`. |
| Sertifikasi owner | Certification | Keputusan Owner Reviewer atas pengajuan: angka kumulatif tersertifikasi per item (`≤ klaim`), minta perubahan, atau tolak. |
| Tersertifikasi kumulatif | Certified cumulative | Volume/persentase kumulatif per item yang disertifikasi; dasar perhitungan sertifikat dan baseline periode berikutnya. |
| Payment Certificate | Payment certificate / sertifikat pembayaran | Dokumen immutable berisi nilai pekerjaan periode ini, potongan DP, retensi, adjustment, PPN, PPh, dan net payable. Jenis: `PROGRESS`, `RETENTION_RELEASE`. |
| Nilai pekerjaan periode | Current work value | `Σ (certified_cum_value − previous_certified_cum_value)` untuk periode sertifikat. |
| Billing DPP | Invoice DPP | Dasar penagihan: `current_work_value − advance_recovery − retention_withheld + adjustment_affecting_dpp`. |
| Tax DPP | Tax DPP | Dasar pengenaan pajak sesuai kebijakan: `INVOICE_DPP` atau `CERTIFIED_WORK_VALUE`. Dipisahkan dari billing DPP. |
| Uang muka (DP) | Advance payment | Pembayaran di muka dari owner; jumlahnya ditetapkan saat aktivasi (`advance_amount = round(percent × nilai kontrak baseline)`). |
| Amortisasi / recovery DP | Advance recovery | Pengembalian DP yang dipotong dari sertifikat progres. Metode: `PROPORTIONAL` (persentase DP × nilai pekerjaan periode) atau `FIDIC_THRESHOLD` (persentase tetap per sertifikat setelah ambang nilai tersertifikasi kumulatif). |
| Retensi | Retention | Bagian pembayaran yang ditahan owner; ditambahkan ke ledger retensi dengan plafon kumulatif. |
| Ledger retensi | Retention ledger | Catatan append-only `WITHHELD` (+) dan `RELEASED` (−) per kontrak; saldo = jumlah entri. |
| Pelepasan retensi | Retention release | Pencairan retensi lewat `RETENTION_RELEASE` certificate setelah event PHO/FHO sesuai kebijakan. |
| PPN | Value-added tax (VAT) | Pajak pertambahan nilai; dihitung dari `tax_dpp × ppn_rate × dpp_factor` (mis. 12% × 11/12). `ppn_collector`: `CONTRACTOR` (menagih ke owner) atau `OWNER_GOVERNMENT` (owner memungut sendiri). |
| PPh final | Final income tax (construction services) | PPh Pasal 4 ayat (2) jasa konstruksi; tarif menurut kategori SBU di tax rule set; dipotong owner bila `pph_withheld_by_owner`. |
| Tax rule set | Tax rule set | Himpunan tarif berversi dengan `effective_from`/`effective_to`. Sertifikat memakai rule set yang berlaku pada tanggal pajak dan menyimpan snapshot tarifnya. |
| Adjustment | Adjustment | Baris koreksi/tambahan/potongan pada pengajuan (`affects_invoice_dpp` true/false), wajib beralasan; contoh: koreksi periode lalu, denda keterlambatan, credit note. |
| Net payable | Net payable | Jumlah yang harus dibayar owner: `invoice_dpp + PPN yang ditagihkan − PPh dipotong + adjustment post-tax`. |
| Invoice | Invoice / tagihan | Dokumen tagihan yang diturunkan dari sertifikat; nomor invoice dan jatuh tempo mengikuti kebijakan. Bukan faktur pajak. |
| Faktur pajak | Tax invoice | Dokumen pajak resmi (e-Faktur/Coretax); di luar scope v1 (tidak dibuat/diintegrasikan). |
| Denda keterlambatan | Late completion penalty | Potongan `per_mille_per_day` dari nilai kontrak (atau sesuai kebijakan), dengan cap opsional; dicatat sebagai adjustment. |

## 5. Pembayaran, piutang, serah terima

| Istilah | Padanan Inggris | Definisi |
| --- | --- | --- |
| Pembayaran | Payment | Uang yang diterima kontraktor dari owner; dicatat dengan tanggal, jumlah, referensi, metode. |
| Alokasi pembayaran | Payment allocation | Relasi jumlah pembayaran ke satu atau lebih sertifikat; total alokasi ≤ jumlah pembayaran dan ≤ sisa piutang sertifikat. |
| Piutang | Account receivable | `net_payable` sertifikat yang belum dibayar. Status sertifikat: `UNPAID`, `PARTIALLY_PAID`, `PAID`. |
| AR aging | Accounts receivable aging | Pengelompokan piutang berdasarkan umur jatuh tempo: current, 1–30, 31–60, 61–90, >90 hari; turunan pada tanggal laporan. |
| PHO | Provisional Handover (BAST PHO) | Serah terima pertama; event tercatat yang dapat memicu pelepasan retensi sesuai kebijakan. |
| FHO | Final Handover (BAST FHO) | Serah terima akhir setelah masa pemeliharaan; memicu pelepasan sisa retensi. |
| Masa pemeliharaan | Defect liability period | Periode setelah PHO sampai FHO; disimpan di kontrak. |

## 6. Dokumen, portal, audit

| Istilah | Padanan Inggris | Definisi |
| --- | --- | --- |
| Snapshot dokumen | Document snapshot | Salinan immutable data + hasil render pada saat dokumen diterbitkan; disimpan bersama hash SHA-256. |
| Verification code | Verification code | Kode unik pada QR/URL verifikasi publik dokumen; menampilkan metadata dan status keaslian tanpa angka sensitif. |
| Portal owner | Owner portal | Antarmuka owner untuk review pengajuan, sertifikasi, dokumen, dan ringkasan proyek. |
| Undangan | Invitation | Token sekali pakai (di-hash) untuk mengundang user owner ke organisasi & proyek; kedaluwarsa. |
| Audit event | Audit event | Catatan append-only: aktor, organisasi, aksi, entitas, waktu, request id, metadata; tidak bisa diubah/dihapus. |
| Idempotency key | Idempotency key | Kunci unik per aksi tulis untuk mencegah duplikasi saat retry; disimpan dengan hash payload dan respons. |
| Job | Background job | Pekerjaan async (generate PDF, kirim email) dalam tabel `jobs` yang diproses worker dengan `SKIP LOCKED`; idempotent per job. |

## 7. Prinsip representasi angka

| Istilah | Definisi |
| --- | --- |
| Rupiah integer | Semua nominal uang disimpan sebagai integer rupiah (`BIGINT`; aman di JavaScript safe integer), tanpa float. |
| Basis poin (bp) | Persentase disimpan sebagai integer basis poin: 1 bp = 0,01%; 100% = 10000 bp. |
| Desimal kuantitas/harga | `quantity` dan `unit_rate` disimpan sebagai `NUMERIC` dan dihitung dengan library desimal deterministik, lalu dibulatkan ke rupiah. |
| Half-up per baris | Pembulatan ke rupiah terdekat, 0,5 ke atas, dilakukan per baris; total = jumlah baris yang sudah dibulatkan. |
