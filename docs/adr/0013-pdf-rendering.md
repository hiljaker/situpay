# ADR-0013 — PDF rendering: pdfkit + helper tabel + QR, dirender worker dari snapshot

- Status: accepted
- Date: 2026-12-28
- Deciders: owner, implementation agent

## Context

Dokumen Situpay (Payment Application, Payment Certificate, Invoice, Retention Release, Change Order) harus:

- dirender dari **snapshot JSON** yang immutable, bukan query live;
- memuat tabel kumulatif banyak baris, ringkasan angka, blok tanda tangan, hash, dan QR;
- berjalan di worker Node.js tanpa browser headless (hemat memori, mudah di-deploy di Railway);
- deterministik sebisa mungkin (metadata tanggal berasal dari snapshot, bukan jam render) dan mudah diuji.

## Decision

- Library PDF: **`pdfkit`** (Node.js murni, mature) dengan helper tabel internal di module `documents` (layout kolom, lebar, page break, header/footer berulang).
- Font di-embed dari file di repo (tidak bergantung font sistem) agar output konsisten.
- QR dibuat dengan **`qrcode`** (SVG/PNG buffer) berisi `{WEB_URL}/verify/{code}`.
- Hash memakai **`node:crypto`** (SHA-256): `snapshot_sha256` dihitung dari serialisasi JSON kanonik snapshot; `pdf_sha256` dari byte PDF hasil render.
- Semua input tanggal di dokumen diambil dari snapshot (issue date, due date, cutoff, approved_at), tidak memanggil `new Date()` saat render.
- Render dijalankan di worker (`DOCUMENT_RENDER` job) dari snapshot; hasil diunggah ke object storage; `pdf_sha256` disimpan. Perbaikan template tidak menimpa dokumen READY — menerbitkan revisi dokumen baru (ADR-0006, DOC-08).
- Test: render fixture snapshot yang sama berulang → konten/hash konsisten; dokumen 100 baris ter-render; QR & hash sesuai metadata.

## Consequences

Positif:

- Ringan & cepat; tidak butuh Chromium/Playwright di produksi.
- Kontrol penuh atas tata letak, nomor halaman, dan pengulangan header tabel.
- Determinisme mudah dijaga karena font & tanggal terkontrol.

Negatif / risiko:

- `pdfkit` low-level: butuh helper tabel & layout sendiri (biaya implementasi awal).
- Perubahan template mengubah `pdf_sha256`; diselesaikan lewat revisi dokumen baru (bukan render ulang di tempat).
- Perlu disiplin font embedding & metadata agar hash stabil antar environment.

## Alternatif

- **`@react-pdf/renderer`**: template JSX nyaman, tetapi menambah runtime React di worker dan kadang terikat versi React/Node.
- **HTML + Playwright/Puppeteer print-to-PDF**: layout CSS mudah, tetapi butuh Chromium (~300 MB), lebih lambat, dan lebih rapuh di container.
- **`pdf-lib`**: bagus untuk memodifikasi PDF, kurang nyaman untuk membuat dokumen bertabel dari nol.

## Referensi

- [pdfkit](https://pdfkit.org/) · [qrcode](https://github.com/soldair/node-qrcode) · [Node.js crypto](https://nodejs.org/api/crypto.html)
- [Architecture §6–7](../11-architecture.md), [Domain 06 §5](../06-domain-approval-dokumen-portal.md), ADR-0006.
