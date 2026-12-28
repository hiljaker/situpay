# Data Model — Situpay v1

> Status: draft (v0.1, 2026-12-28)
> Depends on: 02–06 domain, 11-architecture
> Feeds: 13-api, migrasi Prisma

## 1. Konvensi

| Hal | Aturan |
| --- | --- |
| ID | UUIDv7 (atau UUIDv4 dengan default `gen_random_uuid()` bila belum tersedia di runtime) |
| Uang | `BIGINT` rupiah integer (minor unit exponent 0); tidak pernah float |
| Persentase | integer basis poin (0..10000) |
| Quantity / unit rate | `NUMERIC(18,4)` / `NUMERIC(18,2)`; di API dikirim sebagai string desimal |
| Tanggal bisnis | `DATE` (ditafsirkan GMT+7) |
| Waktu | `TIMESTAMPTZ` UTC |
| JSON | `JSONB` untuk snapshot, policy, metadata |
| Nama tabel/kolom | snake_case, plural |
| Delete | Tidak ada hard/soft delete untuk data finansial; koreksi lewat status/reversal/versi |
| Tenant | `organization_id` atau `contractor_org_id` di setiap tabel tenant-owned; semua query difilter |
| Timestamp | `created_at`, `updated_at` (kecuali append-only/immutable) |

## 2. ERD ringkas

```mermaid
erDiagram
    USERS ||--o{ MEMBERSHIPS : has
    ORGANIZATIONS ||--o{ MEMBERSHIPS : has
    ORGANIZATIONS ||--o{ PROJECTS : owns
    PROJECTS ||--o{ CONTRACTS : has
    CONTRACTS ||--o{ CONTRACT_VERSIONS : versions
    CONTRACTS ||--o{ SOV_ITEMS : contains
    CONTRACTS ||--o{ CHANGE_ORDERS : amends
    CHANGE_ORDERS ||--o{ CHANGE_ORDER_LINES : lines
    CONTRACTS ||--o{ BILLING_PERIODS : periods
    BILLING_PERIODS ||--o{ PROGRESS_MEASUREMENTS : measurements
    PROGRESS_MEASUREMENTS ||--o{ PROGRESS_MEASUREMENT_LINES : lines
    BILLING_PERIODS ||--o{ PAYMENT_APPLICATIONS : applications
    PAYMENT_APPLICATIONS ||--o{ PAYMENT_APPLICATION_REVISIONS : revisions
    PAYMENT_APPLICATION_REVISIONS ||--o{ APPLICATION_LINES : lines
    PAYMENT_APPLICATION_REVISIONS ||--o{ APPLICATION_ADJUSTMENTS : adjustments
    PAYMENT_APPLICATIONS ||--o{ APPROVAL_REQUESTS : approvals
    APPROVAL_REQUESTS ||--o{ APPROVAL_STEPS : steps
    PAYMENT_APPLICATION_REVISIONS ||--o| PAYMENT_CERTIFICATES : certifies
    PAYMENT_CERTIFICATES ||--o{ CERTIFICATE_LINES : lines
    CONTRACTS ||--o{ PAYMENT_CERTIFICATES : issues
    CONTRACTS ||--o{ ADVANCE_LEDGER_ENTRIES : dp_ledger
    CONTRACTS ||--o{ RETENTION_LEDGER_ENTRIES : retention_ledger
    CONTRACTS ||--o{ HANDOVER_EVENTS : handovers
    CONTRACTS ||--o{ PAYMENTS : payments
    PAYMENTS ||--o{ PAYMENT_ALLOCATIONS : allocates
    PAYMENT_CERTIFICATES ||--o{ PAYMENT_ALLOCATIONS : receives
    CONTRACTS ||--o{ DOCUMENTS : documents
    USERS ||--o{ NOTIFICATIONS : receives
    ORGANIZATIONS ||--o{ AUDIT_EVENTS : audit
```

## 3. Identity & tenancy

### users

| Kolom | Tipe | Catatan |
| --- | --- | --- |
| `id` | UUID PK | |
| `email` | CITEXT UNIQUE | lowercase; login |
| `password_hash` | TEXT | Argon2id |
| `name` | TEXT | |
| `is_active` | BOOLEAN default true | |
| `created_at`, `updated_at` | TIMESTAMPTZ | |

### organizations

| Kolom | Tipe | Catatan |
| --- | --- | --- |
| `id` | UUID PK | |
| `type` | ENUM(`CONTRACTOR`,`OWNER`) | |
| `name` | TEXT | |
| `address` | TEXT NULL | opsional |
| `tax_id` | TEXT NULL | NPWP opsional |
| `created_at`, `updated_at` | TIMESTAMPTZ | |

### memberships & membership_roles

- `memberships`: `id`, `user_id` FK, `organization_id` FK, `created_at`; UNIQUE(`user_id`,`organization_id`).
- `membership_roles`: `membership_id` FK, `role` ENUM(`CONTRACTOR_ADMIN`,`QS_ENGINEER`,`PROJECT_MANAGER`,`FINANCE_AR`,`OWNER_REVIEWER`,`OWNER_VIEWER`); PK(`membership_id`,`role`). Role harus cocok tipe organisasi (ditegakkan service + CHECK constraint opsional).

### sessions

| Kolom | Tipe | Catatan |
| --- | --- | --- |
| `id` | UUID PK | |
| `user_id` | UUID FK | |
| `token_hash` | TEXT UNIQUE | SHA-256 token opaque |
| `active_org_id` | UUID FK NULL | organisasi aktif |
| `expires_at` | TIMESTAMPTZ | |
| `revoked_at` | TIMESTAMPTZ NULL | |
| `ip`, `user_agent` | TEXT NULL | |
| `created_at` | TIMESTAMPTZ | |

### invitations

| Kolom | Tipe | Catatan |
| --- | --- | --- |
| `id` | UUID PK | |
| `organization_id` | UUID FK | organisasi owner tujuan |
| `project_id` | UUID FK | proyek yang diundang |
| `email` | CITEXT | |
| `role` | ENUM(`OWNER_REVIEWER`,`OWNER_VIEWER`) | |
| `token_hash` | TEXT UNIQUE | |
| `status` | ENUM(`PENDING`,`ACCEPTED`,`REVOKED`,`EXPIRED`) | |
| `expires_at` | TIMESTAMPTZ | +7 hari |
| `invited_by_user_id`, `accepted_by_user_id` | UUID NULL | |
| `accepted_at`, `created_at` | TIMESTAMPTZ | |

### project_owner_access

- `project_id` FK, `user_id` FK, `invitation_id` FK NULL, `created_at`; PK(`project_id`,`user_id`).
- Dibuat saat undangan owner diterima. Syarat akses owner ke proyek: user anggota org owner pemilik proyek (`projects.owner_org_id`) **dan** punya baris di tabel ini. Menghapus akses = hapus baris (tercatat audit).

### idempotency_keys

- `id`, `user_id`, `method`, `path`, `key`, `request_hash`, `status_code`, `response_body JSONB`, `created_at`, `expires_at`; UNIQUE(`user_id`,`method`,`path`,`key`).

## 4. Projects, contracts, SOV

### projects

- `id`, `contractor_org_id` FK organizations, `owner_org_id` FK organizations NULL (wajib sebelum aktivasi), `code` TEXT, `name`, `location`, `status` ENUM(`ACTIVE`,`CLOSED`), `created_by_user_id`, `created_at`, `updated_at`.
- UNIQUE(`contractor_org_id`,`code`).

### contracts

- `id`, `project_id` FK, `contractor_org_id`, `number` TEXT, `title`, `status` ENUM(`DRAFT`,`ACTIVE`,`CLOSED`), `baseline_contract_sum` BIGINT, `current_version_id` UUID NULL, `current_version_no` INT, `start_date` DATE, `planned_completion_date` DATE, `defect_liability_months` INT, `activated_at`, `activated_by_user_id`, `closed_at`, `closed_by_user_id`, `created_at`, `updated_at`.
- UNIQUE(`contractor_org_id`,`number`); INDEX(`project_id`). Aturan "satu kontrak per proyek di v1" ditegakkan service (bukan unique DB) agar skema tetap mengizinkan 1—N contract di masa depan. Kepemilikan owner org diambil dari `projects.owner_org_id` (tidak diduplikasi di kontrak).

### contract_versions

- `id`, `contract_id`, `version_no` INT, `contract_sum` BIGINT, `policy JSONB` (snapshot tervalidasi schema v1), `source_change_order_id` UUID NULL, `effective_date` DATE, `created_at`, `approved_at`.
- UNIQUE(`contract_id`,`version_no`); CHECK `contract_sum > 0`.

### sov_items

- `id`, `contract_id`, `code` TEXT, `description`, `category` NULL, `measurement_mode` ENUM(`QUANTITY`,`WEIGHT`), `unit` NULL, `quantity` NUMERIC(18,4) NULL, `unit_rate` NUMERIC(18,2) NULL, `amount` BIGINT, `added_in_version_no` INT, `source_change_order_id` UUID NULL, `sort_order` INT, `created_at`.
- UNIQUE(`contract_id`,`code`); CHECK mode constraints (`QUANTITY` → quantity/unit_rate not null, amount > 0; `WEIGHT` → quantity/unit_rate null, amount <> 0).
- Item immutable setelah insert (trigger/guard aplikasi; tidak ada endpoint update/delete setelah kontrak aktif).

### change_orders & change_order_lines

- `change_orders`: `id`, `contract_id`, `number`, `title`, `reason`, `status` ENUM(`DRAFT`,`INTERNAL_REVIEW`,`CHANGES_REQUESTED`,`OWNER_REVIEW`,`APPROVED`,`REJECTED`,`CANCELLED`), `effective_date` DATE NULL, `revision_no` INT default 1, `created_by_user_id`, `created_at`, `updated_at`, `approved_at`; UNIQUE(`contract_id`,`number`).
- `change_order_lines`: `id`, `change_order_id`, `sov_code`, `description`, `category` NULL, `measurement_mode`, `unit` NULL, `quantity` NULL, `unit_rate` NULL, `amount` BIGINT, `sort_order`; UNIQUE(`change_order_id`,`sov_code`).

### policy_presets

- `id`, `code` UNIQUE, `name`, `is_builtin` BOOLEAN, `config JSONB`, `created_by_user_id` NULL, `created_at`, `updated_at`.

### sov_imports

- `id`, `contract_id`, `change_order_id` UUID NULL (impor untuk draft addendum), `file_name`, `file_hash` TEXT, `status` ENUM(`PREVIEWED`,`COMMITTED`,`EXPIRED`), `preview JSONB` (baris valid, errors, totalAmount), `created_by_user_id`, `created_at`, `expires_at` (default +24 jam).
- Dedupe: `file_hash` sama untuk kontrak yang sama dalam 24 jam ditolak (`IMPORT_DUPLICATE`). Preview tidak menulis `sov_items`; commit atomik mengubah status `COMMITTED`.

### number_sequences

- `contract_id`, `series` ENUM(`PA`,`PC`,`INV`,`CO`), `next_value` INT; PK(`contract_id`,`series`). Diambil dengan `FOR UPDATE`.

## 5. Periode & pengukuran

### billing_periods

- `id`, `contract_id`, `sequence` INT, `label`, `start_date`, `end_date`, `cutoff_date`, `status` ENUM(`OPEN`,`CLOSED`), `closed_at`, `closed_by_user_id`, `created_at`, `updated_at`.
- UNIQUE(`contract_id`,`sequence`); partial UNIQUE(`contract_id`) WHERE `status='OPEN'`.

### progress_measurements

- `id`, `contract_id`, `period_id`, `revision_no` INT, `contract_version_id`, `status` ENUM(`DRAFT`,`CONFIRMED`,`SUPERSEDED`), `note` NULL, `entered_by_user_id`, `confirmed_by_user_id` NULL, `confirmed_at` NULL, `created_at`, `updated_at`.
- UNIQUE(`period_id`,`revision_no`); partial UNIQUE(`period_id`) WHERE `status='CONFIRMED'`.

### progress_measurement_lines

- `id`, `measurement_id`, `sov_item_id`, `cum_qty` NUMERIC(18,4) NULL, `cum_percent_bp` INT NULL, `earned_cum_value` BIGINT, `sort_order`.
- UNIQUE(`measurement_id`,`sov_item_id`); CHECK salah satu dari `cum_qty`/`cum_percent_bp` terisi sesuai mode item.

## 6. Approval

### approval_requests

- `id`, `organization_id` (contractor), `entity_type` ENUM(`PAYMENT_APPLICATION`,`CHANGE_ORDER`), `entity_id`, `status` ENUM(`IN_PROGRESS`,`APPROVED`,`CHANGES_REQUESTED`,`REJECTED`,`CANCELLED`), `current_step_no` INT, `revision_no` INT, `created_at`, `closed_at`.
- UNIQUE(`entity_type`,`entity_id`,`revision_no`).

### approval_steps

- `id`, `request_id`, `step_no` INT, `required_role` ENUM(`PROJECT_MANAGER`,`FINANCE_AR`), `status` ENUM(`PENDING`,`APPROVED`,`CHANGES_REQUESTED`,`REJECTED`,`SKIPPED`), `decided_by_user_id` NULL, `decided_at` NULL, `comment` NULL.
- UNIQUE(`request_id`,`step_no`).

## 7. Billing

### payment_applications

- `id`, `contract_id`, `period_id`, `number`, `kind` ENUM(`PROGRESS`), `status` ENUM(`DRAFT`,`INTERNAL_REVIEW`,`CHANGES_REQUESTED`,`OWNER_REVIEW`,`CERTIFIED`,`REJECTED`,`CANCELLED`), `current_revision_id` UUID NULL, `current_revision_no` INT, `created_by_user_id`, `created_at`, `updated_at`, `submitted_at` NULL, `certified_at` NULL.
- UNIQUE(`contract_id`,`number`); partial UNIQUE(`contract_id`,`period_id`,`kind`) WHERE `status IN ('DRAFT','INTERNAL_REVIEW','CHANGES_REQUESTED','OWNER_REVIEW','CERTIFIED')`.

### payment_application_revisions

- `id`, `application_id`, `revision_no` INT, `contract_version_id`, `measurement_id`, `change_reason` NULL, `stale_flags` TEXT[] default `{}`, `engine_summary JSONB` NULL, `created_by_user_id`, `created_at`.
- UNIQUE(`application_id`,`revision_no`). Revisi yang sudah `SUBMITTED` immutable (guard aplikasi).

### application_lines

- `id`, `revision_id`, `sov_item_id`, `claimed_cum_qty` NUMERIC(18,4) NULL, `claimed_cum_bp` INT NULL, `claimed_cum_value` BIGINT, `prev_certified_cum_qty` NUMERIC(18,4) NULL, `prev_certified_cum_bp` INT NULL, `prev_certified_cum_value` BIGINT, `sort_order`.
- UNIQUE(`revision_id`,`sov_item_id`). Snapshot `prev_certified_cum_qty`/`bp` (bukan hanya nilai) diperlukan karena BL-01/BL-11 membandingkan progres dalam satuan progres item.

### application_adjustments

- `id`, `revision_id`, `category` ENUM(`CORRECTION`,`PENALTY`,`OTHER`), `description`, `amount` BIGINT, `affects_invoice_dpp` BOOLEAN, `reference_certificate_id` UUID NULL, `metadata JSONB` NULL.

### payment_certificates

- `id`, `contract_id`, `contract_version_id`, `period_id` NULL, `kind` ENUM(`PROGRESS`,`RETENTION_RELEASE`), `application_id` NULL, `application_revision_id` NULL, `release_milestone` ENUM(`PHO`,`FHO`) NULL, `release_amount` BIGINT NULL (wajib untuk `RETENTION_RELEASE`), `certificate_no`, `invoice_no`, `issue_date` DATE, `due_date` DATE, `previous_certificate_id` NULL, `certified_by_user_id` UUID NULL (Owner Reviewer; wajib untuk `PROGRESS`), `issued_by_user_id` UUID NULL (Finance AR; wajib untuk `RETENTION_RELEASE`), `retention_cap_basis_contract_sum` BIGINT NULL (high-water mark basis; snapshot untuk reproduksi), `retention_cap_amount` BIGINT NULL, `current_work_value`, `advance_recovery`, `retention_withheld`, `adjustments_in_dpp`, `invoice_dpp`, `ppn_base`, `tax_rule_set_id`, `ppn_rate_bp`, `ppn_dpp_factor_num`, `ppn_dpp_factor_den`, `ppn_amount`, `pph_category`, `pph_rate_bp`, `pph_amount`, `ppn_charged_to_owner`, `pph_deducted`, `adjustments_post_tax`, `net_payable`, `snapshot JSONB`, `created_at`.
- UNIQUE(`contract_id`,`certificate_no`); UNIQUE(`contract_id`,`invoice_no`); UNIQUE(`application_revision_id`) (nullable); partial UNIQUE(`contract_id`,`release_milestone`) WHERE `kind='RETENTION_RELEASE'`.
- CHECK `invoice_dpp >= 0`, `net_payable > 0` (berlaku semua jenis; nol ditolak `NET_PAYABLE_ZERO`). Untuk `RETENTION_RELEASE`: `release_amount > 0`, `current_work_value = 0`, `advance_recovery = 0`, `retention_withheld = 0`, `invoice_dpp = release_amount`. Immutable (trigger menolak UPDATE/DELETE).

### certificate_lines

- `id`, `certificate_id`, `sov_item_id`, `prev_certified_cum_qty` NULL, `prev_certified_cum_bp` NULL, `certified_cum_qty` NULL, `certified_cum_bp` NULL, `prev_certified_cum_value`, `certified_cum_value`, `current_value`.
- UNIQUE(`certificate_id`,`sov_item_id`).

### advance_ledger_entries

- `id`, `contract_id`, `entry_type` ENUM(`ESTABLISHED`,`RECOVERED`), `amount` BIGINT > 0, `certificate_id` NULL, `occurred_at`, `created_by_user_id`. Append-only.

### retention_ledger_entries

- `id`, `contract_id`, `entry_type` ENUM(`WITHHELD`,`RELEASED`), `amount` BIGINT > 0, `certificate_id`, `occurred_at`, `created_by_user_id`. Append-only.

### handover_events

- `id`, `contract_id`, `kind` ENUM(`PHO`,`FHO`), `event_date` DATE, `note` NULL, `status` ENUM(`PENDING_OWNER`,`CONFIRMED`,`REJECTED`), `created_by_user_id`, `created_at`, `confirmed_by_user_id` NULL, `confirmed_at` NULL, `rejection_comment` NULL.
- Partial UNIQUE(`contract_id`,`kind`) WHERE `status <> 'REJECTED'` (event `REJECTED` boleh diganti event baru; riwayat tetap tersimpan).

## 8. Payments & receivables

### payments

- `id`, `contract_id`, `amount` BIGINT > 0, `paid_at` DATE, `reference`, `method` ENUM(`BANK_TRANSFER`,`CHEQUE`,`CASH`,`OTHER`), `note` NULL, `status` ENUM(`ACTIVE`,`VOID`), `recorded_by_user_id`, `created_at`.

### payment_allocations

- `id`, `payment_id`, `certificate_id`, `direction` ENUM(`ALLOCATE`,`REVERSE`), `amount` BIGINT > 0, `reverses_allocation_id` UUID NULL, `reversal_reason` TEXT NULL, `allocated_by_user_id`, `allocated_at`.
- CHECK: `ALLOCATE` → `reverses_allocation_id IS NULL`; `REVERSE` → `reverses_allocation_id NOT NULL AND reversal_reason IS NOT NULL`; UNIQUE(`reverses_allocation_id`) (satu alokasi hanya dapat di-reverse sekali). Baris `REVERSE` harus menunjuk baris `ALLOCATE` dengan `payment_id` dan `certificate_id` yang sama; reversal bersifat penuh (`amount` = amount alokasi asal).
- **Alokasi aktif** = `Σ amount(ALLOCATE) − Σ amount(REVERSE)` per pembayaran dan per sertifikat.

Receivables & aging tidak punya tabel (turunan query dari `payment_certificates` + `payment_allocations`).

## 9. Documents, jobs, notifications, audit, settings

### documents

- `id`, `organization_id`, `contract_id`, `document_type` ENUM(`PAYMENT_APPLICATION`,`PAYMENT_CERTIFICATE`,`INVOICE`,`RETENTION_RELEASE_CERTIFICATE`,`RETENTION_RELEASE_INVOICE`,`CHANGE_ORDER`), `document_number`, `revision` INT, `previous_revision_document_id` UUID NULL, `revision_reason` TEXT NULL (wajib bila `revision > 1`; diisi saat menerbitkan revisi dokumen), `reissued_by_user_id` UUID NULL, `entity_type`, `entity_id`, `snapshot JSONB`, `snapshot_sha256` TEXT, `pdf_sha256` TEXT NULL, `storage_key` TEXT NULL, `size_bytes` INT NULL, `status` ENUM(`PENDING`,`READY`,`FAILED`), `verification_code` TEXT UNIQUE, `error_message` NULL, `created_at`, `ready_at` NULL.
- UNIQUE(`organization_id`,`document_type`,`document_number`,`revision`). Revisi dokumen (`POST /documents/{id}/revisions`) membuat baris baru dengan `revision + 1`, `previous_revision_document_id` menunjuk record lama, `verification_code` baru; record lama tidak diubah.

### jobs

- `id` BIGSERIAL PK, `type` ENUM(`DOCUMENT_RENDER`,`EMAIL_SEND`), `payload JSONB`, `status` ENUM(`PENDING`,`RUNNING`,`SUCCEEDED`,`FAILED`), `attempts` INT default 0, `max_attempts` INT default 5, `run_at` TIMESTAMPTZ, `locked_at` NULL, `locked_by` NULL, `last_error` NULL, `created_at`, `finished_at` NULL.
- INDEX (`status`,`run_at`).

### notifications

- `id`, `user_id`, `organization_id`, `type` ENUM(14 event notifikasi), `title`, `body`, `entity_type`, `entity_id`, `contract_id` NULL, `read_at` NULL, `created_at`; INDEX(`user_id`,`read_at`), (`user_id`,`organization_id`,`created_at`). Notifikasi + job `EMAIL_SEND` (`kind=notification`) dibuat dalam transaksi aksi terkait; email Resend opsional.

### tax_rule_sets

- `id`, `code` UNIQUE, `name`, `effective_from` DATE, `effective_to` DATE NULL, `ppn_rate_bp` INT, `ppn_dpp_factor_num` INT, `ppn_dpp_factor_den` INT, `pph_rates_bp JSONB`, `notes`, `source_url`, `created_at`, `updated_at`.
- CHECK `effective_to IS NULL OR effective_to > effective_from`; exclusion/validasi aplikasi untuk rentang tidak tumpang tindih.

### audit_events

- `id` BIGSERIAL PK, `occurred_at` TIMESTAMPTZ default now(), `organization_id` UUID, `actor_user_id` UUID NULL, `actor_org_id` UUID NULL, `actor_roles` TEXT[], `entity_type` TEXT, `entity_id` UUID/TEXT, `action` TEXT, `request_id` TEXT, `ip` INET NULL, `user_agent` TEXT NULL, `summary` TEXT, `metadata JSONB`.
- INDEX(`organization_id`,`occurred_at`), (`entity_type`,`entity_id`). Trigger menolak UPDATE/DELETE.

## 10. Invariant yang dijaga database/service

| Invariant | Mekanisme |
| --- | --- |
| Satu periode OPEN per kontrak | partial unique index |
| Satu pengukuran CONFIRMED per periode | partial unique index |
| Satu pengajuan aktif per kontrak+periode | partial unique index |
| Satu sertifikat per revisi pengajuan | unique `application_revision_id` |
| Satu release certificate per milestone | partial unique index |
| Nomor dokumen unik per kontrak | unique constraints + row lock sequence |
| Item SOV tidak berubah | tidak ada endpoint update setelah aktif; trigger opsional |
| Sertifikat & ledger immutable | hak akses aplikasi + trigger menolak UPDATE/DELETE |
| Audit immutable | trigger menolak UPDATE/DELETE |
| Alokasi ≤ net payable | validasi transaksi + row lock; tidak bisa CHECK lintas tabel |
| Retensi kumulatif ≤ cap | validasi transaksi + row lock kontrak |
| Saldo DP/retensi = Σ entri | query turunan; konsistensi transaksi |
| Idempotency | unique key + hash payload |
| Akses owner per proyek | syarat `projects.owner_org_id = active_org_id` DAN `project_owner_access(user_id, project_id)` (difilter service + test I-17) |
| Dokumen `READY` tidak ditimpa | tidak ada endpoint update konten/hash; revisi dokumen membuat baris `documents` baru (`revision + 1`) dengan `verification_code` baru |
| Satu event PHO/FHO aktif per jenis | partial unique (`contract_id`,`kind`) WHERE `status <> 'REJECTED'` |
| Satu kontrak per proyek (v1) | ditegakkan service (`PROJECT_ALREADY_HAS_CONTRACT`), bukan unique DB; skema mengizinkan 1—N |

## 11. Catatan RLS & tenant

- v1 tidak memakai Row-Level Security PostgreSQL; enforcement lewat service/helper scope + test IDOR. RLS dapat ditambahkan kemudian dengan `organization_id` di tabel terkait.
- Tabel yang dimiliki owner org diakses owner melalui filter `projects.owner_org_id = active_org_id` **dan** keberadaan `project_owner_access(user_id, project_id)`, serta hanya membaca artefak non-draft (lihat dokumen 06 §4.2). Kepemilikan owner org hanya disimpan di `projects.owner_org_id` (tidak diduplikasi di `contracts`).

## 12. Referensi

- PostgreSQL transaction isolation; Prisma documentation (transactions, migrations).
- Modern Treasury ledger guarantees; Stripe/PayPal idempotency.
- Domain docs 02–06 untuk definisi kolom yang diturunkan/turunan.
