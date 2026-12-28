# ADR-0004 — Valuasi kumulatif dan fakta billing immutable

- Status: accepted
- Date: 2026-12-28
- Deciders: owner, implementation agent

## Context

Praktik standar (RICS, FIDIC, Procore/Autodesk, CMiC) menghitung tagihan secara **kumulatif**: nilai pekerjaan sampai cutoff dikurangi nilai yang sudah disertifikasi sebelumnya. Menyimpan "nilai periode ini" secara langsung menyebabkan:

- drift ketika periode lalu dikoreksi;
- sulit membuktikan underbilling/overbilling;
- risiko double counting/retensi/DP.

Selain itu, sertifikat yang sudah dikirim ke owner tidak boleh berubah diam-diam.

## Decision

1. **Pengukuran progres** adalah fakta terpisah (dokumen 03): kumulatif per item SOV (`cum_qty` / `cum_percent_bp`), diinput QS, dikonfirmasi PM; revisi membentuk nomor revisi baru (lama `SUPERSEDED`). Validasi: progres kumulatif (qty/bp) tidak boleh turun di bawah progres tersertifikasi (anti-overbilling; berlaku sama untuk item positif & baris kurang negatif).
2. **Pengajuan pembayaran** menyimpan klaim kumulatif per item; revisi berversi sebelum sertifikasi; `prev_certified ≤ claimed ≤ earned` **dalam satuan progres (qty/bp)**.
3. **Sertifikasi owner** menetapkan kumulatif tersertifikasi per item; `prev_certified ≤ certified ≤ claimed` **dalam satuan progres (qty/bp)**.
4. **Engine** menurunkan `current_work_value = Σ(certified_cum − prev_certified_cum)` lalu DP, retensi, adjustment, pajak, net payable. Tidak ada input nilai periode langsung.
5. **Sertifikat adalah fakta immutable**: tidak ada update/delete; koreksi lewat adjustment di pengajuan periode berikutnya (referensi sertifikat lama).
6. **Periode ditutup tanpa reopen**; data terlambat masuk lewat pengukuran kumulatif dan adjustment periode berikutnya.

## Consequences

Positif:

- Koreksi bekerja alami (kumulatif), konservasi angka bisa diuji properti.
- Underbilling = `earned − certified` per item, objektif.
- Overbilling dicegah invariant; audit trail lengkap (revisi lama tersimpan).
- Dokumen terbit dapat direproduksi dari snapshot.

Negatif / risiko:

- Pengguna harus memahami input kumulatif (bukan "tambah periode ini") → desain UI harus jelas (kolom prev/current/cumulative).
- Penurunan progres setelah sertifikasi tidak bisa dilakukan di v1 (open item D-12).
- Revisi & staleness menambah kompleksitas state (perlu test khusus).

## Alternatif

- **Simpan nilai per periode**: sederhana di UI, tetapi rapuh terhadap koreksi dan carry-over.
- **Izinkan edit sertifikat terbit**: nyaman, tetapi menghancurkan audit & verifikasi dokumen.
- **Reopen period**: mirip proyek sebelumnya, tetapi menambah state berbahaya; periode tertutup + adjustment ke depan lebih aman.

## Referensi

- RICS *Interim valuations and payment* (2025); FIDIC Red Book 2017 Sub-Clause 14.3; CMiC Job Billing overview.
- [Domain 03](../03-domain-progress-valuasi.md), [Domain 04](../04-domain-billing-sertifikasi.md), [Decision log](../07-decision-log.md) D-04, D-07, D-08, D-11, D-17.
