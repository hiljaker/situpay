# ADR-0009 — Idempotency, konkurensi, dan tutup periode

- Status: accepted
- Date: 2026-12-28
- Deciders: owner, implementation agent

## Context

Aksi finansial dapat dipicu ulang (retry jaringan/klik ganda) dan dapat terjadi bersamaan:

- dua owner/approver memutuskan pengajuan yang sama;
- dua request certify/payment/close bersamaan;
- revisi pengukuran saat pengajuan draft dibuat;
- job worker ganda memproses dokumen yang sama.

Dampak kesalahan: sertifikat ganda, alokasi melebihi piutang, nomor dokumen ganda, retensi/DP terpotong dua kali.

## Decision

1. **Idempotency-Key** wajib untuk mutasi kritis (daftar di SRS-FN-05). Tabel `idempotency_keys` menyimpan `user_id`, `method`, `path`, `key`, `request_hash`, `status_code`, `response_body`, `expires_at` (24 jam); key sama + payload sama → kembalikan respons tersimpan; payload beda → `409 IDEMPOTENCY_KEY_REUSED`; key sedang diproses → `409 IDEMPOTENCY_IN_PROGRESS`.
2. **Transaksi + row lock + unique constraint**:
   - lock entitas induk (`SELECT … FOR UPDATE`) sebelum validasi state (pengajuan, kontrak, periode, sertifikat, pembayaran);
   - partial unique index untuk aturan "satu aktif" (periode OPEN, pengukuran CONFIRMED, pengajuan aktif, release per milestone);
   - unique index untuk idempotensi alami (`payment_certificates.application_revision_id`, nomor dokumen, approval request per revisi);
   - nomor dokumen via row lock `number_sequences`.
3. **Optimistic guard**: keputusan approval menyertakan `stepNo`; status/steps yang berubah → `409 APPROVAL_STALE` (tidak ada keputusan ganda).
4. **Job claim**: `FOR UPDATE SKIP LOCKED`; job idempotent per `job.id` dan semantik operasi (render dokumen aman diulang).
5. **Tutup periode** dalam transaksi yang mengunci `billing_periods` + `contracts`; memverifikasi tidak ada pengajuan aktif, pengukuran draft, atau job dokumen tertunda untuk periode tersebut. Setelah `CLOSED`, semua mutasi periode ditolak `PERIOD_CLOSED`.
6. **Tanpa reopen** di v1 (keputusan D-17): data terlambat lewat pengukuran kumulatif & adjustment periode berikutnya.

## Consequences

Positif:

- Retry aman; double certificate/allocation/close tertutup di DB + test konkurensi.
- Aturan "satu aktif" tidak bergantung pada kode aplikasi saja.
- Audit & deterministic state transitions.

Negatif / risiko:

- `idempotency_keys` perlu housekeeping (TTL) & penanganan request yang crash di tengah (status in-progress perlu kedaluwarsa).
- Row lock menurunkan throughput pada kontrak yang sama (wajar untuk skala portofolio).
- Tanpa reopen, kesalahan periode tertutup harus dikoreksi ke depan—tim perlu paham alur ini.

## Alternatif

- **Hanya optimistic locking/version**: lebih ringan, tetapi lebih sulit untuk operasi yang melibatkan banyak tabel.
- **Distributed lock (Redis)**: tidak perlu untuk single database; menambah layanan.
- **Reopen period seperti FORSETTI**: lebih fleksibel, tetapi menambah state & risiko audit; ditolak untuk v1.

## Referensi

- [SRS §2](../10-srs.md), [Domain 03 §2](../03-domain-progress-valuasi.md), [Domain 04 §5](../04-domain-billing-sertifikasi.md), [Data model §10](../12-data-model.md).
- PostgreSQL isolation; Stripe/PayPal idempotency; Modern Treasury ledger guarantees.
