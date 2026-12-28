# Test Strategy — Situpay v1

> Status: draft (v0.1, 2026-12-28)
> Depends on: 02–06 domain, 10-srs, 11-architecture, 12-data-model, 13-api
> Feeds: CI, `15-acceptance.md`

## 1. Prinsip pengujian

1. **Aturan domain diuji sebagai fungsi murni**: engine billing, policy validation, earned value, dan release retensi diuji tanpa database/HTTP.
2. **Setiap rule ID** (`CT-*`, `PG-*`, `BL-*`, `DP-*`, `RT-*`, `PY-*`, `AR-*`, `AC-*`, `AP-*`, `DOC-*`, `AU-*`) punya minimal satu test atau skenario acceptance yang merujuknya.
3. **Invariant diuji sebagai properti**, bukan hanya contoh: DP tidak over-recover, retensi tidak over-cap, total invoice konservasi, hasil tidak bergantung urutan input.
4. **Konkurensi & idempotensi diuji dengan request paralel nyata** terhadap PostgreSQL (bukan mock).
5. **Bukti, bukan klaim**: angka di case study hanya diisi dari hasil yang benar-benar dijalankan.

## 2. Level pengujian

| Level | Tool | Cakupan |
| --- | --- | --- |
| Unit domain | Jest + `fast-check` | `domain/money`, `domain/policy`, `domain/progress`, `domain/billing-engine`, `domain/tax`, `domain/retention` |
| Unit & component web | Vitest + React Testing Library | format angka, form, komponen status, guard UI |
| Integrasi API | Jest + NestJS Testing + PostgreSQL test (Docker/Testcontainers) | service, transaksi, row lock, unique constraint, Prisma, job worker |
| E2E API | Supertest terhadap API hidup + DB test terpisah | alur lintas module, auth cookie, idempotency, error code |
| E2E browser | Playwright + axe | alur pengguna utama kontraktor & owner, aksesibilitas |
| Security | test khusus + gitleaks + audit dependensi | IDOR lintas tenant, CSRF/Origin, rate limit, header, secret |
| Performance | benchmark domain + load test (k6 atau autocannon) | engine latency, endpoint baca, alur tulis |
| Dokumen | test render + hash | determinisme snapshot→PDF, QR/verifikasi, status job |

## 3. Golden cases engine (wajib)

Data sintetis; angka mengikuti contoh di dokumen 04/05.

| ID | Skenario | Ekspektasi kunci |
| --- | --- | --- |
| G-01 | Swasta: DP 20% proporsional, retensi 5% cap 5%, 3 periode hingga 100% | Tabel §4.5 dokumen 04: net payable 243.787.500 / 325.050.000 / 243.787.500; DP lunas; retensi 50.000.000; total invoice DPP 750.000.000 |
| G-02 | Retensi mencapai cap di tengah proyek | Potongan periode berikutnya 0; `withheld_total` tidak pernah > cap |
| G-03 | FIDIC threshold: sebelum ambang, tepat di ambang, setelah ambang, saldo DP habis | Recovery 0 → 25% × current work → dibatasi sisa DP |
| G-04 | Adjustment: DPP vs post-tax, termasuk denda dan koreksi | `invoice_dpp` dan `net_payable` sesuai rumus; guard negatif/zero |
| G-05 | Pajak swasta vs pemerintah; `INVOICE_DPP` vs `CERTIFIED_WORK_VALUE`; pembulatan 11/12 | PPN/nilai `ppn_charged_to_owner`/`pph_deducted` benar; total sesuai |
| G-06 | Release retensi PHO 50% / FHO 50% dan Pemerintah 0% / 100%; `ppnBasis` berbeda | Amount release, PPN release, PPh, net payable; saldo ledger 0 setelah FHO |
| G-07 | Konservasi pembulatan: banyak item dengan pecahan .5 | Jumlah nilai item = total; tidak ada selisih 1 rupiah |
| G-08 | Baris kurang `WEIGHT` negatif (progres bp 0→10000, sertifikasi parsial, underbilling) | Earned menjadi lebih negatif saat progres naik; perbandingan `prev/claimed/certified/earned` memakai bp dan lolos; `progress_gap ≥ 0`; `unbilled_deduction_total` benar; nilai kontrak versi turun tetapi plafon retensi high-water mark tidak turun; `advance_recovery = 0` & `retention_withheld = 0` saat `current_work_value ≤ 0`; `invoice_dpp` negatif ditolak guard |
| G-09 | Rule set berversi: sertifikat pada dua tanggal efektif berbeda | Memilih rule set sesuai tanggal; tarif tersalin ke snapshot; histori tidak berubah |
| G-10 | Kategori PPh (`SMALL_SBU` 175, `OTHER_SBU` 265, `NO_SBU` 400, `INTEGRATED_SBU` 265) | `pph_amount` sesuai kategori |

## 4. Property-based tests (fast-check)

Generator: `contractSum` (1e8–1e12), DP 0–30%, retensi 0–10%, 1–200 item, 1–60 sertifikat, progress monoton, adjustment kecil.

| Properti | Rumus/ketentuan |
| --- | --- |
| Konservasi nilai pekerjaan | `Σ current_work_value` seluruh sertifikat = `certified_cum` akhir |
| DP tidak over-recover | `Σ advance_recovery ≤ advance_amount`; total = `advance_amount` bila seluruh kontrak tersertifikasi & `PROPORTIONAL` |
| Retensi tidak over-cap | `Σ retention_withheld ≤ cap_amount` |
| Identitas invoice | `invoice_dpp = current_work_value − advance_recovery − retention_withheld + Σ adjustment_dpp` |
| Net payable | `net_payable = invoice_dpp + ppn_charged − pph_deducted + Σ adjustment_post_tax` |
| Determinisme | Input sama → output sama (tanpa jam/random); permutasi urutan baris → output sama |
| Release ≤ saldo | `release_amount ≤ held_balance`; total release = total withheld setelah FHO (bila 100%) |
| Rounding | Semua nominal integer; tidak ada pecahan rupiah; `round_half_up` simetris untuk tanda |
| Progress cap | `earned_cum_value` per item dalam `[0, amount]` (atau `[amount, 0]` untuk item negatif); `progress_gap ≥ 0` untuk item positif & negatif |
| Underbilling bertanda | `unbilled_value_signed = earned − certified`; `unbilled_work_total` (positif) + `unbilled_deduction_total` (absolut negatif) konsisten; `net_unbilled = Σ unbilled_value_signed` |
| Recovery/retensi non-negatif | `advance_recovery ≥ 0`, `retention_withheld ≥ 0`; keduanya 0 saat `current_work_value ≤ 0` |
| Cap high-water mark | Setelah addendum kurang, `withheld_total ≤ cap_amount` tetap berlaku dan tidak ada withholding baru melebihi cap |

## 5. Integration tests (API + PostgreSQL)

| ID | Skenario |
| --- | --- |
| I-01 | Certify paralel pada pengajuan yang sama → tepat satu sertifikat & satu set entri ledger; request lain 409 |
| I-02 | Dua alokasi paralel pada sertifikat yang sama melebihi `net_payable` → satu ditolak `OVER_ALLOCATION` |
| I-03 | Submit pengajuan bersamaan dengan tutup periode → hasil konsisten (salah satu kalah dengan kode jelas) |
| I-04 | Approval step diputuskan dua aktor bersamaan → satu menang, lainnya `APPROVAL_STALE` |
| I-05 | Four-eyes: user yang sama approve step 1 & 2 → `FOUR_EYES_VIOLATION` |
| I-06 | Idempotency: retry key sama mengembalikan status/body sama; payload beda → `IDEMPOTENCY_KEY_REUSED` |
| I-07 | Revisi pengukuran setelah pengajuan draft → `MEASUREMENT_STALE`; refresh membuat revisi aplikasi baru |
| I-08 | Addendum approved → versi kontrak baru, item baru, draft aplikasi lama stale |
| I-09 | Partial unique: dua periode OPEN, dua pengajuan aktif, dua release milestone sama → ditolak DB |
| I-10 | Trigger immutability: UPDATE/DELETE pada `payment_certificates`, `audit_events`, ledger entries → error |
| I-11 | Job worker: dua worker paralel mengklaim job sama → satu memproses; retry setelah gagal; status akhir benar |
| I-12 | Impor SOV: file dengan 1 baris error → commit ditolak, tidak ada item dibuat (rollback) |
| I-13 | Invitation: token expired/used → error; accept membuat membership role benar |
| I-14 | Tenant isolation: user org lain mengakses tiap resource → 404; owner tidak melihat draft |
| I-15 | Tutup periode memblokir pengajuan/perubahan berikutnya; data periode tetap terbaca |
| I-16 | Pembayaran: reversal alokasi (`direction=REVERSE`, amount positif, `reverses_allocation_id` unik, wajib alasan), void payment (dengan/tanpa alokasi), unallocated credit; alokasi aktif = Σ ALLOCATE − Σ REVERSE |
| I-17 | Akses owner per proyek: user org owner tanpa `project_owner_access` → 404; undangan proyek A tidak membuka proyek B milik org owner yang sama; menghapus akses mencabut akses |
| I-18 | Event PHO/FHO `REJECTED` dapat diganti event baru; partial unique hanya untuk event non-REJECTED; event CONFIRMED tetap tidak dapat diubah |
| I-19 | Tutup kontrak: `CONTRACT_CLOSE_BLOCKED` saat prasyarat belum terpenuhi; sukses setelah FHO confirmed, semua periode CLOSED, tanpa pengajuan berjalan, saldo retensi 0; setelah CLOSED periode/pengajuan baru ditolak |
| I-20 | Revisi dokumen: dokumen `READY` tidak ditimpa; revisi baru punya nomor revisi & `verification_code` baru; revisi lama tetap READY & dapat diverifikasi; hash snapshot otoritatif |

## 6. E2E API / browser scenarios

| ID | Alur |
| --- | --- |
| E-01 | **Siklus swasta lengkap**: register → proyek → kontrak draft → SOV manual/impor → aktivasi → periode → opname → konfirmasi → pengajuan → approval PM & Finance → owner certify → sertifikat & invoice → unduh dokumen → pembayaran & alokasi → tutup periode |
| E-02 | **Siklus pemerintah**: preset Pemerintah (DP dalam batas, retensi 5%, denda 1‰, variasi 10% BLOCK), PPN collector owner, PPh withheld; net payable sesuai |
| E-03 | **Revisi pengajuan**: owner minta perubahan → revisi baru → approval ulang → certify |
| E-04 | **Addendum**: buat CO tambah & kurang → approval → versi baru → stale draft → refresh |
| E-05 | **Retensi & PHO/FHO**: catat PHO → owner konfirmasi → release certificate → FHO → sisa release habis; kontrak dapat ditutup |
| E-06 | **Pembayaran & aging**: dua transfer parsial lintas dua sertifikat; aging pada tanggal tertentu; ekspor CSV |
| E-07 | **Undangan owner**: undang email baru → terima → login → antrean review → akses hanya proyeknya |
| E-08 | **Dokumen & verifikasi**: dokumen READY, QR verifikasi publik mengembalikan metadata & hash; signed URL kadaluarsa; akses tenant lain 404 |
| E-09 | **Impor SOV**: CSV/XLSX valid → commit; file error → preview error dan commit ditolak |
| E-10 | **Underbilling**: earned > certified karena owner menurunkan angka; laporan underbilling menampilkan selisih per item |

Playwright menutup minimal: login, setup kontrak & SOV, opname & pengajuan, review owner & certify, pembayaran, halaman verifikasi, undangan. Axe dipindai pada rute utama desktop & mobile; target 0 pelanggaran critical/serious.

## 7. Security tests

- IDOR/tenant matrix: setiap endpoint resource diuji dengan user org lain (kontraktor lain & owner lain) → 404.
- Owner tidak bisa melihat draft internal, record pengukuran mentah, atau melakukan aksi kontraktor; kontraktor tidak bisa melakukan aksi owner; owner tanpa `project_owner_access` untuk proyek → 404; undangan ke satu proyek tidak membuka proyek lain milik org owner yang sama.
- CSRF/Origin: request mutasi tanpa Origin/header kustom ditolak; origin tidak dikenal ditolak.
- Rate limit login/verify/invite; session fixation (token berubah saat login); cookie flags.
- gitleaks, `npm audit`/OSV scanner, `gosec` tidak relevan (TS), dependency review; test tidak memuat secret.
- Verifikasi publik tidak membocorkan nominal/item; kode sulit ditebak.

## 8. Performance & load

- Benchmark domain: 5.000 item SOV + 50 sertifikat (target < 50 ms) — angka dilaporkan aktual.
- Load test k6: skenario campuran GET detail pengajuan/sertifikat/ringkasan + satu tulis (submit/approve) terhadap DB seeded; laporkan p95, error rate, throughput.
- PDF benchmark: dokumen 500 baris; waktu render & ukuran file.
- Web bundle check: ukuran chunk rute utama.

## 9. CI gates

| Gate | Perintah (usulan) | Blokir merge? |
| --- | --- | --- |
| Format & typecheck | `pnpm format:check && pnpm typecheck` | Ya |
| Lint | `pnpm lint` | Ya |
| Unit domain & API | `pnpm test:unit` | Ya |
| Integrasi | `pnpm test:integration` (PostgreSQL service container) | Ya |
| Build API + web | `pnpm build` | Ya |
| Web test | `pnpm test:web` | Ya |
| OpenAPI lint + coverage | `pnpm openapi:lint` | Ya |
| Security scan | `gitleaks detect`, `npm audit --audit-level=high` | Ya |
| E2E API | `pnpm test:e2e` | Ya (CI) |
| Browser E2E + axe | `pnpm test:browser` | Ya (CI, bisa nightly pada awal) |
| Load test | `pnpm test:load` | Tidak (manual/nightly), hasil dicatat |

## 10. Coverage dan evidence

- Domain engine & policy: target ≥ 90% branch, diukur dengan coverage Jest; bukan tujuan itu sendiri—setiap rule ID harus teruji.
- API service: ≥ 75% line; route handler tipis.
- Web: komponen kritikal (form, tabel angka, status) diuji; sisanya lewat E2E.
- Hasil test/benchmark dicatat di case study dengan tanggal, environment, dan perintah yang bisa direproduksi. Jangan menyalin target sebagai hasil.

## 11. Data uji

- Seed demo deterministik (angka & ID tetap): 1 kontraktor, 2 owner org, proyek swasta & pemerintah, SOV ±20 item, beberapa periode, pengajuan, sertifikat, pembayaran.
- Fixture unit test di kode (JSON) untuk golden cases.
- Waktu disuntikkan (clock interface) di service; engine tidak membaca jam.
- Tidak ada data pribadi nyata.

## 12. Referensi

- Golang/TS property testing: `fast-check` docs.
- Playwright + axe; k6 docs.
- OWASP ASVS & WSTG (access control, session, input validation).
- Modern Treasury ledger invariants; PostgreSQL isolation docs.
- Daftar lengkap: `99-references.md`.
