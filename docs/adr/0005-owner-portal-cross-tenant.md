# ADR-0005 — Portal owner lintas tenant dan keanggotaan project-scoped

- Status: accepted
- Date: 2026-12-28
- Deciders: owner, implementation agent

## Context

Sertifikasi owner adalah bagian inti alur (bukan fitur tambahan). Owner adalah pihak hukum yang berbeda dari kontraktor, sering memiliki beberapa proyek dan beberapa kontraktor. Mereka butuh akses resmi untuk:

- mereview pengajuan pembayaran & addendum;
- menetapkan angka tersertifikasi per item;
- mengonfirmasi PHO/FHO;
- melihat sertifikat, invoice, dan status pembayaran.

Sekaligus, kontraktor tidak boleh membocorkan draft internal, data proyek lain, atau membiarkan owner mengakses proyek organisasi owner lain.

## Decision

- **Dua tipe organisasi**: `CONTRACTOR` (tenant berbayar/pengguna utama) dan `OWNER` (klien).
- `projects.owner_org_id` menghubungkan proyek ke organisasi owner. Akses owner ke proyek = user adalah anggota org owner pemilik proyek **dan** memiliki baris `project_owner_access(project_id, user_id)`.
- User dapat menjadi anggota beberapa organisasi dengan role masing-masing (membership + membership_roles). Sesi menyimpan `active_org_id`.
- Undangan dari kontraktor (Admin/PM) via email + token acak 32 byte (hanya hash disimpan, berlaku 7 hari, sekali pakai); penerimaan membuat/menambah membership di org owner dengan role `OWNER_REVIEWER` atau `OWNER_VIEWER` **dan** membuat `project_owner_access` untuk proyek yang diundang. Akses ke proyek lain milik org owner yang sama tidak otomatis diberikan.
- **Owner hanya melihat artefak yang sudah disubmit/terbit** untuk proyeknya: pengajuan `OWNER_REVIEW` ke atas, semua revisi yang pernah dikirim, addendum yang disubmit, sertifikat, invoice, dokumen, event PHO/FHO, ringkasan proyek, riwayat aktivitas owner. Record pengukuran (opname) mentah tidak diekspos; angka earned terlihat di detail pengajuan terkirim & ringkasan proyek.
- Resource tenant lain → **404**; tidak ada endpoint owner yang membuka draft internal/audit internal/pengaturan pajak.
- Matriks role & action ada di domain 06 §2.2; keputusan owner adalah endpoint domain (bukan bagian approval engine internal).

## Consequences

Positif:

- Pemisahan tenant tegas dan mudah diuji (setiap endpoint punya test IDOR + test `project_owner_access`).
- Undangan ke satu proyek tidak membuka proyek lain milik org owner yang sama.
- Owner dengan beberapa proyek/kontraktor memakai satu akun & switch org.
- Undangan tidak memerlukan alur "buat akun owner" manual oleh kontraktor.

Negatif / risiko:

- User multi-org menambah kompleksitas sesi/otorisasi (active org).
- Owner tidak bisa mengundang rekan owner lain di v1 (hanya kontraktor yang mengundang).
- Manajemen membership owner (melepas akses) belum punya UI khusus di v1.

## Alternatif

- **Magic link per dokumen**: ringan, tetapi tidak memberi antrean review & keputusan per item yang tercatat.
- **Guest account per proyek**: menduplikasi identitas & tidak mendukung banyak proyek.
- **Satu organisasi untuk kontraktor & owner**: melanggar batas tenant dan menyulitkan audit.

## Referensi

- [Domain 06](../06-domain-approval-dokumen-portal.md) §2, §4
- [PRD](../09-prd.md) PRD-IDN-04, PRD-POR-01..06; [SRS](../10-srs.md) SRS-SEC-07.
