# Security Report — Situpay v1

> Tanggal verifikasi: 2026-12-28
> Environment: lokal macOS + PostgreSQL 16 (Docker, port 54320) + Node.js 24 + pnpm 10; CI GitHub Actions (`quality`, `integration`, `security`).
> Status: bukti di bawah diambil dari eksekusi nyata commit Sprint 11; bukan klaim tanpa test.

## 1. Ringkasan hasil

| Area | Bukti | Hasil |
| --- | --- | --- |
| IDOR / tenant isolation | `api/test/integration/security.e2e-spec.ts` (matriks endpoint kontraktor & owner) + suite per modul | Lulus — resource tenant lain `404 NOT_FOUND`, role salah `403 FORBIDDEN_ROLE`, list ter-scope tidak membocorkan data |
| CSRF/Origin | `security.e2e-spec.ts` (tanpa header, tanpa `X-Requested-With`, origin asing, referer valid) + `auth.e2e-spec.ts` | Lulus — `403 CSRF_FAILED`; state tidak berubah saat ditolak |
| Rate limit | `security.e2e-spec.ts` (login, registrasi, undangan preview/accept/create, verifikasi publik) + `verify.e2e-spec.ts` | Lulus — `429 RATE_LIMITED` + header `Retry-After` |
| Sesi & cookie | `security.e2e-spec.ts`, `auth.e2e-spec.ts`, unit `session-cookie.spec.ts` | Lulus — token opaque dirotasi, disimpan sebagai SHA-256, HttpOnly/SameSite/Path/Max-Age, `Secure` + `SameSite=None` untuk produksi, logout/expiry/revoke → `401 UNAUTHENTICATED` |
| Verifikasi publik | `security.e2e-spec.ts`, `verify.e2e-spec.ts` | Lulus — hanya metadata & hash; tidak ada nominal/item/pengguna internal; kode acak `404 NOT_FOUND` |
| Secret scanning (CI) | GitHub Actions job `Security (gitleaks, dependency audit)` pada PR #10/#11 | Lulus — 0 secret terdeteksi |
| Dependency audit | `pnpm audit --audit-level high` lokal & CI | Lulus gate high/critical — 0 high/critical; 7 temuan moderate (tidak memblokir gate `--audit-level high`) |

## 2. Perintah

```bash
pnpm test:security          # butuh PostgreSQL test termigrasi (DATABASE_URL test)
pnpm test:integration       # seluruh suite integrasi termasuk security
pnpm audit --audit-level high
# CI: gitleaks/gitleaks-action + pnpm audit --audit-level high
```

Hasil terakhir:

- `pnpm test:security`: 1 suite, 4 test lulus (4.3 s).
- `pnpm test:integration`: seluruh suite lulus (lihat laporan PR Sprint 11).
- `pnpm audit --audit-level high`: 7 moderate, 0 high/critical (exit 0).
- CI job security: pass.

## 3. Cakupan matriks IDOR

Diuji dengan sesi nyata (cookie) milik:

- kontraktor penyerang (Admin, QS, PM, Finance), organisasi berbeda;
- owner organisasi lain yang punya proyek sendiri;
- owner dari organisasi yang sama tetapi tanpa `project_owner_access`.

Endpoint yang diverifikasi mengembalikan `404 NOT_FOUND` untuk resource tenant lain:

- Proyek & kontrak: detail/ubah proyek, kontrak, versi kontrak, SOV versi, draft SOV, aktivasi, penutupan.
- Periode & pengukuran: daftar/detail/ubah/tutup periode, daftar/buat pengukuran, detail/ubah baris/konfirmasi pengukuran.
- Pengajuan & approval: daftar/buat/detail/revisi/preview/draft/submit/revisi/batal pengajuan; detail & keputusan approval.
- Sertifikat, posisi, laporan & ledger: sertifikat, posisi kontrak, billing summary, underbilling, laporan ringkasan, ledger DP, ledger retensi, release retensi.
- Pembayaran: daftar/detail/catat/alokasi/void/reverse alokasi.
- Addendum & serah terima: daftar/detail/preview/ubah/submit/batal addendum; daftar/buat event PHO/FHO.
- Dokumen: detail, unduh (signed URL), revisi dokumen.
- Notifikasi: tandai dibaca notifikasi pengguna/organisasi lain.
- Organisasi & undangan: ubah role/lepas anggota organisasi lain, cabut undangan organisasi lain.
- Aksi owner lintas proyek: owner lain memutuskan pengajuan/addendum/PHO milik proyek yang bukan haknya.

List endpoint (`/projects`, `/audit-events`, `/notifications`, `/invitations`, `/portal/activity`, `/organizations/current`) diverifikasi hanya mengembalikan data milik sesi aktif.

Pemisahan role diverifikasi (`403 FORBIDDEN_ROLE`): owner tidak dapat membuat proyek/periode/pembayaran/revisi dokumen; owner viewer tidak dapat memutuskan; kontraktor tidak dapat memutuskan keputusan owner atau membuka `/portal/activity`; owner tidak dapat membuka dashboard/audit internal.

## 4. Perubahan keamanan pada Sprint 11

- `RateLimitGuard` kini mengirim header `Retry-After` pada respons `429`.
- Rate limit ditambahkan untuk endpoint undangan: `POST /invitations` (20/menit per IP+email), `GET /invitations/{token}/preview` (30/menit per IP), `POST /invitations/accept` (10/menit per IP).

## 5. Keterbatasan yang diketahui

- Rate limiter in-memory per instance API; deployment multi-replika membutuhkan store bersama (mis. Redis) atau sticky/single instance.
- Enforced tenant scope ada di aplikasi (service + test), belum memakai PostgreSQL Row-Level Security.
- Belum ada uji penetrasi eksternal atau review kriptografi independen.
- Audit dependensi hanya memblokir high/critical; 7 advisory moderate tetap dipantau.
