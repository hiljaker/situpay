# ADR-0012 — Testing stack dan quality gates

- Status: accepted
- Date: 2026-12-28
- Deciders: owner, implementation agent

## Context

Proyek ini menjanjikan correctness finansial, auditability, dan bukti engineering yang kuat. Test harus:

- menguji engine murni secara mendalam (golden + properti);
- menguji transaksi/konkurensi nyata terhadap PostgreSQL;
- menguji alur lintas module dan lintas browser;
- menjaga keamanan & kualitas kontrak API;
- cukup cepat untuk dijalankan lokal & CI.

## Decision

- **API unit/integration**: Jest + `@nestjs/testing` + Supertest; PostgreSQL test nyata (Docker/Testcontainers) untuk integration & E2E; `fast-check` untuk properti engine.
- **Web**: Vitest + React Testing Library untuk komponen/form; Playwright + axe untuk E2E browser & aksesibilitas.
- **Kontrak API**: `api/openapi.yaml` di-lint & dicakup terhadap implementasi; tipe web digenerate.
- **Security**: gitleaks, `npm audit`/OSV scanner, test IDOR lintas tenant, CSRF/Origin, rate limit.
- **Performace**: benchmark engine (Jest bench/script), load test k6 (atau autocannon) terhadap environment seeded; laporan hasil nyata, bukan target.
- **CI**: GitHub Actions — format/typecheck, lint, unit, integration (Postgres service), build, web test, OpenAPI lint, security scan, E2E API; browser E2E & load test dijadwalkan/dijalankan sebelum rilis.
- **Coverage**: domain ≥ 90% branch, service ≥ 75% line; coverage bukan tujuan utama—setiap rule ID harus punya test/acceptance.
- **Bukti**: `15-acceptance.md` & `17-case-study.md` hanya diisi setelah perintah dijalankan; tanggal, commit, environment, angka aktual dicatat.

## Consequences

Positif:

- Engine & invariant teruji tanpa ketergantungan infrastruktur; bug domain cepat ditemukan.
- Konkurensi & idempotency diuji nyata (bukan mock), sesuai janji produk.
- Regression UI/aksesibilitas tertangkap Playwright/axe.

Negatif / risiko:

- Integration/E2E dengan PostgreSQL lebih lambat & butuh Docker di CI.
- Property-based test bisa flaky bila generator kurang tepat; seed & shrinking perlu diatur.
- Menulis test untuk banyak state machine memakan waktu—harus diimbangi prioritas MoSCoW.

## Alternatif

- **Hanya unit test + mock DB**: cepat, tetapi tidak membuktikan lock/unique/trigger bekerja.
- **Cypress**: populer, tetapi Playwright sudah dipakai di proyek sebelumnya & dikuasai.
- **Bun test**: cepat, tetapi kompatibilitas NestJS/Prisma & ekosistem belum tentu stabil.

## Referensi

- [Test strategy](../14-test-strategy.md), [Acceptance](../15-acceptance.md), [SRS §9](../10-srs.md).
- fast-check, Playwright, axe-core, k6, OWASP ASVS.
