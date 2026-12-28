# BRD — Business Requirements Document

> Status: draft (v0.1, 2026-12-28)
> Audience: owner, reviewer, implementation agent
> Depends on: 00-project-brief, 02–06 domain
> Feeds: 09-prd, 10-srs, 15-acceptance

## 1. Latar belakang bisnis

Kontraktor utama menengah di Indonesia menjalankan siklus penagihan termin yang melibatkan angka kontrak, pengukuran lapangan, sertifikasi owner, pajak, retensi, dan uang muka. Proses ini padat aturan dan kaya celah kesalahan bila dikelola di spreadsheet:

- tagihan kumulatif tidak konsisten dengan sertifikat sebelumnya;
- DP/retensi/pajak dihitung ulang manual tiap periode;
- approval tidak berjejak dan dokumen bisa berubah setelah dikirim;
- owner tidak punya kanal resmi untuk sertifikasi sehingga pembayaran tertunda;
- pekerjaan earned tidak tertagih (underbilling) dan retensi tidak terpantau.

Situpay menawarkan control plane khusus untuk proses tersebut: menghitung, menyertifikasi, menerbitkan dokumen immutable, dan melacak sampai uang diterima. Lihat bukti riset di `99-references.md`.

## 2. Stakeholder

| Stakeholder | Kepentingan | Peran di produk |
| --- | --- | --- |
| Pemilik/owner proyek (klien) | Tagihan benar, tidak overbilling, dokumen jelas, keputusan cepat | Owner Reviewer / Owner Viewer |
| Kontraktor (manajemen) | Cash flow, piutang, retensi, kepatuhan kontrak, audit | Contractor Admin |
| Quantity Surveyor / site engineer | Opname akurat, klaim sesuai progres, revisi cepat | QS |
| Project Manager | Kontrol komersial, persetujuan internal, addendum | PM |
| Finance / AR | Sertifikat, invoice, pajak, pembayaran, aging | Finance AR |
| Portfolio reviewer / recruiter | Bukti kompetensi full stack & domain | Publik (demo + case study) |

## 3. Tujuan bisnis dan metrik keberhasilan

| ID | Tujuan | Metrik (diukur, bukan klaim) |
| --- | --- | --- |
| BG-01 | Menghitung tagihan termin secara deterministik | 100% golden case engine lulus; angka dapat direproduksi dari snapshot input |
| BG-02 | Mencegah overbilling dan menampilkan underbilling | Invariant test: tidak ada sertifikasi > earned; laporan underbilling per item akurat |
| BG-03 | Menjadikan dokumen tagihan dapat diaudit | Setiap dokumen terbit punya snapshot, SHA-256, dan kode verifikasi |
| BG-04 | Menyediakan kanal sertifikasi owner yang berjejak | Alur submit → certify → sertifikat tercatat lengkap dengan aktor & waktu |
| BG-05 | Melacak uang: DP, retensi, piutang, pembayaran | Saldo ledger = hasil test; aging sesuai tanggal laporan |
| BG-06 | Menutup celah bukti full stack di CV | Proyek ter-deploy publik dengan API NestJS, web Next.js, test & docs lengkap |

## 4. Business requirements

Prioritas memakai MoSCoW (`M` must, `S` should, `C` could).

| ID | Requirement | Prioritas | Sumber domain |
| --- | --- | --- | --- |
| BR-01 | Kontrak menyimpan kebijakan komersial yang dapat dikonfigurasi (DP, retensi, pajak, termin, denda, cap variasi) dan dibekukan saat aktivasi | M | 02 |
| BR-02 | Tersedia preset Swasta dan Pemerintah (Perpres 46/2025 + LKPP 3/2026) yang tervalidasi per kontrak | M | 02 |
| BR-03 | SOV mendukung item harga satuan (`QUANTITY`) dan lump-sum berbobot (`WEIGHT`), termasuk baris kurang negatif; input manual & impor CSV/XLSX atomik | M | 02 |
| BR-04 | Perubahan kontrak (addendum) menghasilkan versi kontrak/SOV baru; cap variasi divalidasi | M | 02 |
| BR-05 | Progres diukur kumulatif per item, dikonfirmasi PM, dapat direvisi dengan alasan, dan tidak dapat turun di bawah progres tersertifikasi (dibandingkan dalam satuan progres qty/bp, berlaku juga untuk baris kurang) | M | 03 |
| BR-06 | Pengajuan pembayaran kumulatif dengan batas `prev_certified ≤ claimed ≤ earned`, revisi berversi, approval internal PM → Finance (four-eyes) | M | 04 |
| BR-07 | Owner Reviewer menyertifikasi angka per item (≤ klaim), meminta perubahan, atau menolak; sertifikat & invoice terbit otomatis | M | 04 |
| BR-08 | Billing engine menghitung nilai periode, DP recovery (`PROPORTIONAL`/`FIDIC_THRESHOLD`), retensi berplafon, adjustment, PPN, PPh, net payable, dan guard | M | 04 |
| BR-09 | Tarif pajak berasal dari tax rule set berversi berdasarkan tanggal pajak; tarif disalin ke snapshot sertifikat | M | 04 |
| BR-10 | Sertifikat terbit immutable; koreksi lewat adjustment periode berikutnya | M | 04 |
| BR-11 | Ledger DP dan retensi append-only; release retensi hanya via event PHO/FHO terkonfirmasi owner | M | 05 |
| BR-12 | Pencatatan pembayaran, alokasi ke banyak sertifikat, unallocated credit, reversal beraudit; status bayar & aging turunan | M | 05 |
| BR-13 | Portal owner lintas organisasi: antrean persetujuan, review pengajuan, dokumen, ringkasan proyek, konfirmasi PHO/FHO | M | 06 |
| BR-14 | Dokumen berversi (pengajuan, sertifikat, invoice, change order, release retensi) dari snapshot dengan PDF, SHA-256, QR verifikasi publik | M | 06 |
| BR-15 | Audit trail append-only untuk semua aksi finansial dan konfigurasi | M | 06 |
| BR-16 | Isolasi tenant: resource tenant lain mengembalikan 404; owner hanya melihat data terkirim/terbit proyeknya | M | 06 |
| BR-17 | Periode termin: satu open per kontrak; tutup periode mengunci data; tanpa reopen | M | 03 |
| BR-18 | Laporan: posisi termin (earned/certified/paid), underbilling, ledger retensi/DP, AR aging, ekspor CSV | M | 03–05 |
| BR-19 | Notifikasi in-app untuk event penting; email undangan/notifikasi opsional | S | 06 |
| BR-20 | Antarmuka web Bahasa Indonesia yang responsif, mengikuti WCAG 2.1 AA | S | 00 |
| BR-21 | Undangan owner via email + token; pengguna owner dapat mendaftar saat menerima undangan | M | 06 |
| BR-22 | Seed demo deterministik + akun demo untuk reviewer | S | 09 |
| BR-23 | Deploy publik (Vercel + Railway + Neon + R2) dengan data sintetis | S | 00 |
| BR-24 | Dokumentasi lengkap (brief → case study + ADR + referensi) dan skrip verifikasi | S | 00 |
| BR-25 | Penutupan kontrak eksplisit (`ACTIVE → CLOSED`) setelah FHO, semua periode tutup, tanpa pengajuan berjalan, dan saldo retensi nol | M | 02 |

## 5. Business rules ringkas

1. Uang selalu IDR integer; persentase basis poin; pembulatan half-up per baris; total = jumlah baris.
2. Satu proyek = satu kontrak aktif (v1); satu kontrak = satu periode `OPEN`.
3. `contract_sum` = jumlah item SOV pada versi kontrak.
4. `earned` berasal dari pengukuran `CONFIRMED`; `claimed` dan `certified` kumulatif per item.
5. `certified ≤ claimed ≤ earned`; `claimed ≥ certified sebelumnya`; `progress ≥ certified`.
6. `current_work_value = Σ(certified_cum − prev_certified_cum)`.
7. DP recovery tidak melebihi `advance_amount`; retensi kumulatif tidak melebihi `cap_amount`; release retensi tidak melebihi saldo.
8. `invoice_dpp = current_work_value − advance_recovery − retention_withheld ± adjustment DPP`.
9. PPN dari `tax_dpp` (`INVOICE_DPP` atau `CERTIFIED_WORK_VALUE`); PPh dari `invoice_dpp`; net payable = `invoice_dpp + PPN ditagihkan − PPh dipotong ± adjustment post-tax`.
10. `invoice_dpp ≥ 0` dan `net_payable > 0` untuk penerbitan semua jenis sertifikat (nol ditolak `NET_PAYABLE_ZERO`); sertifikat tidak dapat diubah.
11. Dokumen & audit append-only; hapus data finansial tidak ada.
12. Owner hanya melihat artefak yang sudah dikirim/diterbitkan untuk proyeknya; resource tenant lain → 404.

## 6. Scope dan non-goals

**In scope v1 (M)**: BR-01..BR-18, BR-21, BR-25 (lihat 00 §5).
**Should (S)**: BR-19, BR-20, BR-22, BR-23, BR-24.
**Out of scope v1**: general ledger, payroll, procurement/inventory, BIM, daily field log, RFI/submittal, Coretax API, payment gateway, API bank, impor mutasi bank (v1.1), S-curve/forecast (v1.1), multi-currency, e-sign pihak ketiga, sub-SOV penuh, AI inti, nasihat hukum/pajak.

## 7. Asumsi dan batasan

- Aturan PERPRES/LKPP/PMK/PP yang dikutip adalah data per 2026-12-28 dan akan diperbarui sebagai data (preset/tax rule set), bukan hardcode.
- Kontrak swasta bebas menentukan skema; preset Swasta hanya nilai awal.
- Produk tidak memproses uang; pembayaran dicatat setelah terjadi.
- Data synthetic; tidak ada integrasi produksi ke instansi atau bank.
- Proyek solo; kapasitas pengembangan terbatas → urutan berdasarkan dependensi.

## 8. Risiko dan mitigasi

| Risiko | Dampak | Mitigasi |
| --- | --- | --- |
| Salah tafsir aturan pajak/retensi | Angka demo menyesatkan | Data-driven flags; catatan asumsi; sumber primer; bukan nasihat pajak; validasi eksternal sebelum klaim |
| Scope creep (ERP) | Tidak selesai | Non-goals tertulis; urutan epic; v1.1 list |
| Engine bug | Sertifikat salah | Fungsi murni + golden cases + property tests + snapshot deterministik |
| Race condition (certify/payment/close) | Double certificate/alokasi | Row lock, unique constraint, idempotency key, concurrency test |
| Kebocoran lintas tenant | Data owner lain bocor | Scope query wajib, 404, test keamanan lintas tenant |
| Dokumen gagal dirender | Pengalaman buruk | Snapshot & angka tersimpan lebih dulu; job retry; status FAILED terlihat |
| Waktu pengembangan | Mundur | Prioritas MoSCoW; v1.1 backlog |

## 9. Kriteria penerimaan bisnis

- Semua BR prioritas M terpenuhi dan terverifikasi di `15-acceptance.md`.
- Demo publik dapat menjalankan satu siklus lengkap (kontrak → SOV → opname → ajukan → certify → sertifikat/invoice → bayar → tutup periode) untuk kontrak swasta dan pemerintah.
- Invariant engine, keamanan tenant, dan dokumen immutable lulus gate otomatis.
- Case study memuat angka terukur nyata (bukan target) setelah implementasi.
