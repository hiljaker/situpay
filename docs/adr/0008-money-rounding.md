# ADR-0008 — Representasi uang, kuantitas, persentase, dan pembulatan

- Status: accepted
- Date: 2026-12-28
- Deciders: owner, implementation agent

## Context

Situpay menghitung nominal rupiah dari kombinasi:

- kuantitas desimal × harga satuan desimal (`QUANTITY`);
- bobot/persentase × nilai item (`WEIGHT`);
- persentase kebijakan (DP, retensi, PPN, PPh);
- penjumlahan ratusan/ribuan baris.

Floating point tidak dapat diterima untuk uang: `0.1 + 0.2`, pembulatan bankir vs half-up, dan selisih 1 rupiah dapat memicu ketidakkonsistenan antar periode. JavaScript `number` aman untuk integer sampai `Number.MAX_SAFE_INTEGER` (9.007.199.254.740.991), jauh di atas nilai proyek portofolio.

## Decision

- **Uang** = integer rupiah (`BIGINT` di PostgreSQL; integer JSON; divalidasi `Number.isSafeInteger`). Tidak ada sen (IDR minor unit exponent 0).
- **Persentase** = integer basis poin (`0..10000`, 1 bp = 0,01%).
- **Quantity** = `NUMERIC(18,4)`, **unit_rate** = `NUMERIC(18,2)`; di API dikirim sebagai string desimal; perhitungan memakai library desimal integer-safe (mis. `decimal.js`/`big.js`) di domain, lalu dikonversi ke rupiah.
- **Pembulatan**: `ROUND_HALF_UP` ke rupiah per baris; nilai turunan (earned per item, `current_work_value` per item) dibulatkan per baris lalu dijumlahkan; tidak ada pembulatan ulang total. Fungsi `round_half_up` memakai aritmetika integer/bigint (`floor((2n + d) / (2d))` untuk non-negatif; tanda ditangani simetris).
- **PPN** dihitung dengan integer: `round_half_up(ppn_base × ppn_rate_bp × factor_num / (10000 × factor_den))` — mis. 12% × 11/12 = 11% efektif; tidak ada float di jalur perhitungan.
- **Pembulatan hanyalah `PER_LINE_HALF_UP`** di v1 (tidak dikonfigurasi).
- Semua nilai uang/turunan disimpan sebagai integer; tidak ada kolom `FLOAT`/`DOUBLE PRECISION` untuk nominal.

## Consequences

Positif:

- Tidak ada error floating point; hasil deterministik lintas runtime.
- Konservasi angka bisa diuji properti (total = jumlah baris).
- Representasi basis poin menghindari persentase desimal.

Negatif / risiko:

- Klien harus menerima bahwa qty/rate berupa string desimal dan uang berupa integer.
- Nilai kontrak sangat besar (> 9×10^15 rupiah) di luar safe integer; tidak relevan untuk portofolio, tetapi divalidasi.
- Perhitungan dengan library desimal butuh disiplin konversi (tidak mencampur number float).

## Alternatif

- **Float**: ditolak—tidak deterministik untuk finansial.
- **Simpan dalam sen/digits desimal (decimal.js langsung di DB)**: lebih fleksibel untuk multi-mata uang, tetapi menambah kompleksitas; IDR tidak memakai sen.
- **Banker's rounding**: valid untuk statistik, tetapi praktik invoice Indonesia umumnya half-up; pilihan harus eksplisit dan konsisten.

## Referensi

- [Stripe currencies (minor unit)](https://docs.stripe.com/currencies); [shopspring/decimal](https://github.com/shopspring/decimal) (referensi konsep);
- [Domain 04 §4.3](../04-domain-billing-sertifikasi.md), [Domain 02 §3.3](../02-domain-kontrak-sov.md).
