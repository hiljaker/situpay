# Domain 04 — Pengajuan Pembayaran, Sertifikasi, dan Billing Engine

> Status: draft (v0.1, 2026-12-28)
> Depends on: 01-glossary, 02-domain-kontrak-sov, 03-domain-progress-valuasi
> Feeds: 05-domain-dp-retensi-pembayaran, 06-domain-approval-dokumen-portal, 08-brd, 09-prd, 10-srs, 12-data-model, 13-api, 14-test-strategy

## 1. Tujuan

Dokumen ini mendefinisikan:

- **Payment Application** (pengajuan pembayaran) dan revisinya;
- **sertifikasi owner** per item;
- **Billing Engine** murni dan deterministik: nilai pekerjaan periode, amortisasi DP, retensi, adjustment, pajak, net payable;
- **penerbitan Payment Certificate** yang immutable, termasuk nomor, posisi ledger, dan idempotensi;
- **tax rule set** dan penanganan koreksi setelah sertifikat terbit.

Prinsip: **angka periode ini adalah selisih kumulatif**. Engine tidak menerima input "nilai periode ini" secara langsung; ia menerima angka kumulatif tersertifikasi per item dan kumulatif tersertifikasi sebelumnya, lalu menurunkan sisanya. Semua output dapat direproduksi dari snapshot input + policy + tax rule set.

## 2. Payment Application

### 2.1 Struktur

| Field `payment_applications` | Keterangan |
| --- | --- |
| `id`, `contract_id`, `period_id` | Identitas; satu pengajuan aktif per `(contract_id, period_id)` |
| `number` | `PA-{contract.number}-{seq}` unik per kontrak |
| `kind` | `PROGRESS` (v1); ruang untuk jenis lain di masa depan |
| `status` | Lihat state machine §2.3 |
| `current_revision_id`, `current_revision_no` | Revisi aktif |
| `created_by`, `created_at`, `submitted_at`, `certified_at` | Audit |

| Field `payment_application_revisions` | Keterangan |
| --- | --- |
| `id`, `application_id`, `revision_no` | Revisi 1..N, immutable setelah `SUBMITTED` |
| `contract_version_id` | Versi SOV yang dipakai |
| `measurement_id` | Revisi pengukuran `CONFIRMED` yang dirujuk |
| `lines[]` | Per item SOV: `claimed_cum_qty` (`QUANTITY`) atau `claimed_cum_bp` (`WEIGHT`), `claimed_cum_value` turunan, snapshot `prev_certified_cum_qty`/`prev_certified_cum_bp` dan `prev_certified_cum_value` |
| `adjustments[]` | Baris koreksi/tambahan/potongan (lihat §2.2) |
| `engine_summary` | Ringkasan klaim hasil engine pada saat draft (bukan sertifikat) |
| `stale_flags` | `MEASUREMENT_STALE`, `SOV_VERSION_STALE` (jika ada) |
| `change_reason` | Alasan revisi (wajib untuk revisi > 1; berasal dari permintaan perubahan) |

### 2.2 Baris klaim dan adjustment

- **Klaim per item bersifat kumulatif**:
  - `QUANTITY`: `claimed_cum_qty` (NUMERIC).
  - `WEIGHT`: `claimed_cum_bp` (integer 0..10000).
  - Nilai `claimed_cum_value` diturunkan dengan rumus dokumen 02 §3.3.
- Syarat saat draft disimpan dan saat submit (BL-01..BL-04):
  - **Dalam satuan progres kumulatif** (bukan nilai rupiah, agar berlaku sama untuk item positif dan baris kurang negatif): `prev_certified_cum_qty ≤ claimed_cum_qty ≤ earned_cum_qty` untuk `QUANTITY`, atau `prev_certified_cum_bp ≤ claimed_cum_bp ≤ earned_cum_bp` untuk `WEIGHT`, di mana `earned_cum_*` berasal dari pengukuran yang dirujuk dan `prev_certified_cum_*` dari sertifikat `PROGRESS` terakhir. Nilai rupiah `claimed_cum_value` diturunkan dari progres ini.
  - Klaim boleh parsial (lebih kecil dari earned) dan boleh mengambil sisa underbilling periode lalu (kumulatif).
  - Item tanpa perubahan tetap ditampilkan dengan nilai kumulatifnya; nilai periode = selisih terhadap `prev_certified`.
  - **EMPTY_CLAIM**: pengajuan wajib memiliki minimal satu baris dengan klaim progres > `prev_certified` atau minimal satu adjustment; pengajuan tanpa klaim baru dan tanpa adjustment ditolak `EMPTY_CLAIM`.
- **Adjustment** (maksimum 50 baris per revisi):

| Field | Keterangan |
| --- | --- |
| `category` | `CORRECTION` (koreksi periode lalu, credit/debit), `PENALTY` (denda keterlambatan), `OTHER` |
| `description` | Wajib, 10–200 karakter |
| `amount` | BIGINT rupiah bertanda; positif menambah tagihan, negatif mengurangi |
| `affectsInvoiceDpp` | `true`: masuk `invoice_dpp` sebelum pajak (mis. koreksi nilai pekerjaan); `false`: potongan setelah pajak (default untuk `PENALTY`) |
| `referenceCertificateId` | Opsional; wajib untuk `CORRECTION` yang merujuk sertifikat lama |
| `metadata` | JSONB opsional, mis. `{ "lateDays": 12 }` |

- Adjustment `PENALTY` untuk preset Pemerintah dihitung dari nilai kontrak sebelum PPN (`perMillePerDay × lateDays × contract_sum / 1000`) sesuai kebijakan, dengan `contract_sum` = nilai versi kontrak yang dirujuk pengajuan; UI menyediakan kalkulator bantu, tetapi angka final tetap adjustment yang disubmit kontraktor dan disetujui owner (engine tidak menghitung denda otomatis).
- Tidak ada adjustment yang dapat membuat `invoice_dpp` negatif atau `net_payable` negatif/nol (guard BL-14: `invoice_dpp ≥ 0`, `net_payable > 0`).

### 2.3 Status dan transisi

```text
DRAFT ──submit──▶ INTERNAL_REVIEW ──(PM approve, Finance approve)──▶ OWNER_REVIEW
  ▲                    │                                                   │
  │                    ├─ request changes ──▶ CHANGES_REQUESTED ─┐        ├─ CERTIFY ──▶ CERTIFIED
  │                    └─ reject ──▶ REJECTED                    │        ├─ request changes ──▶ CHANGES_REQUESTED
  │                                                              │        └─ reject ──▶ REJECTED
  └────────── edit + new revision ◀──────────────────────────────┘
  DRAFT/INTERNAL_REVIEW/OWNER_REVIEW ──cancel──▶ CANCELLED
```

| Status | Arti | Revisi boleh? |
| --- | --- | --- |
| `DRAFT` | Disusun QS/PM; dapat diubah | Ya (revisi baru saat konten berubah setelah submit sebelumnya) |
| `INTERNAL_REVIEW` | Menunggu approval PM → Finance (four-eyes) | Tidak; perubahan = request changes → `CHANGES_REQUESTED` |
| `CHANGES_REQUESTED` | Diminta perubahan oleh internal atau owner; alasan tercatat | Ya; revisi berikutnya kembali ke `DRAFT` |
| `OWNER_REVIEW` | Sudah disubmit; menunggu keputusan Owner Reviewer | Tidak |
| `CERTIFIED` | Owner menyertifikasi; sertifikat & invoice terbit | Tidak (final) |
| `REJECTED` | Ditolak owner/internal; final | Tidak; boleh buat pengajuan baru untuk periode yang sama |
| `CANCELLED` | Dibatalkan kontraktor sebelum sertifikasi — termasuk selama `OWNER_REVIEW` selama owner belum mengambil keputusan | Tidak |

Aturan:

- **BL-05** — Satu pengajuan aktif per `(contract_id, period_id, kind)`; `REJECTED`/`CANCELLED` tidak dihitung; partial unique index.
- **BL-06** — `submit` hanya boleh saat periode `OPEN`, pengukuran `CONFIRMED`, dan tidak ada stale flag; jika tidak → `APPLICATION_STALE` / `PERIOD_CLOSED` / `MEASUREMENT_NOT_CONFIRMED`.
- **BL-07** — Revisi baru atas status `CHANGES_REQUESTED` menyalin revisi sebelumnya, menaikkan `revision_no`, dan mewajibkan `change_reason`; revisi lama tetap tersimpan.
- **BL-08** — Approval internal berurutan: `PROJECT_MANAGER` lalu `FINANCE_AR`; aktor yang sama tidak boleh menyetujui dua langkah berurutan (four-eyes). Setelah langkah terakhir disetujui, status otomatis `OWNER_REVIEW` dan revisi dibekukan.
- **BL-09** — Keputusan Owner Reviewer (dokumen 06): `CERTIFY` (dengan angka tersertifikasi per item), `REQUEST_CHANGES` (kembali `CHANGES_REQUESTED`, revisi berikutnya menjalani approval internal lagi), `REJECT` (final). Semua wajib menyimpan aktor, waktu, dan alasan bila menolak/mengurangi.
- **BL-10** — Setelah `CERTIFIED`, tidak ada revisi; koreksi lewat adjustment periode berikutnya (§6).

## 3. Sertifikasi owner

Saat Owner Reviewer memilih `CERTIFY`, ia mengirim angka kumulatif tersertifikasi per item:

- `certified_cum_qty` (atau `certified_cum_bp` untuk `WEIGHT`) dengan syarat **BL-11** dalam **satuan progres**: `prev_certified_cum_progress ≤ certified_cum_progress ≤ claimed_cum_progress ≤ earned_cum_progress` per item. Untuk baris kurang negatif berlaku perbandingan bp yang sama; nilai rupiahnya menjadi lebih negatif saat progres naik (bukan pelanggaran).
- Jika `certified_cum_progress < claimed_cum_progress`, alasan per baris wajib diisi (disimpan di catatan baris `certifiedLines[].note`) dan muncul di ringkasan keputusan.
- `certified_cum_value` diturunkan dari rumus item; nilai periode item = `certified_cum_value − prev_certified_cum_value`.
- Adjustment yang disubmit tidak dapat diubah owner; jika owner tidak setuju, gunakan `REQUEST_CHANGES` atau `REJECT`.
- Sertifikasi memicu penerbitan sertifikat secara atomik (§5). Tidak ada sertifikasi sebagian per baris yang menghasilkan dua sertifikat untuk satu pengajuan.

## 4. Billing Engine

### 4.1 Input dan output

Fungsi murni (tanpa I/O, tanpa tanggal sistem):

```text
computeProgressCertificate(input) -> CertificateComputation
```

Input:

- `contractVersion` (contract_sum, policy);
- `certifiedLines`: per item `{ itemId, previousCertifiedCumValue, certifiedCumValue }` (nilai sudah dibulatkan);
- `ledgerState`: `{ advanceAmount, advanceRecoveredTotal, retentionWithheldTotal, retentionCapBasisContractSum, retentionCapAmount }` (cap berbasis high-water mark, dokumen 02 §4.2);
- `adjustments`: daftar adjustment tersertifikasi;
- `taxRuleSet`: rule set yang berlaku pada `taxPointDate`;
- `taxPointDate`: tanggal penerbitan sertifikat (GMT+7).

Output: `CertificateComputation` berisi seluruh angka antara dan final (lihat §4.4) plus `warnings`.

### 4.2 Urutan perhitungan

Semua pembulatan: `round_half_up` ke rupiah. Nominal antara disimpan sebagai integer rupiah.

**Langkah 1 — Nilai pekerjaan periode**

```text
current_work_value = Σ (certified_cum_value_i − previous_certified_cum_value_i)
```

**Langkah 2 — Amortisasi DP** (`advance_recovery`)

- `remaining_dp_before = advance_amount − advance_recovered_total` (≥ 0).
- **Jika `current_work_value ≤ 0` → `advance_recovery = 0`** (tidak ada recovery negatif; mis. periode yang didominasi baris kurang).
- Metode `PROPORTIONAL` (hanya bila `current_work_value > 0`):

```text
raw = round_half_up(current_work_value × policy.advance.percentBp / 10000)
advance_recovery = min(raw, remaining_dp_before)
```

- Metode `FIDIC_THRESHOLD` (hanya bila `current_work_value > 0`):

```text
cum_certified_after = Σ certified_cum_value_i   (seluruh item, kumulatif)
if current_work_value > 0 and cum_certified_after > round_half_up(policy.advance.fidicThresholdBp × contract_sum / 10000):
    raw = round_half_up(current_work_value × policy.advance.fidicRecoveryRateBp / 10000)
    advance_recovery = min(raw, remaining_dp_before)
else:
    advance_recovery = 0
```

- Jika `percentBp = 0` atau `remaining_dp_before = 0` → `advance_recovery = 0`.

**Langkah 3 — Retensi**

```text
remaining_cap = max(0, retention_cap_amount − retention_withheld_total)
raw = round_half_up(max(0, current_work_value) × policy.retention.percentBp / 10000)
retention_withheld = min(raw, remaining_cap)
```

`retention_cap_amount = round_half_up(policy.retention.capPercentBp × cap_basis / 10000)` dengan `cap_basis` = **high-water mark** `contract_sum` seluruh versi kontrak yang pernah aktif sampai versi yang dipakai (dokumen 02 §4.2) — addendum kurang tidak menurunkan plafon retensi. Jika `percentBp = 0` atau `current_work_value ≤ 0` → `retention_withheld = 0`.

**Langkah 4 — Billing DPP**

```text
adjustments_in_dpp = Σ adjustment.amount untuk adjustment dengan affectsInvoiceDpp = true
invoice_dpp = current_work_value − advance_recovery − retention_withheld + adjustments_in_dpp
```

**Langkah 5 — Pajak**

Ambil `taxRuleSet` yang berlaku pada `tax_point_date`; ambil `pph_rate_bp` sesuai `policy.tax.pphCategory`.

```text
ppn_base = (policy.tax.ppnBasis == INVOICE_DPP) ? invoice_dpp : current_work_value
ppn_amount = round_half_up(ppn_base × taxRuleSet.ppn_rate_bp × taxRuleSet.ppn_dpp_factor_num
                           / (10000 × taxRuleSet.ppn_dpp_factor_den))
pph_base = invoice_dpp
pph_amount = round_half_up(pph_base × pph_rate_bp / 10000)
```

**Langkah 6 — Net payable**

```text
ppn_charged_to_owner = (policy.tax.ppnCollector == CONTRACTOR) ? ppn_amount : 0
pph_deducted = (policy.tax.pphWithheldByOwner) ? pph_amount : 0
adjustments_post_tax = Σ adjustment.amount untuk adjustment dengan affectsInvoiceDpp = false
net_payable = invoice_dpp + ppn_charged_to_owner − pph_deducted + adjustments_post_tax
```

**Langkah 7 — Guard**

| Kode error | Syarat |
| --- | --- |
| `INVOICE_DPP_NEGATIVE` | `invoice_dpp < 0` |
| `NET_PAYABLE_NEGATIVE` | `net_payable < 0` |
| `NET_PAYABLE_ZERO` | `net_payable = 0` (tidak menerbitkan piutang nol) |
| `ADVANCE_RECOVERY_EXCEEDS_BALANCE` | `advance_recovery > remaining_dp_before` |
| `RETENTION_EXCEEDS_CAP` | `retention_withheld > remaining_cap` |
| `TAX_RULE_SET_NOT_FOUND` | tidak ada rule set aktif pada `tax_point_date` |

Sertifikat tidak diterbitkan jika salah satu guard gagal; pengguna harus menyesuaikan adjustment/klaim. Guard berlaku untuk **semua jenis sertifikat** (`PROGRESS` dan `RETENTION_RELEASE`): `net_payable` wajib `> 0` (`NET_PAYABLE_ZERO` juga menolak release yang menghasilkan nol).

### 4.3 Determinisme dan pembulatan

- **BL-12** — Fungsi engine tidak membaca jam, database, env, atau random. Semua input eksplisit.
- **BL-13** — Urutan penjumlahan tidak mengubah hasil (integer). Nilai item dihitung per item dan sudah dibulatkan sebelum dijumlahkan; tidak ada pembulatan ulang total.
- Pembagian/pecahan dihitung dengan aritmetika integer/`bigint` (bukan float); `round_half_up(numerator, denominator)` didefinisikan sebagai `floor((2 × numerator + denominator) / (2 × denominator))` untuk nilai non-negatif, dengan penanganan tanda eksplisit.
- Persentase kebijakan dalam basis poin; `amount` item adalah integer.

### 4.4 Shape output

```text
{
  currentWorkValue,
  advanceRecovery,
  retentionWithheld,
  retentionCapBasisContractSum,
  retentionCapAmount,
  adjustmentsInDpp,
  invoiceDpp,
  taxRuleSetId,
  ppnBase, ppnRateBp, ppnDppFactor, ppnAmount,
  pphCategory, pphRateBp, pphBase, pphAmount,
  ppnChargedToOwner, pphDeducted,
  adjustmentsPostTax,
  netPayable,
  cumulativeCertifiedWorkValue,
  lines: [{ itemId, prevCertifiedCumValue, certifiedCumValue, currentValue }],
  warnings: []
}
```

### 4.5 Contoh terhitung (data sintetis)

**Kontrak swasta**: nilai kontrak Rp1.000.000.000; DP 20% (`advance_amount = 200.000.000`); retensi 5% cap 5% (`cap_amount = 50.000.000`); PPN collector `CONTRACTOR`, basis `INVOICE_DPP`; rule set: PPN 1200 bp × 11/12, PPh `OTHER_SBU` 265 bp; termin 30 hari.

| Periode | Certified cum | Current work | DP recovery | Retensi | Invoice DPP | PPN | PPh | Net payable |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| 1 | 300.000.000 | 300.000.000 | 60.000.000 | 15.000.000 | 225.000.000 | 24.750.000 | 5.962.500 | 243.787.500 |
| 2 | 700.000.000 | 400.000.000 | 80.000.000 | 20.000.000 | 300.000.000 | 33.000.000 | 7.950.000 | 325.050.000 |
| 3 | 1.000.000.000 | 300.000.000 | 60.000.000 | 15.000.000 | 225.000.000 | 24.750.000 | 5.962.500 | 243.787.500 |
| Total | | 1.000.000.000 | 200.000.000 | 50.000.000 | 750.000.000 | 82.500.000 | 19.875.000 | 812.625.000 |

Total invoice DPP = 1.000.000.000 − 200.000.000 − 50.000.000 = 750.000.000 (konservasi). Retensi 50.000.000 masuk ledger; DP lunas di periode 3.

**Kontrak pemerintah** (nilai, DP, retensi sama; PPN collector `OWNER_GOVERNMENT`, basis `CERTIFIED_WORK_VALUE`, PPh withheld):

| Periode | Current work | Invoice DPP | PPN (dipungut owner) | PPh dipotong | Net payable ke kontraktor |
| --- | ---: | ---: | ---: | ---: | ---: |
| 1 | 300.000.000 | 225.000.000 | 33.000.000 | 5.962.500 | 219.037.500 |

Pada preset ini PPN tidak ditambahkan ke kas yang dibayarkan owner; owner memungut PPN sendiri. Basis `CERTIFIED_WORK_VALUE` adalah asumsi default yang dapat diubah kebijakan kontrak (lihat §7).

## 5. Penerbitan Payment Certificate

Saat `CERTIFY` berhasil, dalam **satu transaksi database**:

1. Kunci pengajuan (`SELECT … FOR UPDATE`) dan baris kontrak; verifikasi status `OWNER_REVIEW`, belum ada sertifikat untuk revisi ini.
2. Jalankan engine (§4) dengan data `prev_certified` dari sertifikat terakhir, ledger DP/retensi, dan tax rule set.
3. Buat `payment_certificates` (`kind = PROGRESS`):
   - `certificate_no = PC-{contract.number}-{seq}`; `invoice_no = INV-{contract.number}-{seq}`;
   - `issue_date` = tanggal hari ini GMT+7; `due_date = issue_date + paymentTermsDays`;
   - snapshot baris & semua output engine; `tax_rule_set_id` dan tarif disalin;
   - `previous_certificate_id` = sertifikat `PROGRESS` terakhir (nullable).
4. Posting ledger (append-only):
   - `advance_ledger_entries`: `RECOVERED` sebesar `advance_recovery` (jika > 0);
   - `retention_ledger_entries`: `WITHHELD` sebesar `retention_withheld` (jika > 0).
5. Update pengajuan → `CERTIFIED`, simpan `certified_at`, `certified_by`, catatan sertifikasi per baris.
6. Buat `documents` (snapshot + status `PENDING`) untuk Payment Certificate dan Invoice; worker menghasilkan PDF & hash (dokumen 06).
7. Tulis `audit_events`.

Aturan:

- **BL-15** — `certificate_no`, `invoice_no`, dan `seq` unik per kontrak; nomor tidak pernah dipakai ulang.
- **BL-16** — Sertifikat bersifat immutable: tidak ada update/delete atas angka, baris, atau snapshot. Koreksi hanya lewat adjustment pengajuan berikutnya.
- **BL-17** — Idempotensi: `Idempotency-Key` pada request `CERTIFY`; mengulang request dengan key sama mengembalikan hasil yang sama; dua request paralel hanya menghasilkan satu sertifikat (unique constraint `application_revision_id`).
- **BL-18** — `POST .../certify` oleh Owner Reviewer adalah satu-satunya jalan membuat sertifikat `PROGRESS`. Tidak ada endpoint "buat sertifikat manual".
- **BL-19** — Pembayaran tidak masuk ke engine; status bayar sertifikat dihitung dari alokasi (dokumen 05).

## 6. Koreksi setelah sertifikat terbit

- Sertifikat tidak bisa diedit/dibatalkan.
- Kesalahan angka (over/under sertifikasi) dikoreksi pada pengajuan periode berikutnya dengan adjustment `CORRECTION` + `referenceCertificateId`:
  - nilai positif menambah tagihan (under-certified sebelumnya);
  - nilai negatif mengurangi tagihan (over-certified sebelumnya);
  - `affectsInvoiceDpp = true` untuk koreksi nilai pekerjaan; `false` untuk potongan non-DPP.
- Koreksi tidak mengubah `certified_cum` historis per item; ia menjadi baris adjustment di sertifikat periode koreksi.
- Jika periode sudah ditutup, koreksi masuk ke periode terbuka berikutnya.
- Perubahan fakta pengukuran setelah sertifikasi ditolak (PG-07); koreksi hanya lewat adjustment.

## 7. Tax rule set

| Field | Keterangan |
| --- | --- |
| `id`, `code`, `name` | Identitas |
| `effective_from`, `effective_to` | Tanggal berlaku inklusif-awal, eksklusif-akhir (nullable = tanpa batas); rentang tidak boleh tumpang tindih |
| `ppn_rate_bp`, `ppn_dpp_factor_num`, `ppn_dpp_factor_den` | Mis. 1200, 11, 12 |
| `pph_rates_bp` | JSONB per kategori: `SMALL_SBU`, `OTHER_SBU`, `NO_SBU`, `INTEGRATED_SBU` |
| `notes`, `source_url` | Referensi aturan |

- **BL-20** — Tarif tidak disimpan di kebijakan kontrak; rule set dipilih berdasarkan `tax_point_date = issue_date` sertifikat. Sertifikat menyalin rule set id + tarif ke snapshot sehingga hasil historis tidak berubah bila tarif diperbarui.
- **BL-21** — Admin dapat menambah rule set baru dengan `effective_from` di masa depan; rule set lama tidak diedit setelah ada sertifikat yang merujuknya (hanya rule set yang belum pernah dipakai yang boleh dikoreksi).
- Seed awal (contoh per 2026-12-28; wajib diverifikasi ke naskah resmi saat implementasi):
  - `ppn_rate_bp = 1200`, `dpp_factor = 11/12` — PPN 12% dengan DPP nilai lain untuk jasa (efektif 11%) sesuai PMK 131/2024.
  - `pph_rates_bp = { SMALL_SBU: 175, OTHER_SBU: 265, NO_SBU: 400, INTEGRATED_SBU: 265 }` — PP 9/2022 (masih berlaku; dievaluasi).
- Perubahan regulasi (mis. PPN atau PPh berubah): tambah rule set baru dengan `effective_from`; kontrak tidak perlu diubah.

## 8. Daftar aturan dan invariant

| ID | Aturan |
| --- | --- |
| BL-01 | Klaim kumulatif per item dalam satuan progres (qty/bp): `prev_certified ≤ claimed ≤ earned`; tanpanya `EMPTY_CLAIM` |
| BL-02 | Nilai periode = selisih kumulatif; tidak ada input nilai periode langsung |
| BL-03 | Klaim boleh parsial; sisa earned tetap terlihat sebagai underbilling |
| BL-04 | Adjustment wajib alasan; `CORRECTION` merujuk sertifikat lama |
| BL-05 | Satu pengajuan aktif per kontrak+periode |
| BL-06 | Submit butuh periode OPEN, pengukuran CONFIRMED, tanpa stale flag |
| BL-07 | Revisi baru menaikkan nomor revisi; revisi lama tersimpan |
| BL-08 | Approval internal PM → Finance, four-eyes |
| BL-09 | Owner: CERTIFY / REQUEST_CHANGES / REJECT dengan alasan |
| BL-10 | Setelah CERTIFIED tidak ada revisi |
| BL-11 | `prev_certified ≤ certified ≤ claimed ≤ earned` per item dalam satuan progres (qty/bp) saat sertifikasi; berlaku juga untuk baris kurang negatif |
| BL-12 | Engine murni, tanpa I/O/jam/random |
| BL-13 | Half-up per baris; total = jumlah baris; deterministik |
| BL-14 | `invoice_dpp ≥ 0` dan `net_payable > 0` (nol ditolak `NET_PAYABLE_ZERO`) |
| BL-15 | Nomor sertifikat/invoice unik dan tidak dipakai ulang |
| BL-16 | Sertifikat immutable |
| BL-17 | Penerbitan idempotent; dua request paralel hanya satu sertifikat |
| BL-18 | Sertifikat PROGRESS hanya lahir dari CERTIFY owner |
| BL-19 | Pembayaran tidak memengaruhi engine |
| BL-20 | Tarif dari tax rule set berdasarkan tanggal pajak; disalin ke snapshot |
| BL-21 | Rule set yang sudah dirujuk tidak diedit |

## 9. Edge cases

- **Sertifikasi parsial**: owner menurunkan beberapa item; baris yang sama dapat diklaim lagi di periode berikutnya selama `≤ earned`.
- **Klaim nol**: pengajuan tanpa klaim baru (semua `claimed_cum_progress = prev_certified_cum_progress`) dan tanpa adjustment ditolak `EMPTY_CLAIM`. Pengajuan yang hanya berisi adjustment (mis. koreksi) diizinkan selama guard `invoice_dpp`/`net_payable` lolos.
- **Sertifikat dengan net payable nol** (mis. retensi/DP menyerap seluruh nilai): ditolak `NET_PAYABLE_ZERO` untuk semua jenis sertifikat (termasuk `RETENTION_RELEASE`); adjustment harus dipindah ke periode lain.
- **Baris kurang negatif**: progres (`cum_percent_bp`) naik 0→10000, nilai earned menjadi semakin negatif. Semua perbandingan (`prev ≤ claimed ≤ earned`, `certified ≤ claimed`) memakai satuan progres; `underbilling` dihitung per tanda (dokumen 03 §4); `advance_recovery` dan `retention_withheld` = 0 bila `current_work_value ≤ 0`. Sertifikasi parsial baris kurang yang tersisa tetap bisa diklaim periode berikutnya (sampai bp = 10000).
- **`current_work_value` negatif atau nol** (mis. baris kurang diukur sebelum pekerjaan positifnya): DP recovery dan retensi = 0; `invoice_dpp` bisa negatif dan ditolak guard — pindahkan pengukuran/pengajuan ke periode dengan nilai positif cukup, atau sesuaikan adjustment.
- **DP belum pernah diterima**: engine tetap mengizinkan recovery sesuai kebijakan; penerimaan DP tidak dilacak di v1.
- **Addendum setelah sertifikat**: nilai item lama tidak berubah; item baru mulai dari progres 0 pada pengukuran berikutnya.
- **Sertifikat dalam satu periode**: hanya satu sertifikat `PROGRESS` per periode (satu pengajuan `CERTIFIED`; pengajuan `REJECTED`/`CANCELLED` boleh diganti). Sertifikat `PROGRESS` periode lain dan sertifikat `RETENTION_RELEASE` memakai `issue_date` masing-masing untuk memilih tax rule set; tidak ada dua sertifikat `PROGRESS` untuk periode yang sama.
- **Tax rule set berubah di tengah periode**: tanggal pajak = `issue_date` sertifikat; sertifikat yang terbit setelah tanggal efektif memakai rule set baru, sertifikat sebelumnya tetap memakai snapshot tarif lamanya.
- **Pembulatan pada item negatif**: `round_half_up` dengan tanda (nilai absolut dibulatkan lalu diberi tanda) sehingga simetris.
- **Adjustment berlebihan**: guard `INVOICE_DPP_NEGATIVE` / `NET_PAYABLE_NEGATIVE` menolak penerbitan; solusinya memindahkan adjustment ke periode berikut atau mengurangi klaim.
- **Revisi pengajuan setelah owner minta perubahan**: revisi baru harus melalui approval internal lagi (BL-08).
- **Pengajuan stale setelah addendum**: wajib refresh versi kontrak sebelum submit/sertifikasi.

## 10. Asumsi perpajakan dan batasan model

Asumsi berikut eksplisit dan **bukan nasihat pajak**; wajib divalidasi konsultan pajak sebelum penggunaan nyata:

1. **Pajak atas DP tidak dimodelkan v1.** Penerimaan kas DP tidak dilacak, dan PPN/PPh yang mungkin terutang saat DP diterima (lihat DJP Coretaxpedia faktur uang muka) tidak dihitung. Sertifikat progres menghitung pajak atas porsi setelah amortisasi DP.
2. **Dasar PPh final selalu `invoice_dpp`** (jumlah yang ditagihkan sebelum PPN), terlepas dari `ppnBasis`. Pada kontrak pemerintah yang memakai `ppnBasis = CERTIFIED_WORK_VALUE`, PPN dihitung dari `current_work_value` sedangkan PPh tetap dari `invoice_dpp` — ini pilihan model yang disengaja dan dapat diubah bila validasi pajak menentukan lain.
3. **`ppnBasis = CERTIFIED_WORK_VALUE`** berarti PPN dikenakan atas nilai pekerjaan termasuk bagian yang ditahan sebagai retensi pada sertifikat progres; konsekuensinya sertifikat `RETENTION_RELEASE` tidak menambah PPN. Sebaliknya `INVOICE_DPP` menunda PPN retensi sampai release. Keduanya tersedia sebagai flag kebijakan.
4. Tarif & pemetaan kategori PPh pada seed (`docs/04` §7) adalah data per 2026-12-28; perubahan regulasi ditangani dengan menambah tax rule set baru.

## 11. Requirement turunan (untuk PRD)

- `PRD-APP-01..08` — buat pengajuan, draft baris, adjustment, submit, revisi, approval internal, batalkan, daftar/detail.
- `PRD-CRT-01..06` — review owner, sertifikasi per item, request changes, reject, sertifikat & invoice otomatis, PDF.
- `PRD-ENG-01..05` — engine deterministik (DP, retensi, pajak, adjustment, guard).
- `PRD-TAX-01..03` — tax rule set admin, pemilihan berdasarkan tanggal, snapshot tarif.

## 12. Referensi

- RICS *Interim valuations and payment* (2025); *Commercial management of construction* (2024).
- FIDIC Red Book 2017 Sub-Clause 14.2.3, 14.3, 14.9.
- Peraturan LKPP No. 3 Tahun 2026 (pembayaran ≤ kemajuan; potongan DP/retensi/pajak/denda).
- PMK 131/2024; PMK 11/2025; PP 9/2022; DJP *Aspek Perpajakan Usaha Jasa Konstruksi* (2026); DJP Coretaxpedia faktur uang muka & pelunasan.
- AIA G702/G703; Procore invoice statuses; Autodesk Build payment application stages; Modern Treasury ledger guarantees; Stripe/PayPal idempotency.
- Daftar lengkap: `99-references.md`.
