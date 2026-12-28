# Domain 02 — Kontrak, SOV, dan Kebijakan Kontrak

> Status: draft (v0.1, 2026-12-28)
> Depends on: 00-project-brief, 01-glossary, 99-references
> Feeds: 03-domain-progress-valuasi, 04-domain-billing-sertifikasi, 08-brd, 09-prd, 10-srs, 12-data-model

## 1. Tujuan

Dokumen ini mendefinisikan fakta kontrak yang menjadi dasar seluruh perhitungan billing:

- struktur proyek, kontrak, dan versi kontrak;
- Schedule of Values (SOV/BOQ) dan dua mode pengukurannya;
- kebijakan kontrak (DP, retensi, profil pajak, termin, denda, cap variasi);
- preset kebijakan Swasta dan Pemerintah;
- addendum/change order dan versioning SOV.

Kontrak yang sudah aktif bersifat **append-only**: item SOV dan kebijakan tidak diubah di tempat; perubahan hanya lewat addendum yang menghasilkan versi kontrak baru.

## 2. Aggregate dan lifecycle

### 2.1 Project

| Field | Keterangan |
| --- | --- |
| `id` | UUID |
| `contractor_org_id` | Organisasi kontraktor pemilik |
| `owner_org_id` | Organisasi owner (klien), tenant terpisah |
| `code` | Kode proyek unik per organisasi kontraktor (mis. `TWR-01`) |
| `name`, `location` | Nama dan lokasi proyek |
| `status` | `ACTIVE` / `CLOSED` |
| `created_by`, `created_at`, `updated_at` | Audit dasar |

Aturan:

- `owner_org_id` wajib terisi sebelum kontrak diaktivasi.
- Satu proyek memiliki **satu kontrak** di v1. Skema data tetap mengizinkan relasi `project 1—N contract` untuk masa depan, tetapi API v1 menolak kontrak kedua pada proyek yang sama (`PROJECT_ALREADY_HAS_CONTRACT`).
- Kode proyek tidak dapat diubah setelah ada nomor dokumen yang diterbitkan.

### 2.2 Contract dan ContractVersion

| Field `contracts` | Keterangan |
| --- | --- |
| `id`, `project_id` | Identitas |
| `number` | Nomor kontrak (teks, unik per organisasi kontraktor) |
| `title` | Judul pekerjaan |
| `status` | `DRAFT` → `ACTIVE` → `CLOSED` |
| `baseline_contract_sum` | Nilai kontrak versi 0 (integer rupiah, DPP) |
| `current_version_id`, `current_version_no` | Versi aktif |
| `start_date`, `planned_completion_date` | Tanggal kontrak |
| `defect_liability_months` | Lama masa pemeliharaan (bulan) |
| `activated_at`, `activated_by` | Jejak aktivasi |
| `closed_at`, `closed_by` | Jejak penutupan kontrak (ACTIVE → CLOSED) |

| Field `contract_versions` | Keterangan |
| --- | --- |
| `id`, `contract_id`, `version_no` | `0` = baseline; `1..N` = hasil addendum |
| `contract_sum` | Jumlah `amount` seluruh item SOV yang ada pada versi ini |
| `policy` | Snapshot kebijakan kontrak (JSON tervalidasi, lihat §4) |
| `source_change_order_id` | Null untuk baseline; addendum sumber untuk versi berikutnya |
| `effective_date` | Tanggal berlaku versi (default: tanggal approval addendum) |
| `created_at`, `approved_at` | Audit |

Transisi status kontrak:

| Dari | Ke | Syarat |
| --- | --- | --- |
| `DRAFT` | `ACTIVE` | Owner org terisi; minimal 1 item SOV; `contract_sum > 0`; total item SOV = nilai yang dikonfirmasi; kebijakan valid (termasuk batas DP preset); belum ada pengajuan/sertifikat |
| `ACTIVE` | `CLOSED` | Event FHO sudah tercatat dan dikonfirmasi owner; tidak ada pengajuan berjalan; semua periode sudah `CLOSED`; saldo retensi = 0. Piutang yang belum lunas boleh tetap ada (tersedia di laporan aging); kontrak `CLOSED` tidak menerima periode/pengajuan baru. Aksi: `POST /contracts/{id}/close` oleh Contractor Admin (Idempotent), lihat CT-19 |
| `DRAFT` | dihapus | Hanya selama belum pernah diaktivasi |

Aturan aktivasi (CT-14): setelah `ACTIVE`, **kontrak, snapshot kebijakan, versi, dan item SOV tidak dapat diubah atau dihapus**. Perubahan hanya melalui addendum.

## 3. SOV — Schedule of Values

### 3.1 Item SOV

| Field | Tipe | Aturan |
| --- | --- | --- |
| `id` | UUID | Identitas stabil lintas versi kontrak |
| `contract_id` | UUID | Pemilik |
| `code` | text | Kode item (mis. `1.2.3`), unik per kontrak |
| `description` | text | Uraian pekerjaan |
| `category` | text (opsional) | Kelompok pekerjaan untuk laporan |
| `measurement_mode` | `QUANTITY` / `WEIGHT` | Cara mengukur progres |
| `unit` | text (opsional) | Satuan untuk `QUANTITY` (m3, m2, kg, ls, …) |
| `quantity` | `NUMERIC(18,4)` | Wajib untuk `QUANTITY`; `> 0` |
| `unit_rate` | `NUMERIC(18,2)` | Wajib untuk `QUANTITY`; `> 0` |
| `amount` | BIGINT rupiah | `QUANTITY`: `round_half_up(quantity × unit_rate)`; `WEIGHT`: diisi eksplisit; boleh negatif untuk baris kurang |
| `added_in_version_no` | integer | Versi kontrak yang pertama memuat item ini (`0` untuk baseline) |
| `source_change_order_id` | UUID nullable | Addendum asal untuk item non-baseline |
| `sort_order` | integer | Urutan tampilan |

Aturan item (CT-01..CT-05):

- **CT-01** — `code` unik per kontrak; tidak pernah dipakai ulang, termasuk oleh item addendum.
- **CT-02** — `QUANTITY`: `quantity > 0`, `unit_rate > 0`, `amount > 0`, dan `amount` harus sama dengan hasil pembulatan `quantity × unit_rate`.
- **CT-03** — `WEIGHT`: `quantity` dan `unit_rate` null; `amount ≠ 0`; `amount` boleh negatif (baris kurang). Baris kurang **tidak pernah** mengurangi `amount` baris dasar.
- **CT-04** — Nilai kontrak suatu versi = `Σ amount` seluruh item dengan `added_in_version_no ≤ version_no`. Nilai versi harus `> 0`.
- **CT-05** — `amount` dan `added_in_version_no` item tidak dapat diubah setelah dibuat; item tidak dapat dihapus setelah kontrak aktif.

### 3.2 Bobot

Bobot diturunkan, tidak disimpan:

```text
weight(item, version) = amount(item) / contract_sum(version)
```

Bobot hanya alat baca/laporan (mis. tampilan % bobot pada SOV dan laporan progres fisik). Laporan boleh menampilkan bobot dalam basis poin yang dibulatkan 2 desimal; angka itu bukan input perhitungan billing.

### 3.3 Nilai earned per item

Untuk pengukuran kumulatif (lihat `03-domain-progress-valuasi`):

```text
QUANTITY: earned_cum_value = round_half_up(cum_quantity × unit_rate)      ; 0 ≤ cum_quantity ≤ quantity
WEIGHT:   earned_cum_value = round_half_up(amount × cum_percent_bp / 10000) ; 0 ≤ cum_percent_bp ≤ 10000
```

- Untuk item `WEIGHT` negatif, `earned_cum_value` negatif mengikuti `amount` dan `cum_percent_bp`.
- Nilai earned kumulatif tidak pernah melebihi `amount` item (untuk item positif) atau lebih kecil dari `amount` item (untuk item negatif).

### 3.4 Impor SOV CSV/XLSX

- Format minimum kolom: `code`, `description`, `measurement_mode`, `unit`, `quantity`, `unit_rate`, `amount`, `category` (opsional), `sort_order` (opsional).
- Untuk `QUANTITY`, `amount` boleh kosong dan dihitung dari `quantity × unit_rate`; jika diisi harus cocok setelah pembulatan.
- Untuk `WEIGHT`, `amount` wajib diisi; `quantity`/`unit_rate` harus kosong.
- Maksimum 5 MB atau 5.000 baris per file; parser mendukung angka/desimal locale Indonesia (`1.234,56`) dan internasional (`1,234.56`) secara eksplisit per file.
- Alur: unggah → validasi & preview (baris valid, baris error beserta alasan, total) → commit atomik. Commit hanya jika 0 baris error; menolak file duplikat (hash file sama untuk kontrak yang sama dalam 24 jam) dan kode item yang sudah ada.
- Impor hanya boleh saat kontrak `DRAFT` atau saat menyusun addendum `DRAFT` pada addendum (menjadi baris addendum, bukan mengubah item lama).
- Preview tidak menulis data kontrak; commit membuat item dan menghitung total; semua dalam satu transaksi.

## 4. ContractPolicy

`contract_versions.policy` adalah snapshot JSON tervalidasi (schema version `1`). Semua persentase dalam basis poin (bp); nominal dalam rupiah integer.

```json
{
  "schemaVersion": 1,
  "presetCode": "PRIVATE_DEFAULT",
  "providerCategory": null,
  "advance": {
    "percentBp": 2000,
    "recoveryMethod": "PROPORTIONAL",
    "fidicThresholdBp": 1000,
    "fidicRecoveryRateBp": 2500
  },
  "retention": {
    "percentBp": 500,
    "capPercentBp": 500,
    "phoReleaseBp": 5000,
    "fhoReleaseBp": 5000
  },
  "tax": {
    "ppnCollector": "CONTRACTOR",
    "ppnBasis": "INVOICE_DPP",
    "pphCategory": "OTHER_SBU",
    "pphWithheldByOwner": true
  },
  "paymentTermsDays": 30,
  "penalty": { "perMillePerDay": 1, "capPercentBp": 500 },
  "variationCap": { "capPercentBp": 1000, "enforcement": "WARN" },
  "rounding": "PER_LINE_HALF_UP"
}
```

### 4.1 Uang muka (DP)

- `advance.percentBp` — persentase DP terhadap nilai kontrak baseline; `advance_amount = round_half_up(percentBp × baseline_contract_sum / 10000)`.
- `advance_amount` ditetapkan saat aktivasi dan **tidak berubah** ketika addendum mengubah nilai kontrak (keputusan D-05).
- `recoveryMethod`:
  - `PROPORTIONAL` — setiap sertifikat progres memotong `round_half_up(percentBp × current_work_value / 10000)`, dibatasi sisa DP.
  - `FIDIC_THRESHOLD` — pemotongan dimulai ketika nilai pekerjaan tersertifikasi kumulatif **setelah** sertifikat ini melebihi `fidicThresholdBp × contract_sum`; besar potongan `round_half_up(fidicRecoveryRateBp × current_work_value / 10000)`, dibatasi sisa DP. Mengikuti default FIDIC Red Book 2017 (10% ambang, 25% per sertifikat) yang dapat diubah di Contract Data.
- `percentBp = 0` berarti tanpa DP.
- `percentBp` dibatasi validasi preset (mis. preset Pemerintah, §5.2); batas `0..10000`.

### 4.2 Retensi

- `retention.percentBp` — persentase retensi per sertifikat progres terhadap `current_work_value`.
- `capPercentBp` — plafon **kumulatif** retensi yang pernah ditahan. Basis cap memakai **high-water mark** nilai kontrak: `cap_basis = max(contract_sum)` dari seluruh versi kontrak yang pernah aktif sampai versi yang dipakai sertifikat, sehingga `cap_amount = round_half_up(capPercentBp × cap_basis / 10000)`. Addendum yang mengurangi nilai kontrak **tidak** menurunkan plafon retensi (menjaga invariant `withheld_total ≤ cap_amount`; retensi yang sudah ditahan tidak dikembalikan).
- Retensi ditahan selama `withheld_total < cap_amount`; potongan periode ini = `min(round_half_up(percentBp × max(0, current_work_value) / 10000), cap_amount − withheld_total)`, tidak pernah negatif (lihat dokumen 04 §4.2 untuk `current_work_value ≤ 0`).
- Pelepasan retensi hanya lewat event PHO/FHO yang dikonfirmasi owner (dokumen 05) dengan target pelepasan `phoReleaseBp` dan `fhoReleaseBp`.
- Bila `percentBp > 0`, policy wajib memenuhi `phoReleaseBp + fhoReleaseBp = 10000` (seluruh retensi dilepas paling lambat FHO).
- `percentBp = 0` berarti tanpa retensi (`phoReleaseBp`/`fhoReleaseBp` harus 0).

### 4.3 Profil pajak

Tarif **tidak** disimpan di kebijakan kontrak; tarif berasal dari `tax_rule_sets` yang berlaku pada tanggal pajak sertifikat (dokumen 04). Kebijakan hanya menyimpan profil:

| Field | Nilai | Arti |
| --- | --- | --- |
| `ppnCollector` | `CONTRACTOR` \| `OWNER_GOVERNMENT` | Siapa yang memungut/menagihkan PPN. `OWNER_GOVERNMENT`: PPN tidak ditambahkan ke kas yang dibayar owner ke kontraktor; owner memungut sendiri. |
| `ppnBasis` | `INVOICE_DPP` \| `CERTIFIED_WORK_VALUE` | `INVOICE_DPP`: PPN dihitung dari billing DPP (setelah potongan DP/retensi); `CERTIFIED_WORK_VALUE`: PPN dihitung dari nilai pekerjaan tersertifikasi periode ini (termasuk bagian retensi). |
| `pphCategory` | `SMALL_SBU` \| `OTHER_SBU` \| `NO_SBU` \| `INTEGRATED_SBU` | Kategori tarif PPh final jasa konstruksi pada tax rule set. |
| `pphWithheldByOwner` | boolean | Jika true, owner memotong PPh dari pembayaran ke kontraktor. |

Contoh rule set 2026 (data seed, lihat 04 §5): PPN `rate=1200 bp`, `dpp_factor=11/12`; PPh `SMALL_SBU=175 bp`, `OTHER_SBU=265 bp`, `NO_SBU=400 bp`, `INTEGRATED_SBU=265 bp`.

### 4.4 Termin, denda, cap variasi, pembulatan

- `paymentTermsDays` (`0..180`): jatuh tempo invoice = tanggal sertifikat + `paymentTermsDays` (hari kalender).
- `penalty.perMillePerDay` (`0..100`): tarif denda keterlambatan per hari per mil (‰) dari **`contract_sum` versi kontrak yang dirujuk sertifikat** (nilai kontrak aktif setelah addendum); `capPercentBp` opsional (`null` = tanpa cap). Denda tidak dihitung otomatis di engine v1; nilai denda final dimasukkan sebagai `PENALTY` adjustment dengan bantuan kalkulator di UI (rumus `perMille × lateDays × contract_sum / 1000`, dibatasi cap bila ada). Engine hanya memvalidasi `amount` dan mencatat `lateDays` di metadata.
- `variationCap.capPercentBp` (0..10000, nullable) dan `enforcement` (`BLOCK` | `WARN` | `NONE`):
  - Variasi kumulatif = `Σ amount` seluruh baris addendum yang disetujui (bernilai positif untuk tambah, negatif untuk kurang) sejak baseline.
  - Rasio = `max(0, variasi kumulatif) / baseline_contract_sum`.
  - `BLOCK`: addendum ditolak saat approval jika rasio > cap. `WARN`: disetujui tetapi `variationCapWarning` dicatat di audit. `NONE`: tidak diperiksa.
  - Preset Pemerintah: `1000 bp` + `BLOCK` (Perpres 46/2025).
- `rounding`: hanya `PER_LINE_HALF_UP` di v1 (fixed).

## 5. Preset kebijakan

Preset adalah **templat data** yang mengisi form kebijakan saat membuat kontrak. Nilai final tervalidasi tetap tersimpan di snapshot kebijakan kontrak; mengubah preset tidak mengubah kontrak yang sudah ada.

### 5.1 `PRIVATE_DEFAULT` (contoh nilai awal yang dapat diubah)

| Field | Nilai |
| --- | --- |
| DP | `2000 bp` (20%), `PROPORTIONAL` |
| Retensi | `500 bp` (5%), cap `500 bp`, PHO `5000 bp`, FHO `5000 bp` |
| Pajak | PPN collector `CONTRACTOR`, basis `INVOICE_DPP`, PPh `OTHER_SBU`, withheld `true` |
| Termin | `30` hari |
| Denda | `1‰/hari`, cap `500 bp` |
| Cap variasi | `1000 bp`, `WARN` |
| Kategori penyedia | `null` |

Nilai ini adalah contoh praktik umum, bukan ketentuan hukum untuk kontrak swasta (kontrak swasta bebas menyepakati skema).

### 5.2 `GOVERNMENT_PERPRE46_2025`

Preset Pemerintah membawa batasan data-driven; nilai di luar batas ditolak validasi saat aktivasi kontrak (`POLICY_PRESET_VIOLATION`).

| Field | Nilai awal | Catatan |
| --- | --- | --- |
| Kategori penyedia | wajib dipilih (`UMK`, `NON_UMK`, `KONSULTAN`, `MULTIYEAR`) | Menentukan batas DP |
| DP | sesuai batas tabel di bawah | Jaminan DP tidak dimodelkan |
| Retensi | `500 bp` (5%) | `phoReleaseBp = 0`, `fhoReleaseBp = 10000` (lepas setelah FHO) |
| Pajak | PPN collector `OWNER_GOVERNMENT`, basis `CERTIFIED_WORK_VALUE` (asumsi default; dapat diubah), PPh `OTHER_SBU` atau kategori sesuai SBU, withheld `true` | Tarif dari tax rule set |
| Termin | `14` hari (default; sesuaikan kontrak) | Peraturan merujuk kontrak |
| Denda | `1‰/hari`, cap `null` | Dasar: nilai kontrak sebelum PPN |
| Cap variasi | `1000 bp` (10%), `BLOCK` | Perpres 46/2025 |
| Pembulatan | `PER_LINE_HALF_UP` | |

Batas DP (encoding dari Pasal 29 Perpres 16/2018 sebagaimana diubah Perpres 46/2025; konstanta disimpan sebagai data preset dan diverifikasi terhadap naskah resmi saat implementasi):

| Kategori penyedia | Nilai kontrak | Batas |
| --- | --- | --- |
| `UMK` (usaha mikro/kecil & koperasi) | Rp50 juta – Rp200 juta | minimal `5000 bp` (50%) |
| `UMK` | > Rp200 juta – Rp2,5 miliar | minimal `3000 bp` (30%) |
| `UMK` | > Rp2,5 miliar – Rp15 miliar | maksimal `3000 bp` (30%) |
| `NON_UMK` / `KONSULTAN` | semua | maksimal `2000 bp` (20%) |
| `MULTIYEAR` (tahun jamak) | semua | maksimal `1500 bp` (15%) |

Catatan: tabel ini berkeyakinan tinggi dari riset terhadap konsolidasi Perpres 16/2018, 12/2021, 46/2025, tetapi teks final wajib dicek ulang saat implementasi. Di luar rentang yang tercantum, validasi menolak sampai preset diperbarui.

## 6. Addendum / Change Order

### 6.1 Struktur

- `ChangeOrder`: `id`, `contract_id`, `number` (`CO-{contract.number}-{seq}`), `title`, `reason` (wajib), `status`, `revision_no` (naik saat isi diubah sebelum `APPROVED`), `effective_date`, `lines[]`, `created_by`, `approved_at`.
- `ChangeOrderLine`: `sov_code`, `description`, `measurement_mode`, `unit`, `quantity`, `unit_rate`, `amount`, `category`.
- Baris addendum membuat **item SOV baru** saat disetujui:
  - Tambah → `amount > 0` (`QUANTITY` atau `WEIGHT`).
  - Kurang → hanya `WEIGHT` dengan `amount < 0` (baris kurang tersendiri).
- `number` unik per kontrak; `sov_code` tidak boleh bentrok dengan kode item mana pun di kontrak.

### 6.2 Lifecycle

`DRAFT → INTERNAL_REVIEW (PM → Finance) → OWNER_REVIEW → APPROVED | CHANGES_REQUESTED → DRAFT | REJECTED | CANCELLED`

- Revisi addendum: selama belum `APPROVED`, perubahan isi menaikkan `revision_no` pada record addendum (riwayat & alasan tercatat di audit); setelah `APPROVED`, addendum immutable. Owner Reviewer dapat memilih `REQUEST_CHANGES` (status `CHANGES_REQUESTED`, kembali ke `DRAFT` untuk direvisi) selain `APPROVE`/`REJECT`.
- Approval memakai approval engine yang sama dengan pengajuan pembayaran (dokumen 06); four-eyes berlaku.

### 6.3 Efek approval

- Membuat `ContractVersion` baru (`version_no = current + 1`) dengan:
  - item SOV = seluruh item versi sebelumnya + item dari addendum (dengan `added_in_version_no = versi baru`);
  - `contract_sum` = jumlah seluruh item;
  - `policy` = snapshot kebijakan yang sama (tidak berubah; perubahan kebijakan di luar v1);
  - `source_change_order_id` = addendum; `effective_date` = tanggal efektif addendum.
- Validasi saat approval (CT-12..CT-13):
  - `contract_sum` baru > 0;
  - variasi kumulatif memenuhi `variationCap` (BLOCK/WARN);
  - kode item tidak bentrok;
  - baris `QUANTITY` valid sesuai CT-02.
- Versi lama tidak dihapus dan tetap dipakai sertifikat/pengajuan yang sudah merujuknya.
- Addendum yang disetujui tidak mengubah perhitungan sertifikat yang sudah terbit; pengajuan periode berjalan yang masih `DRAFT` dan memakai versi lama ditandai `SOV_VERSION_STALE` sampai direfresh ke versi terbaru.
- **Langkah refresh setelah addendum**: (1) bila pengukuran periode masih `DRAFT`/belum mencakup versi baru, buat revisi pengukuran pada `contract_version_id` baru — progres item lama disalin dari revisi `CONFIRMED` terakhir, item baru mulai 0 — lalu PM mengonfirmasi; (2) bila pengukuran sudah memakai versi baru, refresh pengajuan draft ke pengukuran `CONFIRMED` terbaru; (3) pengajuan membuat revisi baru (`revision_no + 1`) yang merujuk versi & pengukuran baru, lalu submit ulang. Pengajuan `CERTIFIED` tidak terpengaruh.

## 7. Daftar aturan dan invariant

| ID | Aturan |
| --- | --- |
| CT-01 | Kode item unik per kontrak dan tidak pernah dipakai ulang |
| CT-02 | `QUANTITY`: qty > 0, rate > 0, amount = round(qty × rate) > 0 |
| CT-03 | `WEIGHT`: amount ≠ 0, boleh negatif; baris kurang terpisah |
| CT-04 | `contract_sum(version) = Σ amount item dengan added_in_version_no ≤ version`; selalu > 0 |
| CT-05 | Item & amount immutable setelah kontrak aktif |
| CT-06 | Persentase dalam basis poin integer 0..10000; nominal rupiah integer |
| CT-07 | Kebijakan dibekukan saat aktivasi; tidak berubah oleh addendum |
| CT-08 | `advance_amount` tetap sejak aktivasi; recovery tidak melebihi `advance_amount` |
| CT-09 | Retensi kumulatif yang ditahan tidak melebihi `cap_amount` |
| CT-10 | Pelepasan retensi hanya lewat event PHO/FHO yang dikonfirmasi owner |
| CT-11 | Preset Pemerintah memvalidasi DP, kategori penyedia, dan cap variasi |
| CT-12 | Addendum yang disetujui membuat versi SOV baru; versi lama tidak berubah |
| CT-13 | Variasi kumulatif diperiksa terhadap cap sesuai enforcement |
| CT-14 | Kontrak `ACTIVE` tidak dapat diedit/dihapus; hanya lewat addendum |
| CT-15 | Impor SOV atomik; file duplikat/berkode bentrok ditolak |
| CT-16 | Nilai kontrak yang diinput saat draft harus sama dengan total item SOV |
| CT-17 | Tax rate tidak disimpan di kebijakan; diambil dari tax rule set berdasarkan tanggal pajak |
| CT-18 | Kode proyek/kontrak tidak berubah setelah dokumen pertama diterbitkan |
| CT-19 | Kontrak `ACTIVE → CLOSED` hanya lewat aksi eksplisit setelah FHO terkonfirmasi, semua periode `CLOSED`, tidak ada pengajuan berjalan, dan saldo retensi 0; setelah `CLOSED` tidak ada periode/pengajuan baru |
| CT-20 | Basis plafon retensi = high-water mark `contract_sum` seluruh versi yang pernah aktif; addendum kurang tidak menurunkan plafon |

## 8. Edge cases

- **Item `WEIGHT` negatif**: nilai earned negatif; nilai kontrak turun. Plafon retensi memakai high-water mark nilai kontrak sehingga tidak ikut turun (retensi yang sudah ditahan tidak di-refund otomatis). Pembandingan progres memakai satuan progres (bp), bukan nilai rupiah — lihat dokumen 03 §3.4.
- **Addendum mengurangi nilai kontrak di bawah DP yang sudah ditetapkan**: DP tetap; recovery berhenti saat saldo 0. Jika total pekerjaan tersertifikasi tidak mencapai nilai kontrak, sisa DP diselesaikan saat final account / kesepakatan (di luar engine v1; open item O-09).
- **Addendum di tengah periode**: pengajuan draft versi lama menjadi stale dan harus direfresh. Pengukuran draft memakai versi lama; revisi pengukuran ke versi baru memunculkan item baru dengan progres 0.
- **Dua addendum berurutan sebelum periode berikutnya**: versi naik dua kali; item tetap akumulatif.
- **Pembulatan total**: `contract_sum` adalah jumlah `amount` item yang sudah dibulatkan, bukan pembulatan dari total kuantitas × harga.
- **Kontrak tanpa DP atau tanpa retensi**: `percentBp = 0` valid; ledger terkait kosong.
- **Kebijakan tidak valid**: form menolak simpan/aktivasi dengan kode error spesifik; tidak ada auto-fix.

## 9. Asumsi dan batasan yang perlu dikonfirmasi

- Aturan pajak dan regulasi per 2026-12-28 adalah basis awal; bukan nasihat hukum/pajak. Tarif dan batas DP disimpan sebagai data agar dapat diperbarui.
- Perubahan kebijakan kontrak setelah aktivasi (mis. mengubah termin atau persentase retensi) tidak didukung v1; jika dibutuhkan, menjadi addendum kebijakan di versi berikutnya.
- Jaminan uang muka, jaminan pelaksanaan, dan jaminan pemeliharaan tidak dimodelkan sebagai dokumen; hanya disebut di catatan kontrak (jika ada).
- Mata uang tunggal IDR.

## 10. Referensi

- UU No. 2 Tahun 2017 tentang Jasa Konstruksi; PP No. 22 Tahun 2020.
- Perpres No. 46 Tahun 2025; Konsolidasi Perpres 16/2018, 12/2021, 46/2025; Peraturan LKPP No. 3 Tahun 2026.
- FIDIC Red Book 2017 (Sub-Clause 14.2.3 DP, 14.3 Statement, 14.9 Retention).
- RICS *Interim valuations and payment* (2025); *Commercial management of construction* (2024).
- Procore/Autodesk Build documentation (payment application, SOV, change orders, retention).
- Daftar lengkap di `99-references.md`.
