# DESIGN — Situpay

> Status: v0.1 (Sprint 1, 2026-12-28)
> Arah visual: **"The Site Ledger"** — buku besar lapangan yang tenang, presisi, dan sedikit kasar di tepi.
> Prinsip: angka adalah bintang; dekorasi tidak boleh bersaing dengan angka.

## 1. Identitas

- **Nama:** Situpay, ditulis utuh, tanpa singkatan.
- **Tagline:** *"Setiap termin punya jejak."*
- **Kategori yang dikomunikasikan:** construction progress billing & financial operations untuk kontraktor utama.
- **Maskot:** **Tupi**, tupai penjaga retensi. Tupai menimbun untuk musim berikutnya; retensi ditahan untuk masa pemeliharaan. Tupi muncul **fungsional**: empty state, onboarding, halaman verifikasi dokumen, 404, dan landing — bukan di tabel angka atau form padat.
- **Voice:** Bahasa Indonesia langsung, praktis, sedikit kering. Sebut benda nyata: opname, retensi, sertifikat, termin. Hindari "solusi inovatif", "seamless", "unlock", dan superlatif tanpa bukti.

## 2. Arena visual

"The Site Ledger" menggabungkan dua referensi:

1. **Lembar ledger** — kertas hangat, garis hairline, angka tabular, kolom rapi, cap tinta.
2. **Papan lapangan** — tag warna kontraktor (oxide, amber, moss) dipakai hemat sebagai status dan aksi, bukan dekorasi.

Yang **tidak** dipakai: gradient biru-ungu/cyan/pink, glow, glassmorphism, sudut pil seragam di semua elemen, shadow besar di semua kartu, background grid/blueprint, ikon sparkle/robot, badge kapsul "AI/Beta/New", testimoni atau statistik karangan.

## 3. Token warna

| Token | Nilai | Pemakaian |
| --- | --- | --- |
| `canvas` | `#F3EFE4` | Latar halaman (kertas ledger) |
| `surface` | `#FFFDF8` | Panel, kartu, tabel |
| `ink` | `#17181A` | Teks utama, garis tegas, masthead |
| `ink-muted` | `#5F5D56` | Teks sekunder, label |
| `hairline` | `#D8D2C2` | Border panel, pemisah baris |
| `oxide` | `#B23A2A` | Aksi utama, tautan penting, peringatan keras |
| `oxide-soft` | `#F4DDD6` | Latar state error/terlambat |
| `amber` | `#C98A12` | State menunggu / pending / stale |
| `amber-soft` | `#F6EACB` | Latar state pending |
| `moss` | `#2F6B4F` | State verified / paid / sukses |
| `moss-soft` | `#DDEBE2` | Latar state sukses |
| `slate` | `#3C4A57` | Info netral / tautan sekunder |
| `slate-soft` | `#E2E8ED` | Latar info netral |

Aturan kontras: teks utama `ink` di atas `canvas`/`surface`; teks di atas `ink` memakai `canvas`; `oxide`, `amber` gelap, dan `moss` hanya untuk teks/ikon di atas latar terang atau latar `*-soft` (tidak untuk teks putih kecil di atas warna aksen kecuali ukuran ≥ 18px bold). Semua status selalu punya label teks, bukan warna saja.

## 4. Tipografi

- **UI & display:** `IBM Plex Sans` (self-hosted via `@fontsource-variable/ibm-plex-sans`) — lebih formal dan netral untuk dokumen finansial.
- **Angka, kode, nomor dokumen, nominal:** `IBM Plex Mono` (self-hosted via `@fontsource/ibm-plex-mono`).
- Base 16px; skala: display 44/40, h1 32/28, h2 24/22, h3 20/18, body 16/24, small 14/20, micro 12/16.
- Nominal uang: `font-variant-numeric: tabular-nums`, rata kanan, tidak pernah dipotong dengan elipsis.
- Heading memakai letter-spacing `-0.02em`; label kecil memakai uppercase 11–12px dengan tracking `0.04em` hanya untuk kolom tabel, bukan eyebrow dekoratif.

## 5. Bentuk, border, shadow

- Panel: radius `10px`, border `1px solid hairline`, tanpa shadow.
- Kontrol (input, tombol): radius `6px`, tinggi minimum 40px; tombol utama `ink` atau `oxide` solid dengan teks kontras.
- Badge/status: radius `4px`, teks 12px, border hairline senada, latar `*-soft`.
- Dialog/modal: radius `12px`, shadow `0 18px 48px rgba(23,24,26,0.18)` satu-satunya tempat shadow besar.
- Fokus keyboard: outline `2px solid oxide`, offset `2px`; tidak pernah `outline: none` tanpa pengganti.
- Target sentuh mobile ≥ 44px.

## 6. Layout

- **Publik:** masthead atas dengan wordmark `SITUPAY.` (huruf kapital mono-tegas), navigasi minimal (Masuk, Buat akun), konten satu kolom lebar maksimal 1120px.
- **Kontraktor:** top bar dengan wordmark, pemilih organisasi, nama pengguna, keluar; navigasi utama horizontal (Dasbor, Proyek, Approval, Pengaturan) + rail proyek saat detail proyek dibangun. Konten memakai grid 12 kolom, padding 24–32px desktop, 16px mobile.
- **Owner:** top bar terpisah dengan label "Portal Owner", tanpa menu internal kontraktor; navigasi (Proyek, Persetujuan, Dokumen).
- Halaman kosong selalu menjelaskan langkah berikutnya dengan satu aksi jelas, ditemani Tupi.

## 7. Komponen inti (rencana implementasi)

1. `AppShell` — top bar, org switcher, navigasi per role.
2. `MoneyText` — format `id-ID`, tabular, rata kanan, dukung nilai negatif dengan warna oxide + tanda minus.
3. `StatusBadge` — mapping status → warna + label teks.
4. `DataTable` — header sticky, baris hairline, angka rata kanan, horizontal scroll di mobile.
5. `EmptyState` — ilustrasi Tupi kecil + penjelasan + CTA.
6. `FormField` — label, helper, error terkait field, `aria-describedby`.
7. `ConfirmDialog` — konfirmasi aksi ireversibel (tutup periode, void, reversal).
8. `DocumentStatus` — `PENDING`/`READY`/`FAILED` dengan aksi muat ulang.

## 8. Aksesibilitas

Target WCAG 2.1 AA: kontras ≥ 4.5:1 untuk teks normal, 3:1 untuk teks besar & komponen UI; semua kontrol dapat dioperasikan keyboard; `focus-visible` terlihat; error diumumkan lewat `aria-live`; status tidak hanya lewat warna; `prefers-reduced-motion` dihormati (durasi 0).

## 9. Aset gambar & maskot

- Maskot Tupi memakai ilustrasi tupai Twemoji (CC-BY 4.0, atribusi di `web/public/images/CREDITS.md`) yang disimpan di `web/public/images/tupi-mascot.svg`; tidak memakai aset berlisensi tidak jelas.
- Gaya: gambar vektor/flat 2–3 warna dari palet (`ink`, `oxide`, `canvas`, aksen `amber`/`moss`), garis tegas, bentuk sederhana, ekspresi tupai yang tenang dan teliti (bukan maskot hiperaktif).
- Landing page memakai satu ilustrasi utama yang menjelaskan alur (tupai menata koin/retensi di rak ledger), bukan kumpulan kartu fitur generik.
- Setiap gambar wajib punya `alt` yang menjelaskan fungsinya; dekoratif memakai `alt=""`.

## 10. Copy microcopy

- Tombol: kata kerja + objek (`Buat akun kontraktor`, `Masuk`, `Undang owner`, `Terbitkan sertifikat`).
- Error: apa yang salah + field + langkah berikutnya (`Email sudah terdaftar. Masuk atau gunakan email lain.`).
- Empty state: fakta + aksi (`Belum ada proyek. Buat proyek pertama untuk mulai mencatat termin.`).
- Tidak ada `Oops! Something went wrong`; selalu sebut konteks.
- Tidak ada klaim/testimoni/statistik tanpa sumber nyata.
