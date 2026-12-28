# Domain 03 — Periode Termin dan Pengukuran Progres

> Status: draft (v0.1, 2026-12-28)
> Depends on: 01-glossary, 02-domain-kontrak-sov
> Feeds: 04-domain-billing-sertifikasi, 12-data-model, 13-api

## 1. Tujuan

Dokumen ini mendefinisikan:

- **periode termin** per kontrak dan aturan tutup periode;
- **pengukuran progres (opname)** kumulatif per item SOV sebagai fakta *earned value*;
- turunan **underbilling** dan posisi earned vs certified vs paid;
- aturan revisi, staleness, dan konsistensi dengan pengajuan pembayaran.

Prinsip: pengukuran adalah **opini teknis yang dikonfirmasi** (QS mengukur, PM mengonfirmasi), sedangkan sertifikasi adalah **keputusan komersial owner**. Billing engine tidak pernah menghitung earned dari angka tagihan.

## 2. Billing period

| Field | Keterangan |
| --- | --- |
| `id`, `contract_id`, `sequence` | Nomor urut periode mulai 1, unik per kontrak |
| `label` | Mis. `2026-12` atau `Termin 1` |
| `start_date`, `end_date`, `cutoff_date` | Tanggal periode (inklusif); `start_date ≤ end_date`; `cutoff_date` default = `end_date` |
| `status` | `OPEN` → `CLOSED` |
| `closed_at`, `closed_by` | Audit tutup periode |

Aturan (PG-01..PG-05):

- **PG-01** — Hanya boleh ada **satu periode `OPEN`** per kontrak (dijaga partial unique index). Periode berikutnya dibuat setelah periode sebelumnya ditutup.
- **PG-02** — Periode tidak boleh tumpang tindih; `start_date` periode baru harus setelah `end_date` periode terakhir yang ada (boleh ada celah tanggal, tanggal tanpa periode dianggap bukan periode penagihan).
- **PG-03** — `sequence` berurutan naik; periode tidak dapat dihapus setelah ada pengukuran, pengajuan, atau sertifikat.
- **PG-04** — **Tutup periode** hanya bisa dilakukan oleh Finance AR atau Contractor Admin dengan prasyarat:
  - tidak ada pengajuan berstatus `DRAFT`, `INTERNAL_REVIEW`, `OWNER_REVIEW`, atau `CHANGES_REQUESTED` pada periode tersebut;
  - jika ada pengukuran, statusnya harus `CONFIRMED` (bukan `DRAFT`);
  - tidak ada job dokumen yang masih `PENDING` untuk entitas periode tersebut.
- **PG-05** — Setelah `CLOSED`, periode bersifat immutable: tidak ada pengukuran, revisi, pengajuan, sertifikat, atau adjustment yang bisa dibuat/diubah untuk periode itu. **Tidak ada reopen di v1**; data terlambat masuk ke periode berikutnya melalui pengukuran kumulatif dan adjustment (keputusan D-17 dan D-08). Periode baru hanya dapat dibuat selama kontrak `ACTIVE`; kontrak `CLOSED` (CT-19) tidak menerima periode/pengajuan baru — koreksi setelah kontrak ditutup berada di luar sistem (final account manual, open item O-08).

Penutupan periode tidak mengunci pencatatan pembayaran/alokasi atas sertifikat yang sudah terbit (uang bisa diterima kapan saja).

## 3. Progress measurement (opname)

### 3.1 Aggregate

Satu revisi pengukuran dimiliki oleh `(contract_id, period_id, revision_no)`:

| Field | Keterangan |
| --- | --- |
| `id`, `contract_id`, `period_id`, `revision_no` | Identitas; revisi naik saat konfirmasi ulang |
| `contract_version_id` | Versi kontrak yang menjadi cakupan item SOV |
| `status` | `DRAFT` → `CONFIRMED` → `SUPERSEDED` |
| `lines[]` | Baris per item SOV: `sov_item_id`, `cum_qty` (untuk `QUANTITY`) atau `cum_percent_bp` (untuk `WEIGHT`); nilai earned kumulatif diturunkan |
| `note` | Catatan perubahan/revisi (wajib saat revisi menurunkan nilai item) |
| `entered_by`, `confirmed_by`, `confirmed_at` | Jejak aktor |

Hanya ada satu revisi **aktif** per periode: `DRAFT` terbaru atau `CONFIRMED` terbaru. Revisi `CONFIRMED` yang lebih lama berstatus `SUPERSEDED`.

### 3.2 Alur

1. **QS/PM membuat atau membuka pengukuran** untuk periode `OPEN` → status `DRAFT`, `revision_no = 1` (atau berikutnya). Cakupan item = seluruh item SOV pada `contract_version_id` yang dipilih (default versi kontrak aktif). Semua item yang tidak diisi dianggap progres kumulatif `0` — tetapi lihat aturan konservasi di §4.
2. **QS mengisi angka kumulatif per item** (`cum_qty` atau `cum_percent_bp`) berdasarkan opname sampai `cutoff_date`. Ukuran progres bersifat **kumulatif**, bukan penambahan periode.
3. **Simpan draft**: validasi bentuk (range, presisi) dijalankan; draft dapat diubah bebas oleh QS/PM selama periode `OPEN`.
4. **PM mengonfirmasi** (`CONFIRMED`): validasi penuh dijalankan (PG-06..PG-09). Jika valid, revisi sebelumnya (jika ada) menjadi `SUPERSEDED`, revisi ini menjadi acuan `earned`.
5. **Revisi setelah konfirmasi**: PM dapat membuat revisi baru (`revision_no + 1`) selama periode `OPEN`. Alasan wajib diisi. Semua pengajuan `DRAFT` yang merujuk pengukuran lama ditandai **stale** (`MEASUREMENT_STALE`) dan harus di-refresh sebelum dapat disubmit.
6. **Tutup periode**: pengukuran terakhir `CONFIRMED` menjadi final.

### 3.3 Nilai earned kumulatif

Turunan per item (rumus sama dengan dokumen 02 §3.3):

```text
QUANTITY: earned_cum_value(item) = round_half_up(cum_qty × unit_rate)
WEIGHT:   earned_cum_value(item) = round_half_up(amount × cum_percent_bp / 10000)
```

Total proyek:

```text
earned_cum_value(contract) = Σ earned_cum_value(item) seluruh item pada contract_version_id pengukuran
```

Untuk reporting lintas versi, jumlahkan per `sov_item_id`; item yang belum ada di pengukuran lama dianggap `0` pada pengukuran tersebut.

### 3.4 Validasi konfirmasi (PG-06..PG-10)

| ID | Aturan |
| --- | --- |
| PG-06 | `QUANTITY`: `0 ≤ cum_qty ≤ quantity` (NUMERIC presisi 4 desimal). `WEIGHT`: `0 ≤ cum_percent_bp ≤ 10000` (integer). |
| PG-07 | **Monoton terhadap sertifikasi (satuan progres)**: untuk setiap item, `earned_progress_cum ≥ certified_progress_cum` pada saat konfirmasi — yaitu `cum_qty ≥ certified_cum_qty` untuk `QUANTITY`, atau `cum_percent_bp ≥ certified_cum_percent_bp` untuk `WEIGHT`. Perbandingan selalu dalam satuan progres item, **bukan nilai rupiah**, sehingga berlaku sama untuk item positif maupun baris kurang negatif (untuk item negatif, `earned_cum_value` menjadi lebih negatif saat progres naik — itu normal). Pelanggaran → `PROGRESS_BELOW_CERTIFIED`; penurunan resmi di bawah nilai tersertifikasi tidak didukung v1 (open item D-12), perbaiki angka atau tangani di luar sistem. Ini yang membuat overbilling tidak mungkin terjadi lewat jalur normal. |
| PG-08 | **Tidak boleh turun tanpa alasan**: jika progres kumulatif item (`cum_qty`/`cum_percent_bp`) lebih kecil daripada revisi `CONFIRMED` sebelumnya untuk item yang sama, `note` wajib diisi (min. 10 karakter) dan perubahan dicatat di audit. |
| PG-09 | Nilai earned kumulatif tidak boleh melebihi `amount` item (untuk item positif) atau lebih kecil dari `amount` item (untuk item negatif). |
| PG-10 | Pengukuran `CONFIRMED` bersifat immutable; perubahan harus lewat revisi baru. Revisi tidak boleh dibuat setelah periode `CLOSED`. |

Catatan: `previous_certified_cum_qty` / `previous_certified_cum_bp` adalah progres kumulatif tersertifikasi dari sertifikat `PROGRESS` terakhir yang sudah terbit (0 jika belum ada); `previous_certified_cum_value` adalah nilai rupiah turunannya.

### 3.5 Staleness

- Pengajuan (revisi) menyimpan `measurement_id` yang dipakai.
- Jika pengukuran aktif periode tersebut berubah (revisi lebih baru), pengajuan `DRAFT` yang merujuk pengukuran lama berstatus `MEASUREMENT_STALE` dan ditolak saat submit (`APPLICATION_STALE`) sampai direfresh.
- Pengajuan yang sudah `CERTIFIED` tidak terpengaruh revisi pengukuran setelahnya; sertifikat tetap snapshot.

## 4. Turunan posisi proyek

Dihitung saat query (tidak disimpan sebagai kebenaran):

```text
earned_cum      = earned kumulatif dari pengukuran CONFIRMED terbaru (periode dengan sequence tertinggi)
certified_cum   = Σ certified_cum_value seluruh sertifikat PROGRESS yang terbit
paid_cum        = Σ alokasi pembayaran ke sertifikat
retention_held  = saldo ledger retensi
dp_remaining    = advance_amount − Σ recovery DP
ar_outstanding  = Σ (net_payable − alokasi pembayaran) untuk sertifikat belum lunas
```

**Underbilling/overbilling dihitung per item dalam satuan progres** (bukan selisih nilai mentah), karena baris kurang bernilai negatif:

```text
progress_gap(item)          = earned_progress_cum(item) − certified_progress_cum(item)   ≥ 0 (invariant)
unbilled_value_signed(item) = earned_cum_value(item) − certified_cum_value(item)
  → positif untuk item positif yang belum tertagih; negatif untuk baris kurang yang belum tersertifikasi
unbilled_work_total         = Σ max(0, unbilled_value_signed(item))      (pekerjaan earned belum tertagih)
unbilled_deduction_total    = Σ abs(min(0, unbilled_value_signed(item))) (potongan/baris kurang belum tersertifikasi)
net_unbilled                = unbilled_work_total − unbilled_deduction_total
overbilling(item)           = max(0, certified_progress_cum − earned_progress_cum) → invariant: selalu 0
```

Aturan:

- **PG-11** — `certified_progress_cum ≤ earned_progress_cum` per item (qty/bp) adalah invariant yang dijaga di sertifikasi (dokumen 04); `overbilling` hanya bisa muncul dari data historis hasil migrasi/celah yang dicatat, bukan dari alur v1.
- **PG-12** — Laporan menampilkan `unbilled_work_total` dan `unbilled_deduction_total` terpisah (serta net), per item dan total; item dengan `progress_gap = 0` tidak ditampilkan.
- **PG-13** — Posisi proyek memakai `contract_version` terbaru yang aktif untuk nilai kontrak, tetapi earned per item dihitung dari item itu sendiri (bukan dari total versi lama).

## 5. Hubungan dengan pengajuan pembayaran

| Fakta | Pengukuran (dokumen ini) | Pengajuan (dokumen 04) |
| --- | --- | --- |
| Sifat | Fakta teknis, dikonfirmasi PM | Klaim komersial, disubmit ke owner |
| Angka | Kumulatif earned per item | Kumulatif diklaim per item |
| Batas | `≤ quantity` / `≤ 10000 bp` item | `prev_certified ≤ claimed ≤ earned` |
| Revisi | Revisi baru, lama superseded | Revisi baru, lama tersimpan |
| Finalitas | Periode tutup | Sertifikat terbit |

- **PG-14** — Pengajuan dapat mengklaim sebagian earned (parsial) tetapi tidak boleh melebihi earned pengukuran yang dirujuk.
- **PG-15** — Bila earned item naik setelah pengajuan draft dibuat, pengajuan boleh di-refresh untuk memakai pengukuran terbaru; membuat revisi pengajuan baru.

## 6. Edge cases

- **Periode tanpa pekerjaan**: boleh membuat pengukuran dengan semua nol, atau tidak membuat pengukuran sama sekali. Periode bisa ditutup tanpa pengajuan.
- **Revisi pengukuran setelah pengajuan draft**: pengajuan stale; submit ditolak; UI menampilkan tombol refresh.
- **Pengukuran menurun setelah sertifikasi**: ditolak PG-07. Jika penurunan memang fakta lapangan, v1 memblokir dan mencatat sebagai open item (keputusan D-12); koreksi resmi akan menjadi fitur lanjutan (negative correction certificate).
- **Addendum di tengah periode**: pengukuran draft dengan versi lama dapat direvisi ke versi baru (item baru = 0). Pengukuran `CONFIRMED` lama tetap sah untuk item lama; pengajuan memakai versi pengukuran yang dirujuk.
- **Cutoff date di masa depan**: ditolak (`INVALID_PERIOD_CUTOFF`). `cutoff_date` boleh lebih awal dari `end_date`, tetapi tidak boleh mundur sebelum `start_date`.
- **Dua periode open karena race**: dijaga unique index + transaksi; request kedua mendapat `PERIOD_ALREADY_OPEN`.
- **Tutup periode bersamaan dengan submit pengajuan**: row lock pada kontrak/periode; salah satu kalah dengan `PERIOD_CLOSED` atau `APPLICATION_IN_PROGRESS`.
- **Pembulatan per item**: earned kumulatif dihitung per item yang sudah dibulatkan; total = jumlah nilai item (tidak ada pembulatan ulang total).

## 7. Requirement turunan (untuk PRD)

- `PRD-PER-01..05` — periode: buat, ubah saat open, tutup dengan prasyarat, satu open per kontrak, tanpa reopen.
- `PRD-MSR-01..06` — pengukuran: buat draft, simpan baris, konfirmasi PM, revisi dengan alasan, validasi kapasitas/monoton, staleness pengajuan.
- `PRD-RPT-01..03` — posisi proyek: earned vs certified vs paid, underbilling, retensi/DP berjalan.

## 8. Referensi

- RICS *Interim valuations and payment* (2025); *Commercial management of construction* (2024) — valuasi kumulatif dan pergerakan periode.
- FIDIC Red Book 2017 Sub-Clause 14.3 (Statement kumulatif).
- Peraturan LKPP No. 3 Tahun 2026 — pembayaran tidak melebihi kemajuan yang dicapai dan diterima.
- Autodesk Build payment application (previous applications), Procore invoice statuses.
- Daftar lengkap: `99-references.md`.
