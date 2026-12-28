# ADR-0006 — Dokumen: snapshot, PDF async, object storage, verifikasi QR

- Status: accepted
- Date: 2026-12-28
- Deciders: owner, implementation agent

## Context

Dokumen tagihan (pengajuan, sertifikat, invoice, change order) adalah bukti komersial yang dikirim ke owner. Persyaratan:

- isi dokumen harus persis mencerminkan angka & keputusan saat terbit;
- tidak boleh berubah diam-diam setelah terbit;
- bisa diverifikasi keasliannya oleh pihak ketiga (mis. auditor/owner) tanpa akun;
- pembuatan PDF tidak boleh menggagalkan transaksi finansial.

## Decision

1. **Snapshot immutable** per dokumen (`documents.snapshot` JSONB) berisi data tampil, angka, aktor, waktu, versi; `snapshot_sha256` dihitung.
2. **Pembuatan PDF asinkron**: transaksi bisnis membuat baris `documents` (`PENDING`) + `jobs` (`DOCUMENT_RENDER`); worker NestJS merender PDF dari snapshot, mengunggah ke object storage, mengisi `pdf_sha256`, `size_bytes`, `storage_key`, status `READY`; retry dengan backoff, gagal permanen `FAILED` + notifikasi.
3. **Object storage S3-compatible**: Cloudflare R2 di produksi, `adobe/s3mock` lokal (Docker Compose). Bucket privat; akses lewat signed URL ≤ 5 menit atau stream API terotorisasi.
4. **Verifikasi publik**: setiap dokumen terbit memiliki `verification_code` acak ≥ 12 karakter (Crockford base32); QR di PDF menuju `{WEB_URL}/verify/{code}`; endpoint publik mengembalikan metadata (jenis, nomor, revisi, proyek, kontraktor, owner, tanggal terbit, status, `snapshotSha256`, `pdfSha256`) tanpa nominal/item. `snapshotSha256` adalah bukti isi yang otoritatif; `pdfSha256` adalah hash file PDF revisi tersebut.
5. **Dokumen READY tidak dirender ulang dan tidak ditimpa**. Jika dokumen cacat atau template diperbaiki, sistem menerbitkan **revisi dokumen baru** (`revision + 1`, `verification_code` baru, alasan wajib, audit) dengan PDF baru; record revisi lama tetap READY, dapat diunduh, dan dapat diverifikasi dengan kodenya sendiri.
6. Jenis dokumen v1: Payment Application (per revisi yang dikirim), Payment Certificate (progress & retention release), Invoice, Change Order (saat approved).

## Consequences

Positif:

- Sertifikat & angka tersimpan walau render/upload gagal; pengalaman pengguna jujur lewat status dokumen.
- Bukti kuat untuk portfolio: determinisme snapshot, hash, verifikasi publik.
- Transaksi DB tidak menunggu storage eksternal.

Negatif / risiko:

- Ada jendela `PENDING` (dokumen belum bisa diunduh) → UI harus menampilkan status & retry.
- Ketergantungan layanan eksternal (R2) & worker; perlu monitoring job.
- PDF determinisme butuh kontrol metadata tanggal/font; flaky hash test harus diisolasi ke hash snapshot (bukan hash PDF) atau mengatur tanggal metadata.
- Biaya & konfigurasi tambahan (R2) di luar Vercel/Railway/Neon.

## Alternatif

- **Render PDF sinkron dalam request**: sederhana, tetapi memperlambat & bisa gagal setelah commit.
- **Simpan PDF di PostgreSQL (bytea)**: tanpa layanan tambahan, tetapi tidak realistis untuk volume & tidak menunjukkan kemampuan storage.
- **Hanya HTML/tautan live**: rapuh (angka bisa berubah) dan tidak memenuhi prinsip immutable.
- **E-signature pihak ketiga**: di luar scope v1; approval in-app + hash + QR sudah memberi jejak.

## Referensi

- [Domain 06 §5](../06-domain-approval-dokumen-portal.md)
- [Architecture §6–7](../11-architecture.md)
- PDF Association (digital signatures); AWS CloudTrail integrity; S3/R2 docs.
