# ADR-0010 — Frontend: Next.js App Router + MUI + TanStack Query + RHF/Zod

- Status: accepted
- Date: 2026-12-28
- Deciders: owner, implementation agent

## Context

- Frontend harus menampilkan angka finansial presisi, tabel kumulatif yang padat, form kompleks (SOV, pengukuran, review sertifikasi), dan dashboard antrean.
- Dua proyek sebelumnya memakai Next.js App Router + TypeScript strict + MUI + TanStack Query + RHF/Zod, dan CV menonjolkan stack React/Next.js/MUI/TanStack Query/RHF/Zod/Syncfusion.
- API NestJS menyediakan OpenAPI; tipe harus sinkron agar tidak ada duplikasi manual.
- Perlu portal owner dan halaman publik verifikasi.

## Decision

- **Next.js 16 App Router**, React 19, TypeScript strict.
- **MUI 9** dengan custom theme sesuai `DESIGN.md` (bukan default MUI blue/Roboto).
- **TanStack Query 5** untuk state server; tidak ada Redux/Zustand untuk state server.
- **React Hook Form + Zod** untuk form; skema Zod selaras kontrak API.
- **Tipe & client API digenerate dari OpenAPI** (`api/openapi.yaml`); tidak ada tipe request/response manual yang duplikat.
- Route group: `(public)`, `(contractor)`, `(owner)` dengan layout terpisah; data owner tidak pernah memuat menu internal.
- Format angka `id-ID`, nominal rata kanan `tabular-nums`; engine tidak dihitung di client. Satu-satunya alat bantu adalah kalkulator denda yang ditandai jelas sebagai estimasi dengan rumus ditampilkan; angka final denda tetap adjustment yang disubmit dan divalidasi engine (engine tidak menghitung denda otomatis).
- Aksesibilitas target WCAG 2.1 AA; axe diuji di Playwright.
- PWA/offline dan dark mode **tidak** termasuk v1 (berbeda dari PayManeSayMane) untuk menjaga fokus.

## Consequences

Positif:

- Konsistensi stack dengan CV & proyek sebelumnya; velocity tinggi.
- Tipe generated mengurangi bug integrasi API.
- TanStack Query cocok dengan banyak data server & invalidasi setelah mutasi.

Negatif / risiko:

- MUI menambah ukuran bundle; perlu import selektif & code splitting.
- TanStack Query + Next.js App Router perlu perhatian hidrasi (server fetch + client cache).
- Desain bisa terlihat "default MUI" bila theme/tokens tidak disiplin → `DESIGN.md` wajib.

## Alternatif

- **Remix/React Router**: bagus untuk form & progressive enhancement, tetapi ekosistem MUI/TanStack yang sudah dikuasai berkurang.
- **Tailwind + shadcn/ui**: ringan & fleksibel, tetapi menambah stack UI baru dan tidak menunjukkan bukti MUI di CV.
- **Redux/Zustand**: tidak perlu untuk state server; menambah boilerplate.

## Referensi

- [PRD §4](../09-prd.md), [SRS §7](../10-srs.md), [Architecture §8](../11-architecture.md).
- Proyek pembanding: FORSETTI ADR-0011, PayManeSayMane ADR frontend.
