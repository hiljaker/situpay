# ADR-0001 — NestJS modular monolith + worker (TypeScript)

- Status: accepted
- Date: 2026-12-28
- Deciders: owner, implementation agent

## Context

Situpay butuh backend yang:

- kuat untuk transaksi finansial, row lock, dan invariant;
- dapat diuji sebagai domain murni (billing engine) tanpa I/O;
- menutup celah bukti **NestJS** di CV (headline mencantumkan NestJS, dua proyek sebelumnya hanya Go);
- berbagi tipe/kontrak dengan frontend TypeScript;
- cukup sederhana untuk proyek solo, tetapi menunjukkan backend production-grade (auth, RBAC, idempotency, worker, object storage).

## Decision

- Runtime Node.js 24 LTS; bahasa TypeScript strict.
- **NestJS** sebagai framework HTTP (modular monolith, satu codebase).
- **Worker** sebagai entrypoint NestJS standalone terpisah dari API (image/build sama), memproses tabel `jobs` PostgreSQL.
- **Engine billing/policy adalah paket TypeScript murni** (`src/domain/*`) tanpa import NestJS/Prisma, agar deterministik dan mudah diuji.
- Tidak ada microservices, tidak ada Redis/RabbitMQ di v1; job queue memakai PostgreSQL (`FOR UPDATE SKIP LOCKED`).

## Consequences

Positif:

- Satu bahasa (TypeScript) untuk API, worker, web, dan test domain.
- DI, module, guard, pipe, exception filter NestJS mempercepat implementasi pola yang sudah matang.
- Menutup celah CV tanpa membangun ulang backend di Go untuk ketiga kalinya.
- Domain murni menjaga correctness & testability.

Negatif / risiko:

- Pola (auth, idempotency, RBAC, outbox) dibangun ulang di stack baru (tidak bisa menyalin kode Go).
- Runtime single-thread Node; pekerjaan CPU berat (PDF) dipisah ke worker.
- Disiplin boundary module manual; rawan "fat service" bila tidak dijaga.
- Ekosistem job queue DB kurang kaya dibanding broker khusus.

## Alternatif

- **Go + Gin + pgx/sqlc**: sudah terbukti di FORSETTI & PayManeSayMane, tetapi tidak menambah bukti NestJS dan terasa sebagai pengulangan.
- **Fastify/Express polos**: lebih ringan, tetapi tidak memberi struktur modul/DI yang membantu proyek besar seperti ini.
- **Microservices (billing, documents, portal)**: terlalu mahal operasional untuk solo; batas domain sudah bisa dijaga di monolith modular.
- **BullMQ + Redis**: lebih kaya fitur, tetapi menambah layanan; tabel `jobs` cukup untuk skala portofolio.

## Referensi

- [NestJS docs](https://docs.nestjs.com/)
- [Architecture](../11-architecture.md), [SRS](../10-srs.md), [Decision log](../07-decision-log.md) D-20.
