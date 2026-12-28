# Performance Report — Situpay v1

> Tanggal pengukuran: 2026-12-28 (UTC 12:09–12:13)
> Environment: Apple M1, 8 GB RAM, macOS (darwin-arm64), Node.js v24.19.0, pnpm 10.14.0, PostgreSQL 16 (Docker lokal, port 54320), API NestJS 11 + Prisma 6 di lokal (tanpa worker/render saat load test).
> Status: hasil aktual dari eksekusi nyata; dibandingkan dengan target `docs/10-srs.md` §4 tanpa memalsukan angka.

## 1. Ringkasan hasil vs target

| Requirement | Target | Hasil aktual | Status |
| --- | --- | --- | --- |
| SRS-PERF-01 — Engine billing 5.000 item SOV | < 50 ms (pure function) | p50 0.392 ms · p95 1.325 ms · mean 0.735 ms · max 10.036 ms (50 run, 5 warmup) | **Lulus** (p95 1.325 ms) |
| SRS-PERF-02 — API baca utama p95 | ≤ 300 ms lokal | 50 koneksi × 60 s, 42.132 request (702,2 req/s), 0 error/timeout/non-2xx; latency avg 70,7 ms · p50 57 ms · p90 144 ms · **p99 187 ms** | **Lulus** — p99 187 ms ≤ 300 ms sehingga p95 juga ≤ 300 ms (autocannon melaporkan p99, bukan p95; p99 adalah batas atas konservatif) |
| SRS-PERF-03 — Aksi tulis/transisi p95 | ≤ 500 ms lokal | Skenario tulis 50 koneksi × 60 s (POST draft addendum): 15.050 request (250,8 req/s), 0 error; avg 198,6 ms · p50 178 ms · p90 284 ms · **p99 450 ms** | **Sebagian** — jalur tulis draft addendum di bawah 500 ms (p99 450 ms); alur transisi approval/certify/payment allocation secara fungsional teruji di integration test, tetapi belum diukur di load test khusus (lihat §4) |
| SRS-PERF-04 — Render PDF 1 dokumen ≤ 500 baris | ≤ 2 detik; ukuran ≤ 2 MB | 500 baris: p50 52,488 ms · p95 69,096 ms · max 69,096 ms (5 run); ukuran **41,6 KB** (42.619 byte) | **Lulus** |
| SRS-PERF-05 — Pagination semua daftar | semua list limit/cursor | `GET /audit-events` (cursor/limit) dan `GET /notifications` (limit) sudah ber-limit; sebagian list per kontrak (pengajuan, sertifikat, pembayaran, addendum, proyek) masih mengembalikan array penuh | **Belum terpenuhi penuh** — dicatat sebagai tindak lanjut §4 |
| SRS-PERF-06 — Load test 50 VU / 60 s baca + satu tulis | tanpa 5xx, p95 sesuai target | Baca: 0 error, 0 non-2xx, p99 187 ms; Tulis: 0 error, 0 non-2xx, p99 450 ms | **Lulus** untuk nol error/5xx & target latency (catatan: skenario tulis = draft addendum, bukan transisi approval) |
| Bundle web | tanpa target SRS eksplisit (diukur) | Shared root JS: 6 chunk, **168,8 KB gzip** (544,7 KB raw); seluruh client JS: 73 chunk, **649,9 KB gzip** (2.050,5 KB raw); chunk terbesar 70,4 KB gzip | Terukur (dicatat, tanpa target) |

## 2. Perintah reproduksi

### Benchmark engine & PDF

```bash
pnpm benchmark
# = pnpm --filter @situpay/api benchmark
# = ts-node --project tsconfig.json scripts/benchmark.ts
```

Output kunci (`api/scripts/benchmark.ts`, 2026-12-28T12:09:14Z):

- Engine 5.000 item: `netPayable = 406312500000` (sanity check), 50 run; p95 **1,325 ms**, max 10,036 ms.
- PDF 500 baris: 5 run; p95 **69,096 ms**, ukuran **42.619 byte** (41,6 KB).

### Load test (autocannon)

Prasyarat: API hidup dengan DB berisi seed deterministik (`PRJ-SWASTA-01`, pemilik akun demo). Jalankan pada DB terpisah karena skenario tulis membuat draft addendum.

```bash
LOAD_BASE_URL=http://localhost:18080 \
LOAD_WEB_ORIGIN=http://localhost:13000 \
LOAD_CONNECTIONS=50 LOAD_DURATION_SECONDS=60 \
pnpm test:load
# = node scripts/load-test.mjs
```

Endpoint skenario baca (round-robin 6 endpoint, cookie per peran): `GET /contracts/{id}/billing-summary`, `GET /contracts/{id}/payment-applications`, `GET /certificates/{id}`, `GET /contracts/{id}/receivables?asOf=2026-12-28`, `GET /portal/activity`, `GET /projects`.

Skenario tulis: `POST /contracts/{id}/change-orders` (draft addendum, role PM) — transaksi nyata (audit + number sequence + baris addendum).

Hasil (2026-12-28T12:12:23Z, 50 koneksi, 60 detik per skenario):

| Skenario | Total request | Req/s avg | Avg | p50 | p90 | p99 | Max | Error / non-2xx / timeout |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| Baca campuran | 42.132 | 702,2 | 70,7 ms | 57 ms | 144 ms | 187 ms | 363 ms | 0 / 0 / 0 |
| Tulis draft addendum | 15.050 | 250,8 | 198,6 ms | 178 ms | 284 ms | 450 ms | 890 ms | 0 / 0 / 0 |

### Bundle web

```bash
pnpm --filter @situpay/web build
pnpm measure:bundle
# = node scripts/measure-bundle.mjs
```

Hasil (2026-12-28T12:13:16Z): root main chunks 6 file 544,7 KB raw / 168,8 KB gzip; seluruh chunk JS client 73 file 2.050,5 KB raw / 649,9 KB gzip; chunk terbesar `static/chunks/1zby-17hmzkt7.js` 224,2 KB raw / 70,4 KB gzip.

## 3. Interpretasi

- Engine billing sangat jauh di bawah target (< 50 ms): 5.000 item dihitung < 2 ms pada p95. Angka ini konsisten dengan desain engine murni tanpa I/O dan BigInt integer.
- Render PDF 500 baris membutuhkan puluhan milidetik (jauh di bawah 2 detik) dengan ukuran file kecil karena font standar Helvetica dan kompresi PDF.
- Read API stabil di bawah target 300 ms pada 50 koneksi lokal; p99 187 ms.
- Write path draft addendum mencapai p99 450 ms pada 50 koneksi (mendekati target 500 ms), dengan throughput ~251 req/s. Beban utama berasal dari transaksi tulis (number sequence, insert addendum + baris + audit) dan lock/sequence pada kontrak yang sama; semua request tetap sukses tanpa 5xx.

## 4. Bottleneck & tindak lanjut

1. **Skenario tulis belum mewakili transisi approval/certify/allocation.** Load test mengukur pembuatan draft addendum (jalur tulis nyata), bukan submit/approve/certify/payment allocation. Tindak lanjut: tambahkan skenario load transisi terkontrol (mis. siklus submit → approve → certify pada kontrak terpisah) atau benchmark service langsung; untuk sementara latency transisi diverifikasi fungsional lewat integration test.
2. **Pagination belum seragam.** `GET /audit-events` dan `GET /notifications` sudah limit/cursor; list per kontrak (pengajuan, sertifikat, pembayaran, addendum, proyek) mengembalikan seluruh baris. Untuk kontrak dengan ribuan dokumen, respons bisa membesar. Tindak lanjut: tambahkan `limit`/`cursor` pada list tersebut dan uji regresi.
3. **Write path mendekati target pada 50 koneksi.** p99 450 ms / max 890 ms. Kandidat optimasi: kurangi round-trip audit/sequence, connection pool Prisma, atau batch insert baris; ukur ulang setelah perubahan. Jangan optimasi prematur sebelum profiling query.
4. **Lingkungan load test lokal (client & server satu mesin).** Tidak merepresentasikan latensi jaringan produksi; ulangi terhadap staging setelah deploy. Autocannon tidak melaporkan p95 sehingga laporan memakai p99 sebagai batas atas konservatif.
5. **Rate limit login 5/menit per email** tidak mempengaruhi skenario steady-state (login hanya saat setup), tetapi perlu diingat saat menjalankan ulang load test dalam menit yang sama (gunakan API baru/restart atau tunggu jendela rate limit).
