# ADR-0003 — Contract policy versioning, preset, dan tax rule set

- Status: accepted
- Date: 2026-12-28
- Deciders: owner, implementation agent

## Context

- Kontrak konstruksi Indonesia sangat bervariasi: kontrak swasta bebas menentukan DP, retensi, termin, denda; proyek pemerintah punya batas khusus (DP bervariasi menurut kategori penyedia & nilai kontrak — hingga 50% untuk UMK pada band Rp50–200 juta, serta maksimum 30%/20%/15% menurut kategori/nilai; retensi 5%, denda 1‰/hari, cap variasi 10%).
- Tarif pajak berubah menurut regulasi dan waktu (PPN 12% × DPP 11/12; PPh final 1,75–4% per kategori SBU, sedang dievaluasi).
- Angka billing harus bisa direproduksi dan diaudit: perubahan aturan tidak boleh mengubah dokumen yang sudah terbit.

## Decision

1. **Contract policy adalah data tervalidasi** (JSONB schema versioned) di dalam `contract_versions.policy`:
   - DP (`percentBp`, `recoveryMethod`, parameter FIDIC), retensi (`percentBp`, `capPercentBp`, `phoReleaseBp`, `fhoReleaseBp`), profil pajak (`ppnCollector`, `ppnBasis`, `pphCategory`, `pphWithheldByOwner`), `paymentTermsDays`, `penalty`, `variationCap`, `rounding`.
   - **Dibekukan saat aktivasi**; tidak diubah addendum di v1.
2. **Preset kebijakan** (`PRIVATE_DEFAULT`, `GOVERNMENT_PERPRE46_2025`) adalah data (`policy_presets`) berisi nilai awal + batasan (mis. tabel batas DP berdasarkan kategori penyedia & nilai kontrak). Preset mengisi form; nilai final tervalidasi masuk snapshot kontrak.
3. **Tarif pajak tidak disimpan di policy**. `tax_rule_sets` berversi dengan `effective_from`/`effective_to`, dikelola Admin, dipilih berdasarkan `tax_point_date = issue_date` sertifikat. Sertifikat menyalin rule set id + tarif ke snapshot.
4. Konstanta regulasi (batas DP, tarif) **bukan hardcode di engine**, melainkan data seed yang wajib diverifikasi ke naskah resmi saat implementasi.

## Consequences

Positif:

- Kontrak pemerintah & swasta dilayani tanpa if-else khusus domain.
- Perubahan regulasi = tambah rule set / preset baru, bukan migrasi kode.
- Histori deterministik: snapshot policy + tarif tersimpan.

Negatif / risiko:

- Schema policy JSONB perlu validator ketat (Zod) + test; tidak ada foreign key untuk field di dalam JSON.
- Kebijakan tidak dapat diubah setelah aktivasi → perubahan termin/retensi butuh kontrak baru atau fitur amendment (open item).
- Salah data seed = salah demo; butuh review terhadap sumber primer dan catatan asumsi.

## Alternatif

- **Hardcode aturan Indonesia di engine**: cepat awalnya, tetapi gagal untuk variasi kontrak dan perubahan regulasi.
- **Policy dapat diedit kapan saja**: fleksibel, tetapi membahayakan audit & determinisme; ditolak.
- **Tarif pajak di policy kontrak**: sederhana, tetapi membuat kontrak kedaluwarsa saat regulasi berubah dan menduplikasi data tarif.

## Referensi

- [Domain 02](../02-domain-kontrak-sov.md), [Domain 04 §7](../04-domain-billing-sertifikasi.md)
- Perpres 46/2025; Peraturan LKPP 3/2026; PMK 131/2024; PP 9/2022 (lihat `99-references.md`).
