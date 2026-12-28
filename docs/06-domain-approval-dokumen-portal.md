# Domain 06 — Akses, Approval, Dokumen, dan Portal Owner

> Status: draft (v0.1, 2026-12-28)
> Depends on: 01-glossary, 02-domain-kontrak-sov, 04-domain-billing-sertifikasi, 05-domain-dp-retensi-pembayaran
> Feeds: 09-prd, 10-srs, 11-architecture, 12-data-model, 13-api

## 1. Tujuan

Dokumen ini mendefinisikan:

- tenancy, keanggotaan, role, dan undangan lintas organisasi;
- approval engine reusable (internal & owner);
- dokumen berversi: snapshot, PDF, hash, verifikasi QR, dan aturan immutable;
- portal owner: apa yang terlihat, aksi apa yang bisa dilakukan;
- notifikasi dan audit trail.

## 2. Organisasi, keanggotaan, dan undangan

### 2.1 Model akses

- **User** adalah identitas global (email unik, kata sandi Argon2id).
- **Organization** bertipe `CONTRACTOR` atau `OWNER`.
- **Membership** menghubungkan user ↔ organisasi dengan satu atau lebih role (many-to-many role).
- **Project** dimiliki `contractor_org_id` dan terhubung ke satu `owner_org_id`.

Aturan akses (AC-01..AC-05):

- **AC-01** — Anggota organisasi kontraktor hanya dapat mengakses proyek milik organisasinya.
- **AC-02** — Anggota organisasi owner hanya dapat mengakses proyek yang `owner_org_id`-nya sama dengan organisasinya **dan** memiliki record `project_owner_access` untuk proyek tersebut; tidak pernah melihat draft internal, negosiasi internal, atau proyek organisasi owner lain.
- **AC-03** — Setiap query data ter-scope wajib memfilter `organization_id`/kepemilikan proyek. Resource milik tenant lain mengembalikan **404**, bukan 403 (tidak membocorkan keberadaan).
- **AC-04** — User dapat menjadi anggota beberapa organisasi (mis. konsultan untuk dua owner). Role dan akses dihitung per organisasi aktif; sesi menyimpan `active_org_id`.
- **AC-05** — Satu organisasi owner dapat terhubung ke banyak proyek kontraktor. Akses anggota owner diberikan **per proyek** lewat `project_owner_access` (dibuat saat undangan diterima); keanggotaan organisasi owner saja tidak cukup untuk melihat proyek.
- **AC-10** — Owner melihat angka earned melalui detail pengajuan yang sudah disubmit dan ringkasan proyek; record pengukuran (opname) mentah dan revisinya tidak diekspos ke owner.

### 2.2 Permission matrix (v1)

Baris = aksi; sel = role yang diizinkan. `CA` Contractor Admin, `QS` Quantity Surveyor, `PM` Project Manager, `FIN` Finance AR, `OR` Owner Reviewer, `OV` Owner Viewer.

| Aksi | CA | QS | PM | FIN | OR | OV |
| --- | :-: | :-: | :-: | :-: | :-: | :-: |
| Kelola organisasi & pengguna | ✓ | | | | | |
| Kelola undangan owner | ✓ | | ✓ | | | |
| Kelola tax rule set & preset kebijakan | ✓ | | | | | |
| Buat/ubah proyek & data owner org | ✓ | | | | | |
| Buat/ubah kontrak draft, SOV, policy | ✓ | ✓ | | | | |
| Aktivasi & tutup kontrak | ✓ | | | | | |
| Mulai/tutup periode | ✓ | | | ✓ | | |
| Isi draft pengukuran progres | | ✓ | ✓ | | | |
| Konfirmasi pengukuran | | | ✓ | | | |
| Buat/ubah draft pengajuan & adjustment | | ✓ | ✓ | | | |
| Submit pengajuan ke approval internal | | ✓ | ✓ | | | |
| Approval internal PM / Finance | | | ✓ | ✓ | | |
| Review & sertifikasi pengajuan | | | | | ✓ | |
| Buat/ubah draft addendum | | ✓ | ✓ | | | |
| Approval internal addendum (PM → Finance) | | | ✓ | ✓ | | |
| Setujui / minta perubahan / tolak addendum | | | | | ✓ | |
| Catat event PHO/FHO | | | ✓ | ✓ | | |
| Konfirmasi event PHO/FHO | | | | | ✓ | |
| Terbitkan sertifikat pelepasan retensi | | | | ✓ | | |
| Catat pembayaran, alokasi, reversal | | | | ✓ | | |
| Lihat pengukuran (opname) internal | ✓ | ✓ | ✓ | ✓ | | |
| Lihat proyek, kontrak, pengajuan terkirim, sertifikat, dokumen | ✓ | ✓ | ✓ | ✓ | ✓* | ✓* |
| Lihat laporan & aging | ✓ | ✓ | ✓ | ✓ | ✓* | ✓* |
| Lihat audit trail | ✓ | | | ✓ | | |
| Ekspor CSV ringkasan & underbilling | ✓ | ✓ | ✓ | ✓ | | |
| Ekspor CSV register piutang & aging | ✓ | | | ✓ | | |

`*` owner hanya untuk proyek yang ia punya `project_owner_access` dan hanya data yang sudah disubmit/terbit (bukan draft internal, bukan record pengukuran mentah).

Aturan tambahan:

- **AC-06** — Aksi tulis tetap ditegakkan API; UI hanya menyembunyikan tombol.
- **AC-07** — Four-eyes pada approval berurutan: aktor yang menyelesaikan langkah ke-n tidak boleh menyelesaikan langkah ke-n+1 pada approval request yang sama.
- **AC-08** — Owner Reviewer tidak dapat melakukan aksi internal kontraktor dan sebaliknya.

### 2.3 Undangan owner

- Contractor Admin atau PM membuat undangan: `email`, `owner_org_id` (atau nama organisasi owner baru), `role` (`OWNER_REVIEWER` / `OWNER_VIEWER`), `project_id`.
- Token acak 32 byte; hanya **hash** token disimpan di DB; masa berlaku 7 hari; sekali pakai.
- Email berisi tautan `/invite/{token}`; pengiriman lewat adapter email (Resend) jika dikonfigurasi; di lingkungan dev tautan dicatat ke log/return untuk testing.
- Jika email belum terdaftar: user membuat kata sandi saat menerima undangan. Jika sudah: login lalu menerima undangan.
- Penerimaan membuat/menambah membership pada organisasi owner dengan role tsb **dan** record `project_owner_access(project_id, user_id)` untuk proyek yang diundang. Akses ke proyek lain milik org owner tersebut tidak otomatis diberikan.
- Undangan dapat dicabut sebelum diterima (`REVOKED`); kedaluwarsa → `EXPIRED`.
- **AC-09** — Undangan untuk proyek yang belum memiliki `owner_org_id` ditolak; set `owner_org_id` di proyek sebelum mengundang.

## 3. Approval engine

### 3.1 Struktur

| Entitas | Isi |
| --- | --- |
| `approval_requests` | `id`, `organization_id` (org kontraktor), `entity_type` (`PAYMENT_APPLICATION` \| `CHANGE_ORDER`), `entity_id`, `status` (`IN_PROGRESS` \| `APPROVED` \| `CHANGES_REQUESTED` \| `REJECTED` \| `CANCELLED`), `current_step_no`, `revision_no`, `created_at`, `closed_at` |
| `approval_steps` | `id`, `request_id`, `step_no`, `required_role` (`PROJECT_MANAGER` \| `FINANCE_AR`), `status` (`PENDING` \| `APPROVED` \| `CHANGES_REQUESTED` \| `REJECTED` \| `SKIPPED`), `decided_by_user_id`, `decided_at`, `comment` |

### 3.2 Aturan

- **AP-01** — Langkah internal v1: `1: PROJECT_MANAGER`, `2: FINANCE_AR` untuk `PAYMENT_APPLICATION` dan `CHANGE_ORDER`. Urutan tetap, tidak dapat dikonfigurasi di v1.
- **AP-02** — Aktor langkah harus anggota organisasi kontraktor pemilik entitas dan memiliki role yang diminta (membership role union).
- **AP-03** — Keputusan: `APPROVE`, `REQUEST_CHANGES` (wajib komentar), `REJECT` (wajib komentar).
  - `APPROVE` pada langkah terakhir → request `APPROVED`; domain action terkait dijalankan (mis. status pengajuan menjadi `OWNER_REVIEW`, addendum menjadi `OWNER_REVIEW`).
  - `REQUEST_CHANGES`/`REJECT` → request selesai dengan status tsb; entitas kembali ke `CHANGES_REQUESTED`/`REJECTED`.
- **AP-04** — Four-eyes: `decided_by_user_id` langkah n ≠ `decided_by_user_id` langkah n−1. Jika melanggar → `FOUR_EYES_VIOLATION`.
- **AP-05** — Keputusan owner (`CERTIFY`/`REQUEST_CHANGES`/`REJECT` untuk pengajuan; `APPROVE`/`REQUEST_CHANGES`/`REJECT` untuk addendum) **bukan** bagian approval internal; dilakukan Owner Reviewer lewat endpoint domain masing-masing. Owner decision menutup siklus: `CERTIFIED`/`REJECTED` untuk pengajuan; `APPROVED`/`CHANGES_REQUESTED`/`REJECTED` untuk addendum.
- **AP-06** — Revisi entitas setelah `CHANGES_REQUESTED` membuat `approval_request` baru (revision_no + 1) mulai dari langkah 1.
- **AP-07** — Konkurensi: keputusan memakai row lock pada `approval_requests`; request dengan versi/status lama → `APPROVAL_STALE` (409). Satu request hanya bisa diputuskan sekali per langkah.
- **AP-08** — Semua keputusan tercatat di `audit_events` (aktor, peran, keputusan, komentar, waktu, request id).
- **AP-09** — `Idempotency-Key` wajib untuk submit & keputusan approval; retry dengan key sama mengembalikan respons yang sama.

## 4. Portal owner

### 4.1 Halaman owner

- **Ringkasan proyek**: nilai kontrak aktif, earned vs certified vs paid, underbilling, retensi ditahan, DP tersisa, piutang & aging ringkas.
- **Antrean persetujuan**: pengajuan `OWNER_REVIEW`, addendum `OWNER_REVIEW`, event PHO/FHO `PENDING_OWNER`.
- **Detail pengajuan**: baris SOV kumulatif (sebelumnya, klaim periode ini, klaim kumulatif, earned), input angka tersertifikasi per baris, alasan bila menurunkan, adjustment, ringkasan perhitungan (DP, retensi, PPN, PPh, net payable), riwayat revisi & komentar, dokumen pengajuan.
- **Sertifikat & invoice**: daftar dan unduh dokumen; status pembayaran.
- **Kontrak & SOV**: kontrak aktif, versi, addendum.
- **Riwayat aktivitas**: audit yang relevan untuk owner (submit, keputusan, sertifikat, pembayaran).

### 4.2 Visibilitas

| Data | Owner lihat? |
| --- | --- |
| Draft pengajuan/addendum/pengukuran | Tidak |
| Record pengukuran progres (opname) & revisi internal | Tidak (owner hanya melihat earned di detail pengajuan terkirim & ringkasan proyek) |
| Pengajuan `OWNER_REVIEW` ke atas (semua revisi yang pernah dikirim) | Ya |
| Adjustment & catatan yang dikirim ke owner | Ya |
| Sertifikat, invoice, dokumen terbit | Ya |
| Ledger DP/retensi & pembayaran (ringkasan) | Ya |
| Pengguna internal, pengaturan pajak, audit internal | Tidak |
| Proyek milik owner org lain / kontraktor lain / proyek tanpa `project_owner_access` milik user | Tidak |

### 4.3 Notifikasi

- Tabel `notifications` in-app untuk event: pengajuan disubmit, perubahan diminta, sertifikat terbit, addendum disubmit/disetujui, PHO/FHO menunggu konfirmasi, pembayaran dicatat.
- Email notifikasi bersifat opsional (adapter Resend); undangan selalu diusahakan terkirim lewat email bila adapter aktif.
- Notifikasi tidak memuat angka sensitif di subject/body email selain nomor dokumen dan proyek.

## 5. Dokumen

### 5.1 Jenis dan saat pembuatan

| Jenis (`document_type`) | Dibuat saat | Nomor | Revisi |
| --- | --- | --- | --- |
| `PAYMENT_APPLICATION` | Pengajuan berpindah ke `OWNER_REVIEW` (submit final) | `PA-{contract.number}-{seq}` | `revision_no` pengajuan |
| `PAYMENT_CERTIFICATE` | Sertifikat `PROGRESS` terbit | `PC-{contract.number}-{seq}` | 1 |
| `INVOICE` | Bersamaan dengan `PAYMENT_CERTIFICATE` | `INV-{contract.number}-{seq}` | 1 |
| `RETENTION_RELEASE_CERTIFICATE` | Sertifikat `RETENTION_RELEASE` terbit | `PC-{contract.number}-{seq}` (urutan sama) | 1 |
| `RETENTION_RELEASE_INVOICE` | Bersamaan dengan release certificate | `INV-{contract.number}-{seq}` | 1 |
| `CHANGE_ORDER` | Addendum `APPROVED` | `CO-{contract.number}-{seq}` | 1 |

- **DOC-01** — Nomor dokumen unik per kontrak dan tidak pernah dipakai ulang; urutan diambil dari `number_sequences` dengan row lock.
- **DOC-02** — Dokumen pengajuan per revisi yang dikirim; revisi lama tetap dapat diunduh.

### 5.2 Snapshot, PDF, dan penyimpanan

- **DOC-03** — Setiap dokumen menyimpan `snapshot` JSON immutable (data tampil + angka + aktor + waktu + versi), `snapshot_sha256`, dan setelah dirender `pdf_sha256`.
- **DOC-04** — PDF dibuat dari snapshot, bukan query live. Render harus deterministik untuk snapshot yang sama.
- **DOC-05** — File PDF disimpan di object storage S3-compatible (Cloudflare R2 produksi; S3Mock lokal) dengan key `{org_id}/{contract_id}/{document_type}/{document_number}-r{revision}.pdf`; DB menyimpan metadata (`storage_key`, `size_bytes`, `pdf_sha256`, status).
- **DOC-06** — Siklus dokumen: `PENDING` → `READY` atau `FAILED`. Pembuatan PDF & upload dijalankan worker dari tabel `jobs` (idempotent per `document_id`; retry dengan backoff; maksimum percobaan sebelum `FAILED` + notifikasi admin).
- **DOC-07** — Download melalui signed URL berumur pendek (≤ 5 menit) atau stream via API setelah otorisasi; tidak ada URL publik permanen ke file.
- **DOC-08** — Dokumen `READY` tidak dirender ulang dan tidak ditimpa. `snapshot_sha256` adalah bukti utama isi dokumen; `pdf_sha256` adalah hash file PDF revisi tersebut. Jika dokumen cacat atau template diperbaiki, sistem menerbitkan **revisi dokumen baru** (`revision + 1`, `verification_code` baru, alasan wajib, audit) dengan PDF baru; record revisi lama tetap `READY`, dapat diunduh, dan dapat diverifikasi dengan kodenya sendiri. Verifikasi publik menampilkan revisi yang dirujuk kode.

### 5.3 Isi minimum dokumen

- **Payment Application**: nomor, revisi, kontrak, proyek, kontraktor, owner, periode & cutoff, versi SOV, tabel baris (kode, uraian, satuan, qty/bobot kumulatif sebelumnya, klaim periode, klaim kumulatif, nilai), adjustment, ringkasan klaim, status, aktor yang submit & waktu, catatan revisi.
- **Payment Certificate / Invoice**: nomor sertifikat & invoice, tanggal terbit, jatuh tempo, referensi pengajuan & revisi, baris tersertifikasi (kumulatif sebelumnya, kumulatif sekarang, nilai periode), `current_work_value`, amortisasi DP, retensi, adjustment, `invoice_dpp`, PPN (rate, DPP factor, basis), PPh (kategori, rate), `net_payable`, ringkasan kumulatif (earned/certified), blok tanda tangan (nama & peran aktor approval; bukan tanda tangan basah), catatan "dokumen dibuat digital — verifikasi di URL".
- **Change Order**: nomor, tanggal, alasan, daftar baris (kode, uraian, mode, qty/rate/amount), nilai kontrak sebelum & sesudah, aktor approval.
- **Retention Release**: nomor, milestone (PHO/FHO), tanggal event, saldo retensi sebelum/sesudah, jumlah dilepas, PPN/PPh (jika ada), net payable.

### 5.4 Verifikasi publik

- **DOC-09** — Setiap dokumen terbit memiliki `verification_code` acak ≥ 12 karakter (Crockford base32) unik; QR mengarah ke `{WEB_URL}/verify/{code}`.
- **DOC-10** — Endpoint publik `GET /api/v1/verify/{code}` (rate-limited, tanpa auth) mengembalikan: jenis dokumen, nomor, revisi, nama proyek, nama organisasi kontraktor, nama owner, tanggal terbit, status (`VALID` bila dokumen `READY`), `snapshotSha256`, dan `pdfSha256` (hex). `snapshotSha256` adalah bukti isi yang otoritatif; `pdfSha256` adalah hash file PDF yang dapat dicocokkan pengguna. Tidak ada nominal, rincian item, atau data pribadi.
- Halaman publik `/verify/{code}` menampilkan metadata tersebut dan instruksi bahwa keaslian diverifikasi dengan mencocokkan hash file.

## 6. Audit trail

| Field `audit_events` | Keterangan |
| --- | --- |
| `id` (bigserial), `occurred_at` | Urutan append-only |
| `organization_id`, `actor_user_id`, `actor_org_id`, `actor_roles[]` | Pelaku & konteks |
| `entity_type`, `entity_id`, `action` | Mis. `payment_application.submitted`, `payment_certificate.issued`, `payment.allocated`, `policy.preset_updated` |
| `request_id`, `ip`, `user_agent` | Metadata request |
| `summary`, `metadata` | JSONB tanpa PII/secret; nomor & nominal boleh |

Aturan:

- **AU-01** — Audit event tidak dapat diubah atau dihapus (tidak ada API update/delete; trigger DB menolak UPDATE/DELETE).
- **AU-02** — Aksi yang wajib diaudit: login/gagal login (tanpa password), undangan, perubahan role, perubahan konfigurasi (tax rule set, preset), pembuatan/aktivasi kontrak, addendum, konfirmasi pengukuran, submit/revisi/approval/pengajuan, sertifikasi, penerbitan sertifikat, ledger postings, pembayaran/alokasi/reversal, event PHO/FHO, tutup periode, penolakan akses lintas tenant.
- **AU-03** — Audit disimpan di tabel terpisah dari log aplikasi; log aplikasi tidak memuat payload finansial lengkap/PII.
- **AU-04** — Audit dapat difilter per entitas, aktor, aksi, tanggal; hanya Admin & Finance AR kontraktor (owner tidak melihat audit internal).

## 7. Edge cases

- **User di dua organisasi**: sesi aktif menentukan `active_org_id`; endpoint mewajibkan organisasi aktif cocok dengan resource; pergantian organisasi tercatat di audit.
- **Undangan untuk email yang sudah menjadi anggota org yang sama**: ditolak `ALREADY_MEMBER`; jika sudah anggota org lain, boleh.
- **Owner Reviewer mengundang?** Tidak; undangan dibuat kontraktor (Admin/PM).
- **Dokumen gagal dirender**: status `FAILED`, sertifikat tetap sah (angka & snapshot sudah tersimpan); worker retry; admin bisa memicu retry manual dengan idempotency.
- **Approval paralel**: dua approver klik bersamaan → satu menang, yang lain `APPROVAL_STALE`.
- **Owner minta perubahan setelah melihat angka**: revisi baru, approval internal diulang, dokumen pengajuan revisi baru; revisi lama tetap.
- **Pencabutan undangan setelah diterima**: bukan revoke undangan. Melepas akses proyek = menghapus baris `project_owner_access` (tercatat audit); melepas keanggotaan org owner dilakukan Admin. Belum ada UI khusus di v1 — sebut sebagai batasan.
- **Verification code ditebak**: ruang kode ≥ 60 bit, rate limit, tidak membocorkan nominal.
- **Perubahan nama organisasi setelah dokumen terbit**: dokumen lama tetap memakai nama snapshot.

## 8. Requirement turunan (untuk PRD)

- `PRD-IDN-01..06` — auth, sesi, organisasi, membership, undangan owner, switch org.
- `PRD-APR-01..05` — approval internal, four-eyes, antrean approval.
- `PRD-POR-01..06` — portal owner: ringkasan, antrean, review/sertifikasi, dokumen, PHO/FHO, riwayat.
- `PRD-DOC-01..07` — dokumen berversi, PDF, verifikasi QR, download aman.
- `PRD-NOT-01..03` — notifikasi in-app & email opsional.
- `PRD-AUD-01..03` — audit trail & filter.

## 9. Referensi

- OWASP Logging Cheat Sheet; OWASP ASVS (access control, session).
- AWS CloudTrail log integrity (konsep tamper-evidence).
- Procore invoice workflow; GCPay multi-reviewer.
- Autodesk Build payment application stages; AIA G702/G703.
- Daftar lengkap: `99-references.md`.
