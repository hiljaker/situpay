# ADR-0007 — Auth: session cookie, Argon2id, RBAC multi-role, isolasi tenant

- Status: accepted
- Date: 2026-12-28
- Deciders: owner, implementation agent

## Context

- Pengguna: tim kontraktor (beberapa role) dan owner eksternal; banyak organisasi.
- Frontend (Vercel) dan API (Railway) berada di domain berbeda.
- Proyek sebelumnya memakai session cookie opaque + Argon2id; pola ini aman dan sederhana untuk web app monolitik.
- Aksi finansial harus dilindungi dari CSRF, IDOR lintas tenant, brute force, dan session fixation.

## Decision

- **Autentikasi**: email + kata sandi; hash **Argon2id** (parameter minimal OWASP); sesi opaque 256-bit disimpan sebagai hash SHA-256 di DB; cookie `situpay_session` HttpOnly, `SameSite=Lax` lokal / `None` + `Secure` produksi; rotasi token saat login; logout mencabut sesi.
- **Otorisasi**: membership user ↔ organisasi dengan **banyak role** (union); sesi menyimpan `active_org_id`; guard NestJS memeriksa role & keanggotaan pada org aktif; service memfilter resource berdasarkan `contractor_org_id`/`owner_org_id` proyek, dan untuk owner ditambah syarat `project_owner_access(user_id, project_id)` (ADR-0005).
- **Isolasi tenant**: resource tenant lain → **404**; owner hanya melihat artefak terkirim/terbit untuk proyeknya.
- **CSRF/Origin**: allowlist `Origin`/`Referer` + header kustom `X-Requested-With` untuk semua mutasi; cookie SameSite.
- **Rate limit** untuk login/registrasi/undangan/verifikasi; body limit; security headers (helmet).
- Four-eyes untuk approval berurutan; idempotency untuk mutasi kritis.
- Tidak ada login sosial/OAuth di v1.

## Consequences

Positif:

- Tidak ada token di localStorage; XSS tidak bisa mencuri sesi (HttpOnly).
- Pencabutan sesi & perubahan role langsung berlaku di request berikutnya (role dibaca dari DB, bukan salinan sesi).
- Sederhana diimplementasikan & diuji, konsisten dengan proyek sebelumnya.

Negatif / risiko:

- Lintas domain butuh `SameSite=None; Secure` + HTTPS + konfigurasi CORS yang benar (sumber bug login).
- Session store di DB menambah query per request (bisa di-cache singkat bila perlu).
- Multi-role/multi-org menambah kompleksitas guard & UI switch org.
- Tanpa MFA/OAuth; belum siap untuk pelanggan enterprise.

## Alternatif

- **JWT stateless**: tidak perlu store sesi, tetapi pencabutan/rotasi lebih sulit dan token di JS rawan XSS.
- **OAuth (Google/Keycloak)**: mengurangi beban sandi, tetapi menambah dependensi & tidak diperlukan untuk portfolio.

## Referensi

- OWASP ASVS & Logging Cheat Sheet; [SRS §3](../10-srs.md); [Domain 06 §2](../06-domain-approval-dokumen-portal.md).
