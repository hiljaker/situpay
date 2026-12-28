# API — Situpay v1

> Status: draft (v0.1, 2026-12-28)
> Depends on: 09-prd, 10-srs, 11-architecture, 12-data-model
> Feeds: `api/openapi.yaml` (kontrak sebenarnya), generated TypeScript types, test

## 1. Konvensi umum

- Base path `/api/v1`; JSON UTF-8.
- Kontrak formal ada di `api/openapi.yaml` (OpenAPI 3.1). Dokumen ini ringkasan; jika berbeda, OpenAPI yang benar dan wajib di-review.
- Format field:
  - uang: integer rupiah (JSON number, safe integer); nama field berakhiran `Amount`, `Value`, `Dpp`, `Ppn`, `Pph`, `Payable`;
  - persentase: integer basis poin (mis. `claimedCumBp`);
  - `quantity`/`unitRate`: string desimal (mis. `"1250.5000"`, `"87500.00"`);
  - tanggal bisnis: `"YYYY-MM-DD"`; timestamp: ISO-8601 UTC;
  - boolean: `true`/`false`.
- Auth: cookie sesi `situpay_session` (HttpOnly). Semua endpoint kecuali yang ditandai `Public` butuh sesi. Header `X-Requested-With: situpay-web` wajib untuk request mutasi.
- Organisasi aktif: tersimpan di sesi; `POST /auth/switch-org` mengganti. Endpoint organisasi kontraktor memakai konteks org aktif; endpoint owner memakai `owner_org_id` proyek.
- Idempotency: header `Idempotency-Key` (UUID/string 16–128 char) wajib untuk endpoint bertanda `[Idempotent]`. Payload berbeda dengan key sama → `409 IDEMPOTENCY_KEY_REUSED`. Request paralel dengan key sama → satu diproses, lainnya `409 IDEMPOTENCY_IN_PROGRESS` atau mengembalikan hasil sama.
- Konkurensi: aksi keputusan menyertakan nomor langkah/versi yang diharapkan; state yang berubah → `409` dengan kode spesifik (`APPROVAL_STALE`, `APPLICATION_STATE_CONFLICT`, `PERIOD_CLOSED`, dll.).
- Pagination: `?limit=50&cursor=...`; respons `{ "items": [...], "nextCursor": "..." | null }`; limit default 50, maksimum 100.
- Error envelope:

```json
{
  "error": {
    "code": "CLAIM_ABOVE_EARNED",
    "message": "Klaim kumulatif melebihi earned untuk item 1.2.3",
    "details": [{ "field": "lines[3].claimedCumQty", "reason": "claim_above_earned" }],
    "requestId": "req_..."
  }
}
```

- Status HTTP: `400` validasi bentuk, `401` belum login, `403` role tidak diizinkan, `404` tidak ditemukan/tenant lain, `409` konflik state/invariant, `422` aturan bisnis yang tidak bisa diekspresikan sebagai konflik state (jarang; utamakan 409), `429` rate limit, `500` server.
- `requestId` selalu ada di error & header `X-Request-Id`.

## 2. Kode error domain (minimal)

| Kode | HTTP | Kapan |
| --- | --- | --- |
| `VALIDATION_ERROR` | 400 | DTO/schema gagal |
| `UNAUTHENTICATED` | 401 | Tidak ada/kedaluwarsa sesi |
| `FORBIDDEN_ROLE` | 403 | Role tidak diizinkan |
| `NOT_FOUND` | 404 | Resource tidak ada / tenant lain |
| `IDEMPOTENCY_KEY_REUSED` / `IDEMPOTENCY_IN_PROGRESS` | 409 | Idempotency |
| `PROJECT_ALREADY_HAS_CONTRACT` | 409 | Kontrak kedua |
| `CONTRACT_NOT_DRAFT` / `CONTRACT_STATE_CONFLICT` | 409 | Edit/aktivasi tidak valid |
| `POLICY_PRESET_VIOLATION` / `POLICY_INVALID` | 409 | Kebijakan tidak valid |
| `SOV_CODE_CONFLICT` / `SOV_ITEM_INVALID` | 409 | SOV |
| `IMPORT_VALIDATION_FAILED` / `IMPORT_DUPLICATE` | 409 | Impor SOV |
| `VARIATION_CAP_EXCEEDED` | 409 | Addendum melebihi cap `BLOCK` |
| `PERIOD_ALREADY_OPEN` / `PERIOD_OVERLAP` / `PERIOD_CLOSED` | 409 | Periode |
| `PERIOD_CLOSE_BLOCKED` | 409 | Prasyarat tutup periode |
| `PROGRESS_BELOW_CERTIFIED` | 409 | Pengukuran < certified |
| `MEASUREMENT_NOT_CONFIRMED` / `MEASUREMENT_STALE` / `APPLICATION_STALE` | 409 | Staleness |
| `CLAIM_ABOVE_EARNED` / `CLAIM_BELOW_CERTIFIED` / `EMPTY_CLAIM` | 409 | Batas klaim |
| `APPLICATION_STATE_CONFLICT` | 409 | Transisi status tidak sah |
| `FOUR_EYES_VIOLATION` / `APPROVAL_STALE` | 409 | Approval |
| `CERTIFIED_ABOVE_CLAIM` / `CERTIFIED_BELOW_PREVIOUS` | 409 | Sertifikasi |
| `INVOICE_DPP_NEGATIVE` / `NET_PAYABLE_NEGATIVE` / `NET_PAYABLE_ZERO` | 409 | Guard engine (semua jenis sertifikat; nol ditolak) |
| `ADVANCE_RECOVERY_EXCEEDS_BALANCE` / `RETENTION_EXCEEDS_CAP` | 409 | Guard engine DP/retensi |
| `INVALID_PERIOD_CUTOFF` | 409 | `cutoff_date` di luar rentang periode |
| `SOV_VERSION_STALE` | 409 | Draft pengajuan/pengukuran memakai versi SOV lama; perlu refresh |
| `SOV_IMPORT_EXPIRED` | 409 | Preview impor kedaluwarsa/sudah di-commit |
| `CONTRACT_CLOSE_BLOCKED` | 409 | Prasyarat CT-19 belum terpenuhi |
| `TAX_RULE_SET_NOT_FOUND` / `TAX_RULE_SET_OVERLAP` / `TAX_RULE_SET_IN_USE` | 409 | Pajak |
| `HANDOVER_SEQUENCE_INVALID` / `HANDOVER_ALREADY_CONFIRMED` / `HANDOVER_PENDING_EXISTS` | 409 | PHO/FHO (masih ada event aktif untuk jenis yang sama) |
| `NOTHING_TO_RELEASE` / `RELEASE_NOT_ELIGIBLE` / `RELEASE_ALREADY_ISSUED` | 409 | Retensi |
| `OVER_ALLOCATION` / `PAYMENT_HAS_ALLOCATIONS` / `ALLOCATION_ALREADY_REVERSED` | 409 | Pembayaran |
| `INVITATION_EXPIRED` / `INVITATION_USED` / `ALREADY_MEMBER` | 409 | Undangan |
| `RATE_LIMITED` | 429 | Rate limit |
| `INTERNAL_ERROR` | 500 | Tak terduga |

## 3. Resource & endpoint

Notasi: `[Idem]` = wajib `Idempotency-Key`; `(Public)` = tanpa sesi; role mengacu matriks dokumen 06 §2.2.

### 3.1 Auth & sesi

| Method | Path | Role | Catatan |
| --- | --- | --- | --- |
| POST | `/auth/register-contractor` (Public) | — | `{orgName, name, email, password}` → buat org CONTRACTOR + user CONTRACTOR_ADMIN + sesi |
| POST | `/auth/login` (Public) | — | `{email, password}`; rate-limited; set cookie; rotasi sesi |
| POST | `/auth/logout` | any | cabut sesi |
| GET | `/auth/me` | any | user, organisasi yang diikuti, role, org aktif |
| POST | `/auth/switch-org` | any | `{organizationId}` → set `active_org_id` |
| PATCH | `/auth/profile` | any | `{name}` |
| POST | `/auth/change-password` | any | `{currentPassword, newPassword}` |

### 3.2 Organisasi & undangan

| Method | Path | Role | Catatan |
| --- | --- | --- | --- |
| GET | `/organizations/current` | any | profil org aktif + daftar proyek ringkas |
| PATCH | `/organizations/current` | CA | nama, alamat, NPWP |
| GET | `/organizations/current/members` | CA | daftar anggota & role |
| PATCH | `/members/{membershipId}/roles` | CA | `{roles: [...]}` (bukan Admin terakhir) |
| DELETE | `/members/{membershipId}` | CA | lepas anggota (bukan Admin terakhir) |
| POST | `/invitations` | CA, PM | `{email, projectId, role, ownerOrgId? , newOwnerOrgName?}` |
| GET | `/invitations` | CA, PM | filter status/proyek |
| DELETE | `/invitations/{id}` | CA, PM | revoke |
| GET | `/invitations/{token}/preview` (Public) | — | metadata org/proyek/role |
| POST | `/invitations/accept` (Public) | — | `{token, name?, password?}` → user/membership/sesi |

### 3.3 Proyek

| Method | Path | Role | Catatan |
| --- | --- | --- | --- |
| POST | `/projects` | CA | `{code, name, location, ownerOrgId?}` |
| GET | `/projects` | contractor roles | daftar + ringkasan status |
| GET | `/projects/{id}` | contractor roles (owner scoped) | detail + ringkasan kontrak |
| PATCH | `/projects/{id}` | CA | ubah nama/lokasi/owner org sebelum aktivasi |

### 3.4 Kontrak, SOV, kebijakan

| Method | Path | Role | Catatan |
| --- | --- | --- | --- |
| POST | `/projects/{projectId}/contracts` | CA, QS | buat kontrak draft (`number`, `title`, tanggal, `defectLiabilityMonths`) |
| GET | `/contracts/{id}` | contractor + owner | detail kontrak aktif/versi, SOV, policy (owner hanya data terkirim) |
| PATCH | `/contracts/{id}` | CA, QS | hanya `DRAFT` |
| GET | `/contracts/{id}/versions` / `/versions/{versionNo}` | contractor + owner | semua versi |
| POST | `/contracts/{id}/draft/sov-items` | CA, QS | tambah item (draft) |
| PATCH | `/contracts/{id}/draft/sov-items/{itemId}` | CA, QS | ubah item draft |
| DELETE | `/contracts/{id}/draft/sov-items/{itemId}` | CA, QS | hapus item draft |
| POST | `/contracts/{id}/draft/sov-import` | CA, QS | multipart CSV/XLSX → preview `{importId, rows, errors, totalAmount, fileHash}` |
| POST | `/contracts/{id}/draft/sov-import/{importId}/commit` | CA, QS | commit atomik |
| GET | `/contracts/{id}/draft/policy-validation` | CA, QS | validasi policy yang akan disimpan (opsional) |
| POST | `/contracts/{id}/activate` `[Idem]` | CA | `{expectedContractSum}` → validasi, aktifkan, DP ESTABLISHED |
| POST | `/contracts/{id}/close` `[Idem]` | CA | prasyarat CT-19 (FHO confirmed, semua periode CLOSED, tidak ada pengajuan berjalan, saldo retensi 0) → status `CLOSED`; gagal → `CONTRACT_CLOSE_BLOCKED` |
| GET | `/policy-presets` | CA, QS, PM, FIN | daftar preset |
| POST/PATCH | `/policy-presets/{id}` | CA | preset custom |

### 3.5 Addendum

| Method | Path | Role | Catatan |
| --- | --- | --- | --- |
| POST | `/contracts/{id}/change-orders` | QS, PM | draft `{title, reason, effectiveDate?, lines[]}` |
| GET | `/contracts/{id}/change-orders` / `/change-orders/{id}` | contractor + owner | daftar/detail |
| PATCH | `/change-orders/{id}` | QS, PM | hanya `DRAFT`/`CHANGES_REQUESTED` → menaikkan `revisionNo` |
| POST | `/change-orders/{id}/submit` `[Idem]` | QS, PM | buat approval internal PM → Finance |
| POST | `/change-orders/{id}/owner-decision` `[Idem]` | OR | `{decision: "APPROVE"|"REQUEST_CHANGES"|"REJECT", comment?}`; `comment` wajib untuk REQUEST_CHANGES/REJECT; APPROVE membuat versi baru |
| POST | `/change-orders/{id}/cancel` | QS, PM | sebelum keputusan owner |

### 3.6 Periode & pengukuran

| Method | Path | Role | Catatan |
| --- | --- | --- | --- |
| POST | `/contracts/{id}/periods` | FIN, CA | `{label, startDate, endDate, cutoffDate?}` |
| GET | `/contracts/{id}/periods` / `/periods/{id}` | contractor; owner (read) | daftar/detail |
| PATCH | `/periods/{id}` | FIN, CA | hanya `OPEN` |
| POST | `/periods/{id}/close` `[Idem]` | FIN, CA | prasyarat PG-04 |
| GET | `/periods/{id}/measurements` | contractor | daftar revisi pengukuran |
| POST | `/periods/{id}/measurements` | QS, PM | buat draft revisi baru (copy dari CONFIRMED sebelumnya) |
| GET | `/measurements/{id}` | contractor roles (owner tidak) | detail + baris; owner melihat earned di detail pengajuan terkirim & ringkasan proyek |
| PUT | `/measurements/{id}/lines` | QS, PM | bulk upsert baris draft kumulatif |
| POST | `/measurements/{id}/confirm` `[Idem]` | PM | validasi PG-06..PG-09; konfirmasi |

### 3.7 Pengajuan pembayaran

| Method | Path | Role | Catatan |
| --- | --- | --- | --- |
| POST | `/periods/{periodId}/payment-applications` | QS, PM | buat draft (butuh pengukuran CONFIRMED); prefill claimed = earned |
| GET | `/contracts/{id}/payment-applications` | contractor; owner (terkirim) | filter periode/status |
| GET | `/payment-applications/{id}` | contractor; owner (terkirim) | detail lengkap, revisi, approval, dokumen, sertifikat |
| PUT | `/payment-applications/{id}/draft` | QS, PM | update klaim & adjustment pada revisi DRAFT/CHANGES_REQUESTED |
| GET | `/payment-applications/{id}/preview` | QS, PM | estimasi klaim (engine dengan asumsi sertifikasi penuh; label estimasi) |
| POST | `/payment-applications/{id}/submit` `[Idem]` | QS, PM | validasi stale/bounds → approval internal |
| POST | `/payment-applications/{id}/revisions` `[Idem]` | QS, PM | dari `CHANGES_REQUESTED`: buat revisi baru DRAFT (alasan wajib) |
| POST | `/payment-applications/{id}/cancel` `[Idem]` | QS, PM | sebelum keputusan owner |
| POST | `/payment-applications/{id}/owner-decision` `[Idem]` | OR | `{decision: "CERTIFY"|"REQUEST_CHANGES"|"REJECT", comment?, certifiedLines?}`; `comment` wajib untuk REQUEST_CHANGES/REJECT; `certifiedLines[].note` wajib bila `certifiedCum < claimedCum` pada baris tsb |

Contoh body `owner-decision`:

```json
{
  "decision": "CERTIFY",
  "certifiedLines": [
    { "sovItemId": "…", "certifiedCumQty": "120.0000", "note": "volume disesuaikan opname" }
  ],
  "comment": "Disetujui sesuai opname bersama"
}
```

Respons `CERTIFY` memuat ringkasan sertifikat: `certificateId`, `certificateNo`, `invoiceNo`, `issueDate`, `dueDate`, `currentWorkValue`, `advanceRecovery`, `retentionWithheld`, `invoiceDpp`, `ppnAmount`, `pphAmount`, `netPayable`.

### 3.8 Approval internal

| Method | Path | Role | Catatan |
| --- | --- | --- | --- |
| GET | `/approvals?status=pending` | PM, FIN | antrean sesuai role & langkah |
| GET | `/approvals/{requestId}` | PM, FIN, CA | detail langkah |
| POST | `/approvals/{requestId}/steps/{stepNo}/decision` `[Idem]` | PM, FIN | `{decision: "APPROVE"|"REQUEST_CHANGES"|"REJECT", comment?}`; four-eyes |

### 3.9 Sertifikat, event serah terima, retensi

| Method | Path | Role | Catatan |
| --- | --- | --- | --- |
| GET | `/contracts/{id}/certificates` / `/certificates/{id}` | contractor; owner | daftar/detail lengkap + baris + adjustment |
| GET | `/contracts/{id}/advance-ledger` | contractor | entri + saldo |
| GET | `/contracts/{id}/retention-ledger` | contractor | entri + saldo + cap |
| POST | `/contracts/{id}/handover-events` `[Idem]` | PM, FIN | `{kind: "PHO"|"FHO", eventDate, note?}` → PENDING_OWNER; boleh lagi bila event sebelumnya `REJECTED` |
| GET | `/contracts/{id}/handover-events` | contractor; owner | daftar |
| POST | `/handover-events/{id}/owner-decision` `[Idem]` | OR | `{decision: "APPROVE"|"REJECT", comment?}`; `comment` wajib untuk REJECT dan disimpan sebagai `rejection_comment` |
| POST | `/contracts/{id}/retention-releases` `[Idem]` | FIN | `{milestone: "PHO"|"FHO"}` → terbitkan sertifikat release |

### 3.10 Pembayaran & piutang

| Method | Path | Role | Catatan |
| --- | --- | --- | --- |
| POST | `/contracts/{id}/payments` `[Idem]` | FIN | `{amount, paidAt, reference, method, note?}` |
| GET | `/contracts/{id}/payments` / `/payments/{id}` | contractor | daftar/detail + alokasi |
| POST | `/payments/{id}/allocations` `[Idem]` | FIN | `{allocations: [{certificateId, amount}]}` |
| POST | `/payments/{id}/void` `[Idem]` | FIN | hanya tanpa alokasi aktif |
| POST | `/payment-allocations/{id}/reverse` `[Idem]` | FIN | `{reason}` |
| GET | `/contracts/{id}/receivables?asOf=&format=` | contractor; `format=csv` hanya CA/FIN | register piutang + outstanding; CSV register |
| GET | `/contracts/{id}/ar-aging?asOf=&format=` | contractor; owner ringkas (JSON); `format=csv` hanya CA/FIN | bucket aging + daftar sertifikat; CSV aging |
| GET | `/contracts/{id}/billing-summary?asOf=` | contractor; owner ringkas | earned/certified/paid, underbilling, DP, retensi, AR |

### 3.11 Laporan & dashboard (kontraktor)

| Method | Path | Role | Catatan |
| --- | --- | --- | --- |
| GET | `/dashboard` | contractor roles | antrean & peringatan (approval, stale, overdue, PHO/FHO, draft) |
| GET | `/portal/activity?contractId=&limit=` | OR, OV | riwayat aktivitas proyek yang terkirim/terbit untuk owner (tanpa draft/internal) |
| GET | `/contracts/{id}/reports/underbilling` | CA, QS, PM, FIN | per item; `?format=csv` untuk ekspor |
| GET | `/contracts/{id}/reports/summary?format=csv` | CA, QS, PM, FIN | ekspor CSV ringkasan |

### 3.12 Dokumen, verifikasi, notifikasi, audit, pajak

| Method | Path | Role | Catatan |
| --- | --- | --- | --- |
| GET | `/documents/{id}` | pemilik sesuai scope | metadata + status |
| GET | `/documents/{id}/download` | pemilik sesuai scope | `302` ke signed URL (TTL ≤ 5 menit) atau stream |
| GET | `/documents?entityType=&entityId=` | pemilik sesuai scope | daftar dokumen entitas (termasuk riwayat revisi) |
| POST | `/documents/{id}/revisions` `[Idem]` | CA | `{reason}` → buat revisi dokumen baru (`revision + 1`, `verification_code` baru, status `PENDING`, job render) tanpa mengubah record lama; hanya untuk dokumen `READY` |
| GET | `/verify/{code}` (Public) | — | metadata & hash; rate-limited |
| GET | `/notifications` / POST `/notifications/{id}/read` / POST `/notifications/read-all` | any | in-app |
| GET | `/audit-events` | CA, FIN | filter `entityType`, `entityId`, `actor`, `action`, `from`, `to`; pagination |
| GET | `/tax-rule-sets` | CA, FIN | daftar |
| POST/PATCH | `/tax-rule-sets` / `/tax-rule-sets/{id}` | CA | hanya rule set yang belum dirujuk untuk PATCH |
| GET | `/healthz`, `/readyz`, `/metrics` (di luar `/api/v1`) | — | health & metrics |

## 4. Kontrak request/response penting

### 4.1 Representasi uang & kuantitas

```json
{
  "contractSum": 1000000000,
  "lines": [
    {
      "sovItemId": "…",
      "code": "1.2.3",
      "measurementMode": "QUANTITY",
      "quantity": "1250.5000",
      "unitRate": "87500.00",
      "amount": 109418750
    }
  ],
  "policy": {
    "advance": { "percentBp": 2000, "recoveryMethod": "PROPORTIONAL" },
    "retention": { "percentBp": 500, "capPercentBp": 500, "phoReleaseBp": 5000, "fhoReleaseBp": 5000 },
    "tax": { "ppnCollector": "CONTRACTOR", "ppnBasis": "INVOICE_DPP", "pphCategory": "OTHER_SBU", "pphWithheldByOwner": true },
    "paymentTermsDays": 30
  }
}
```

`Formatted` tidak dikirim API; web memformat `id-ID` sendiri.

### 4.2 Ringkasan sertifikat

```json
{
  "id": "…",
  "certificateNo": "PC-KTR-001-0001",
  "invoiceNo": "INV-KTR-001-0001",
  "kind": "PROGRESS",
  "issueDate": "2026-12-31",
  "dueDate": "2027-01-30",
  "currentWorkValue": 300000000,
  "advanceRecovery": 60000000,
  "retentionWithheld": 15000000,
  "invoiceDpp": 225000000,
  "ppn": { "base": 225000000, "rateBp": 1200, "dppFactor": "11/12", "amount": 24750000 },
  "pph": { "category": "OTHER_SBU", "rateBp": 265, "base": 225000000, "amount": 5962500 },
  "netPayable": 243787500,
  "documents": [{ "type": "PAYMENT_CERTIFICATE", "status": "PENDING" }, { "type": "INVOICE", "status": "PENDING" }]
}
```

### 4.3 Dokumen terbit — status & unduhan

```json
{
  "id": "…",
  "documentType": "PAYMENT_CERTIFICATE",
  "documentNumber": "PC-KTR-001-0001",
  "revision": 1,
  "status": "READY",
  "snapshotSha256": "hex…",
  "pdfSha256": "hex…",
  "verificationCode": "7Q3M9XK2T4AB",
  "verifyUrl": "https://app.situpay.example/verify/7Q3M9XK2T4AB",
  "downloadUrl": "https://api…/documents/…/download"
}
```

## 5. Aturan implementasi yang tidak boleh dilanggar

- Endpoint tidak pernah menghitung ulang angka dengan membedakan cara dari engine/domain service; client dilarang menghitung `netPayable`/pajak/retensi (kecuali preview yang dilabeli estimasi berasal dari API).
- Tidak ada endpoint yang mengubah/menghapus sertifikat, entri ledger, atau audit.
- Semua endpoint mutasi memvalidasi state + role + tenant; response error tidak membocorkan resource tenant lain.
- Endpoint `GET` daftar wajib pagination; `limit` maksimum 100.
- Field `owner` pada respons publik tidak memuat data internal (draft, audit, pengguna internal).

## 6. OpenAPI & generated client

- Kontrak API bersifat **contract-first**: `api/openapi.yaml` adalah sumber kebenaran yang ditulis/di-review, lalu di-lint dan dicek coverage-nya di CI.
- Web memakai tipe generated (`web/src/api/schema.d.ts` atau sejenis) untuk request/response; tidak ada tipe manual yang duplikat.
- Perubahan kontrak API wajib menyertakan regenerasi diff di PR.

## 7. Referensi

- Requirement sistem: `10-srs.md` §2, §3.
- Matriks role: `06-domain-approval-dokumen-portal.md` §2.2.
- Model data: `12-data-model.md`.
