# Case Study — Situpay

> Status: **draft (belum diimplementasikan), 2026-12-28**
> Aturan: dokumen ini tidak boleh memuat angka hasil, klaim performa, atau testimoni sebelum implementasi & pengukuran nyata ada. Semua metrik di bawah berstatus `TBD` sampai diisi dengan tanggal, environment, dan perintah yang bisa direproduksi.

## 1. Ringkasan

Situpay adalah *billing certification & receivables control plane* untuk kontraktor utama menengah di Indonesia: mengubah kontrak, pengukuran progres, dan keputusan approval menjadi sertifikat pembayaran yang deterministik, dokumen immutable yang bisa diverifikasi, dan piutang yang terlacak.

## 2. Konteks dan masalah

- Progress billing konstruksi adalah proses kontrak (`opname → berita acara → sertifikasi → invoice → pajak → pembayaran → retensi → BAST`), bukan sekadar pencatatan.
- Di kontraktor menengah proses ini hidup di spreadsheet: error kumulatif, DP/retensi/pajak dihitung ulang manual, approval tidak berjejak, dokumen bisa diedit setelah dikirim, owner tidak punya kanal sertifikasi resmi.
- Pasar lokal sudah ramai suite all-in-one; celah yang dituju adalah kedalaman kontrol billing yang dapat diaudit dan sesuai aturan kontrak Indonesia (DP, retensi 5%, PPN/PPh, cap variasi, dokumen).
- (Isi dengan ringkasan riset & referensi setelah validasi; detail di `99-references.md`.)

## 3. Tujuan dan batasan

- Menunjukkan kompetensi full stack: NestJS/TypeScript modular monolith + worker, PostgreSQL/Prisma, Next.js, object storage, testing, security, deploy.
- Domain correctness di atas fitur: engine deterministik, invariant teruji, dokumen immutable.
- Solo, data sintetis, bukan nasihat pajak/hukum, tanpa integrasi produksi ke instansi/bank.

## 4. Solusi

- **Policy-driven contract**: SOV berversi (item `QUANTITY`/`WEIGHT`, baris kurang), kebijakan dibekukan saat aktivasi, preset Swasta & Pemerintah.
- **Progres kumulatif terpisah**: pengukuran QS → konfirmasi PM; earned value; anti-overbilling invariant.
- **Payment application & certification**: klaim kumulatif, revisi berversi, approval PM → Finance (four-eyes), owner certify per item di portal lintas tenant.
- **Billing engine murni**: nilai periode = delta kumulatif; DP recovery proporsional/FIDIC; retensi berplafon; adjustment; PPN/PPh dari tax rule set berversi; net payable; guard.
- **Ledger & dokumen**: ledger DP/retensi append-only; release via PHO/FHO; sertifikat/invoice immutable dengan snapshot, SHA-256, QR verifikasi; PDF async via worker.
- **AR & pembayaran**: alokasi parsial banyak-ke-banyak, unallocated credit, reversal, aging turunan.

Detail: `02`–`06` domain, `11-architecture.md`, `12-data-model.md`, `13-api.md`.

## 5. Keputusan teknis utama

1. **Stack NestJS + TypeScript + PostgreSQL** (ADR-0001/0002) — menutup celah bukti backend NestJS di CV, satu bahasa untuk API/web, modular monolith + worker.
2. **Engine murni + snapshot** (ADR-0004) — semua angka dapat direproduksi dari input, policy, tax rule set; dokumen terbit immutable.
3. **Policy & pajak sebagai data berversi** (ADR-0003) — preset & tax rule set dengan tanggal efektif, bukan hardcode.
4. **Portal owner sebagai tenant terpisah project-scoped** (ADR-0005) — isolasi 404, undangan token, visibilitas terbatas.
5. **Job table PostgreSQL + worker** (ADR-0011) — tanpa Redis/RabbitMQ; cukup untuk skala portofolio, trade-off dicatat.

## 6. Verifikasi dan bukti

**Belum ada hasil implementasi.** Tabel ini wajib diisi setelah pengukuran nyata.

| Metrik | Target | Hasil (TBD) | Tanggal / environment / perintah |
| --- | --- | --- | --- |
| Golden case engine | 10/10 lulus | TBD | |
| Property tests invariant | lulus semua | TBD | |
| Unit & integration tests | semua hijau | TBD | |
| E2E API | 10 skenario lulus | TBD | |
| Playwright + axe | 0 critical/serious | TBD | |
| Benchmark engine 5.000 item | < 50 ms | TBD | |
| API baca p95 | ≤ 300 ms lokal | TBD | |
| Render PDF 500 baris | ≤ 2 detik | TBD | |
| Security scan | 0 high/critical, 0 secret | TBD | |
| Load test | p95 & error rate | TBD | |
| Deploy publik | sehat + smoke lulus | TBD | |

## 7. Pembelajaran

Akan diisi setelah implementasi. Jangan menulis pelajaran/insiden yang tidak terjadi.

## 8. Keterbatasan yang diketahui

- Bukan produk komersial; data sintetis; tidak ada integrasi pajak/bank/payment nyata.
- Perhitungan pajak/retensi adalah model yang dapat dikonfigurasi, bukan nasihat profesional.
- Tanpa reopen periode, tanpa dukungan multi-currency, tanpa sub-SOV subkontraktor, tanpa impor mutasi bank/S-curve (v1.1).
- Job queue berbasis DB; tanpa RLS Postgres (enforcement di aplikasi + test).

## 9. Deploy publik

Target: web Vercel, API & worker Railway, Neon PostgreSQL, Cloudflare R2. URL akan dicantumkan setelah deploy nyata; jangan mencantumkan URL yang belum aktif.
