# Domain 05 — DP, Retensi, Pembayaran, dan Piutang

> Status: draft (v0.1, 2026-12-28)
> Depends on: 01-glossary, 02-domain-kontrak-sov, 04-domain-billing-sertifikasi
> Feeds: 06-domain-approval-dokumen-portal, 12-data-model, 13-api

## 1. Tujuan

Dokumen ini mendefinisikan:

- ledger **uang muka (DP)** dan **retensi** yang append-only;
- event **PHO/FHO** dan aturan **pelepasan retensi** (`RETENTION_RELEASE` certificate);
- pencatatan **pembayaran** owner dan **alokasi** ke sertifikat;
- **piutang (AR)** dan **aging** yang diturunkan;
- aturan koreksi, konkurensi, dan idempotensi untuk uang masuk.

Semua ledger bersifat append-only: tidak ada update/delete; koreksi dilakukan dengan entri baru yang beralasan dan tercatat di audit.

## 2. Ledger DP

| Field `advance_ledger_entries` | Keterangan |
| --- | --- |
| `id`, `contract_id` | Identitas |
| `entry_type` | `ESTABLISHED` (+) atau `RECOVERED` (−) |
| `amount` | BIGINT rupiah, selalu positif |
| `certificate_id` | Wajib untuk `RECOVERED`; null untuk `ESTABLISHED` |
| `occurred_at`, `created_by` | Audit |

Aturan (DP-01..DP-05):

- **DP-01** — Saat kontrak diaktivasi, dibuat satu entri `ESTABLISHED` sebesar `advance_amount = round_half_up(advance.percentBp × baseline_contract_sum / 10000)`. Jika `advance.percentBp = 0`, tidak ada entri.
- **DP-02** — `advance_amount` tetap untuk seluruh umur kontrak; addendum tidak mengubahnya (D-05).
- **DP-03** — Setiap sertifikat `PROGRESS` memposting `RECOVERED` sebesar `advance_recovery` (jika > 0) dalam transaksi yang sama dengan penerbitan sertifikat.
- **DP-04** — Saldo DP = `Σ ESTABLISHED − Σ RECOVERED`, tidak pernah negatif. Total `RECOVERED` tidak pernah melebihi `advance_amount`.
- **DP-05** — Tidak ada penghapusan/ edit entri; pembatalan sertifikat tidak ada di v1.

Penerimaan kas DP dari owner tidak dilacak v1 (bukan piutang; lihat non-goals).

## 3. Ledger retensi

| Field `retention_ledger_entries` | Keterangan |
| --- | --- |
| `id`, `contract_id` | Identitas |
| `entry_type` | `WITHHELD` (+) atau `RELEASED` (−) |
| `amount` | BIGINT rupiah, selalu positif |
| `certificate_id` | Sertifikat `PROGRESS` (withheld) atau `RETENTION_RELEASE` (released) |
| `occurred_at`, `created_by` | Audit |

Aturan (RT-01..RT-06):

- **RT-01** — `WITHHELD` diposting bersamaan dengan sertifikat `PROGRESS` sebesar `retention_withheld` (dokumen 04).
- **RT-02** — Total `WITHHELD` kumulatif tidak pernah melebihi `cap_amount` (cap kumulatif, tidak berkurang oleh release). `cap_amount` dihitung dari **high-water mark** `contract_sum` seluruh versi yang pernah aktif sampai versi saat entri diposting (dokumen 02 §4.2); addendum yang mengurangi nilai kontrak tidak menurunkan plafon. Setiap posting `WITHHELD` memverifikasi `withheld_total_setelah_entri ≤ cap_amount` versi saat entri (row lock kontrak).
- **RT-03** — Saldo retensi (`held_balance`) = `Σ WITHHELD − Σ RELEASED`; selalu ≥ 0.
- **RT-04** — `RELEASED` hanya boleh lahir dari sertifikat `RETENTION_RELEASE` yang dipicu event PHO/FHO terkonfirmasi owner.
- **RT-05** — Kebijakan kontrak harus memenuhi `phoReleaseBp + fhoReleaseBp = 10000` bila `retention.percentBp > 0` (divalidasi saat aktivasi kontrak dan saat load policy).
- **RT-06** — Retensi tidak dilepas otomatis hanya karena progres mencapai 100%.

### 3.1 Event PHO/FHO

| Field `handover_events` | Keterangan |
| --- | --- |
| `id`, `contract_id`, `kind` | `PHO` atau `FHO` |
| `event_date` | Tanggal serah terima (date) |
| `note` | Catatan (opsional) |
| `created_by`, `created_at` | Dibuat Finance AR atau PM |
| `confirmed_by_owner_user_id`, `confirmed_at` | Dikonfirmasi Owner Reviewer |
| `rejection_comment` | Alasan bila `REJECTED` |
| `status` | `PENDING_OWNER` → `CONFIRMED` atau `REJECTED` |

- **RT-07** — PHO harus tercatat sebelum FHO; `event_date(FHO) ≥ event_date(PHO)`. Hanya boleh ada **satu event non-`REJECTED`** per jenis per kontrak (partial unique index `WHERE status <> 'REJECTED'`); percobaan membuat event saat event jenis sama masih `PENDING_OWNER`/`CONFIRMED` ditolak `HANDOVER_PENDING_EXISTS`/`HANDOVER_ALREADY_CONFIRMED`.
- **RT-08** — Event hanya bisa dikonfirmasi Owner Reviewer lewat portal; kontraktor tidak dapat mengonfirmasi event miliknya sendiri.
- **RT-09** — Event `CONFIRMED` memicu eligibility pelepasan retensi; event tidak dapat diubah setelah `CONFIRMED`.
- **RT-11** — Event `REJECTED` tidak mengunci: pencatat (PM/Finance) dapat membuat event baru untuk jenis yang sama; event lama tetap tersimpan sebagai riwayat. Event baru tetap harus memenuhi RT-07.

### 3.2 Perhitungan pelepasan retensi

Saat Finance menerbitkan `RETENTION_RELEASE` untuk milestone `m ∈ {PHO, FHO}`:

```text
withheld_total   = Σ entri WITHHELD
released_before  = Σ entri RELEASED sebelum sertifikat ini
held_balance     = withheld_total − released_before

target_cum_released(PHO) = round_half_up(withheld_total × phoReleaseBp / 10000)
target_cum_released(FHO) = round_half_up(withheld_total × (phoReleaseBp + fhoReleaseBp) / 10000)

release_amount = max(0, target_cum_released(m) − released_before)
release_amount = min(release_amount, held_balance)
```

- Sertifikat `RETENTION_RELEASE` hanya bisa diterbitkan jika event milestone `CONFIRMED`, belum ada sertifikat release untuk milestone itu, dan `release_amount > 0` (jika 0 → `NOTHING_TO_RELEASE`).
- **Jika FHO dikonfirmasi sebelum sertifikat release PHO diterbitkan**: release FHO melepas seluruh sisa saldo (target FHO = 100% dari `withheld_total`); upaya release PHO setelahnya → `NOTHING_TO_RELEASE`. Tidak ada kewajiban urutan penerbitan sertifikat release.
- **Pemetaan field sertifikat release**: `release_amount = release_dpp`, `current_work_value = 0`, `advance_recovery = 0`, `retention_withheld = 0`, `invoice_dpp = release_amount`; field pajak dihitung dengan rumus di bawah. Guard `NET_PAYABLE_ZERO` berlaku: `net_payable` wajib `> 0`.
- Perhitungan pajak (engine yang sama, input khusus release):

```text
release_dpp = release_amount
ppn_base    = (policy.tax.ppnBasis == INVOICE_DPP) ? release_dpp : 0
ppn_amount  = round_half_up(ppn_base × ppn_rate_bp × dpp_factor_num / (10000 × dpp_factor_den))
pph_amount  = round_half_up(release_dpp × pph_rate_bp / 10000)
ppn_charged_to_owner = (policy.tax.ppnCollector == CONTRACTOR) ? ppn_amount : 0
pph_deducted = policy.tax.pphWithheldByOwner ? pph_amount : 0
net_payable = release_dpp + ppn_charged_to_owner − pph_deducted
```

- **RT-10** — Jika `ppnBasis = INVOICE_DPP`, retensi belum ditagihkan PPN-nya saat withheld, sehingga PPN dikenakan saat release. Jika `ppnBasis = CERTIFIED_WORK_VALUE`, PPN sudah dikenakan atas nilai pekerjaan termasuk retensi pada sertifikat progres, sehingga release tidak menambah PPN. Ini asumsi model; lihat §7.
- Sertifikat `RETENTION_RELEASE` mendapat nomor `PC-{contract.number}-{seq}` (berbagi urutan dengan sertifikat progres), invoice `INV-...`, `due_date = issue_date + paymentTermsDays`, dan langsung menjadi piutang.
- Posting ledger: `RELEASED` sebesar `release_amount` dalam transaksi yang sama.
- Sertifikat release tidak mengubah `certified_cum` item; ia hanya mengurangi saldo retensi.

## 4. Pembayaran dan alokasi

### 4.1 Payment

| Field `payments` | Keterangan |
| --- | --- |
| `id`, `contract_id` | Identitas |
| `amount` | BIGINT > 0 |
| `paid_at` | Tanggal pembayaran (date, GMT+7) |
| `reference` | Nomor referensi bank/bukti (wajib, ≤ 100 karakter) |
| `method` | `BANK_TRANSFER` \| `CHEQUE` \| `CASH` \| `OTHER` |
| `note` | Opsional |
| `recorded_by`, `created_at` | Audit |
| `status` | `ACTIVE` \| `VOID` |

### 4.2 Allocation

| Field `payment_allocations` | Keterangan |
| --- | --- |
| `id`, `payment_id`, `certificate_id` | Identitas |
| `direction` | `ALLOCATE` atau `REVERSE` |
| `amount` | BIGINT > 0 (selalu positif) |
| `reverses_allocation_id` | Null untuk `ALLOCATE`; untuk `REVERSE`, menunjuk baris `ALLOCATE` yang dibalik (unik — satu alokasi hanya bisa di-reverse sekali) |
| `reversal_reason` | Wajib untuk `REVERSE` |
| `allocated_by_user_id`, `allocated_at` | Audit |

**Alokasi aktif** = `Σ amount` baris `ALLOCATE` − `Σ amount` baris `REVERSE` (per pembayaran dan per sertifikat). Reversal penuh: `amount` reversal = `amount` alokasi asal.

Aturan (PY-01..PY-08):

- **PY-01** — Pembayaran hanya untuk kontrak milik organisasi kontraktor yang sama; sertifikat harus milik kontrak yang sama.
- **PY-02** — Total alokasi aktif per pembayaran ≤ `payment.amount`; total alokasi aktif per sertifikat ≤ `certificate.net_payable` (dihitung setelah memperhitungkan baris `REVERSE`).
- **PY-03** — Alokasi boleh parsial dan banyak-ke-banyak (satu pembayaran ke beberapa sertifikat, satu sertifikat dari beberapa pembayaran).
- **PY-04** — Sisa pembayaran yang belum dialokasikan tetap tercatat sebagai **unallocated credit** dan dapat dialokasikan kemudian.
- **PY-05** — Alokasi & pencatatan pembayaran idempotent via `Idempotency-Key`; konkurensi dijaga row lock pada `payments` dan `payment_certificates`.
- **PY-06** — Pembatalan alokasi dilakukan dengan membuat baris `REVERSE` baru (alasan wajib, `reverses_allocation_id` unik, amount = amount alokasi asal); tidak ada delete. Pembayaran dapat di-`VOID` hanya jika tidak ada alokasi aktif; void tidak dihapus dari database.
- **PY-07** — Tidak ada overpayment/kelebihan alokasi per sertifikat; kelebihan ditolak `OVER_ALLOCATION`.
- **PY-08** — Status pembayaran sertifikat diturunkan: `UNPAID` (alokasi 0), `PARTIALLY_PAID` (0 < alokasi < net payable), `PAID` (alokasi = net payable). Status tidak disimpan sebagai kolom sumber kebenaran (boleh di-cache sebagai kolom generated/refresh).

## 5. Piutang dan aging

```text
outstanding(certificate) = certificate.net_payable − Σ alokasi aktif
due_date(certificate)    = certificate.issue_date + policy.paymentTermsDays
days_overdue(as_of)      = max(0, as_of − due_date)
```

Bucket aging per sertifikat pada tanggal laporan `as_of` (hanya `outstanding > 0`):

| Bucket | Kondisi |
| --- | --- |
| Current | `as_of ≤ due_date` |
| 1–30 | `1 ≤ days_overdue ≤ 30` |
| 31–60 | `31 ≤ days_overdue ≤ 60` |
| 61–90 | `61 ≤ days_overdue ≤ 90` |
| >90 | `days_overdue > 90` |

- **AR-01** — Aging adalah turunan; tidak disimpan. Laporan memakai tanggal `as_of` eksplisit (default hari ini GMT+7).
- **AR-02** — Aging mencakup sertifikat `PROGRESS` dan `RETENTION_RELEASE` yang sudah terbit, termasuk yang sudah `CLOSED` kontraknya bila masih ada outstanding.
- **AR-03** — Ekspor CSV register piutang (`receivables?format=csv`) dan aging (`ar-aging?format=csv`) tersedia untuk Finance AR dan Contractor Admin.

## 6. Ringkasan proyek (turunan)

- `certified_cum` — Σ `certified_cum_value` item dari seluruh sertifikat `PROGRESS` terbit.
- `paid_cum` — Σ alokasi aktif ke sertifikat.
- `retention_held` — saldo ledger retensi.
- `dp_remaining` — `advance_amount − Σ RECOVERED`.
- `ar_outstanding` — Σ outstanding seluruh sertifikat.
- `earned_cum`, `underbilling` — dari dokumen 03.

## 7. Asumsi dan batasan

- Pajak atas retensi berbeda menurut kontrak dan praktik; model memisahkan `ppnBasis` (`INVOICE_DPP` vs `CERTIFIED_WORK_VALUE`) dan aturan release di §3.2. Bukan nasihat pajak; perlu validasi konsultan pajak sebelum produksi. Asumsi pajak lengkap (termasuk pajak atas DP dan dasar PPh) ada di `04-domain-billing-sertifikasi.md` §10.
- Bunga keterlambatan pembayaran, denda ke owner, write-off piutang, dan factoring tidak dimodelkan.
- Rekonsiliasi mutasi bank (impor CSV) dan integrasi API bank adalah **non-goal v1**; impor mutasi bank CSV adalah kandidat v1.1 (D-19).
- Pelacakan penerimaan kas DP tidak dimodelkan di v1; fokus pada amortisasi. Konsekuensi pajak atas DP (PPN/PPh saat uang muka diterima) juga tidak dihitung — lihat dokumen 04 §10.

## 8. Requirement turunan (untuk PRD)

- `PRD-RET-01..05` — event PHO/FHO, konfirmasi owner, penerbitan release certificate, ledger retensi.
- `PRD-PAY-01..06` — catat pembayaran, alokasi, unallocated credit, reversal, status bayar.
- `PRD-AR-01..03` — register piutang, aging, ekspor CSV.
- `PRD-DP-01..02` — saldo DP & riwayat recovery.

## 9. Referensi

- FIDIC Red Book 2017 Sub-Clause 14.9 (retention release) & 14.15.
- Perpres 46/2025; Peraturan LKPP 3/2026 (retensi 5%, pembayaran setelah PHO/FHO).
- DJP *Aspek Perpajakan Usaha Jasa Konstruksi* (2026); DJP Coretaxpedia.
- FASB Staff Educational Paper — Retainage (2025); RICS *Final account procedures* (2024).
- Modern Treasury Ledgers Guarantees; PostgreSQL transaction isolation.
- Daftar lengkap: `99-references.md`.
