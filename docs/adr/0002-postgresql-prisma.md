# ADR-0002 — PostgreSQL + Prisma (dengan SQL eksplisit untuk lock)

- Status: accepted
- Date: 2026-12-28
- Deciders: owner, implementation agent

## Context

Data model Situpay penuh invariant yang lebih mudah dijaga database:

- partial unique index (satu periode open, satu pengajuan aktif, satu pengukuran confirmed, satu release per milestone);
- row lock untuk approve/certify/allocate/close;
- constraint unik nomor dokumen;
- trigger append-only untuk sertifikat/audit/ledger;
- transaksi yang menggabungkan banyak tabel (sertifikat + ledger + dokumen + job + audit).

Kebutuhan tim: cepat dibangun solo, tervalidasi tipe TypeScript, migrasi dapat direview, dan mudah diuji dengan PostgreSQL nyata.

## Decision

- **PostgreSQL 16+** (Neon di produksi; Docker lokal/CI).
- **Prisma** untuk schema, migrasi (`prisma migrate`), dan data access.
- Transaksi interaktif Prisma untuk aksi kritis; `SELECT … FOR UPDATE`/`SKIP LOCKED` ditulis dengan SQL eksplisit via `$queryRaw`/`$executeRaw` bila perlu.
- Trigger/constraint yang tidak bisa diekspresikan Prisma ditambahkan lewat migrasi SQL manual yang tetap tercatat.
- Tidak ada abstraksi repository generik; service memakai Prisma secara langsung dengan helper scope tenant.

## Consequences

Positif:

- Type safety end-to-end dari schema ke service.
- Migrasi SQL dapat di-review; diff schema jelas.
- Prisma sudah tercantum di CV (bukti tambahan), ekosistem & dokumentasi luas.
- Query kompleks/lock tetap bisa ditulis SQL.

Negatif / risiko:

- Prisma tidak memodelkan partial index/trigger secara deklaratif → migrasi SQL manual dan test khusus.
- N+1 bila relasi tidak hati-hati; perlu `select`/`include` tepat.
- Raw SQL tidak dicek compiler → wajib test integrasi.

## Alternatif

- **Drizzle ORM**: ringan, SQL-like, type-safe; tetapi Prisma lebih umum di pasar Indonesia dan sudah ada di CV.
- **TypeORM**: lebih dekat ke NestJS, tetapi tipe & migration kurang ketat dibanding Prisma untuk kebutuhan ini.
- **SQL manual + zod**: paling eksplisit, tetapi biaya pengembangan & mapping lebih tinggi.

## Referensi

- [Prisma transactions](https://www.prisma.io/docs/orm/prisma-client/queries/transactions)
- [PostgreSQL transaction isolation](https://www.postgresql.org/docs/current/transaction-iso.html)
- [Data model](../12-data-model.md), [Architecture](../11-architecture.md).
