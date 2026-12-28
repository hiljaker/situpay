'use client';

import Link from 'next/link';
import { Box, Button, Container, Stack, Typography } from '@mui/material';
import { palette } from '@/theme/theme';

const facts = [
  {
    label: 'Kumulatif, bukan tebak ulang',
    body: 'Nilai termin periode ini selalu selisih dari kumulatif tersertifikasi sebelumnya. Opname, klaim, dan sertifikat memakai angka yang sama.',
  },
  {
    label: 'Owner menyertifikasi, bukan tanda tangan di PDF',
    body: 'Owner Reviewer menetapkan angka per item di portalnya sendiri. Sertifikat dan invoice terbit otomatis dari keputusan itu.',
  },
  {
    label: 'Dokumen terbit tidak berubah diam-diam',
    body: 'Setiap dokumen adalah snapshot dengan SHA-256 dan kode verifikasi. Koreksi lewat revisi dan adjustment, bukan edit.',
  },
];

const flow = [
  {
    step: '01',
    title: 'Kontrak, SOV & kebijakan',
    body: 'SOV berversi (harga satuan dan lump sum berbobot), kebijakan DP/retensi/pajak dibekukan saat aktivasi, addendum lewat approval.',
  },
  {
    step: '02',
    title: 'Opname & pengajuan',
    body: 'QS mengisi progres kumulatif, PM mengonfirmasi, lalu pengajuan pembayaran melewati approval internal PM → Finance dengan four-eyes.',
  },
  {
    step: '03',
    title: 'Sertifikasi owner',
    body: 'Owner Reviewer meninjau klaim dari portal terpisah dan menetapkan angka tersertifikasi per item di antara batas prev certified dan klaim.',
  },
  {
    step: '04',
    title: 'Sertifikat & dokumen immutable',
    body: 'Billing engine menghitung DP, retensi, PPN/PPh, dan net payable; sertifikat, invoice, dan snapshot PDF terbit dengan QR verifikasi publik.',
  },
  {
    step: '05',
    title: 'Pembayaran, retensi & piutang',
    body: 'Alokasi pembayaran parsial, ledger DP dan retensi append-only, pelepasan retensi lewat PHO/FHO, aging piutang, dan tutup kontrak.',
  },
];

const evidence = [
  {
    value: '1,3 ms',
    label: 'p95 hitung 5.000 item SOV',
    note: 'Benchmark engine murni, 50 run di Apple M1',
  },
  {
    value: '187 ms',
    label: 'p99 baca API pada 50 koneksi × 60 detik',
    note: '42.132 request, 0 error/timeout (autocannon)',
  },
  {
    value: '120',
    label: 'test integrasi lulus (40 suite)',
    note: 'PostgreSQL nyata, termasuk suite keamanan & konkurensi',
  },
  {
    value: '0',
    label: 'pelanggaran axe critical/serious',
    note: 'Rute utama desktop & mobile (WCAG 2 A/AA)',
  },
];

const REPO_URL = 'https://github.com/hiljaker/situpay';
const CASE_STUDY_URL = `${REPO_URL}/blob/main/docs/17-case-study.md`;
const PERF_DOC_URL = `${REPO_URL}/blob/main/docs/19-performance-report.md`;

export default function HomePage() {
  return (
    <Box>
      <Container maxWidth="lg" sx={{ pt: { xs: 6, md: 10 }, pb: { xs: 6, md: 8 } }}>
        <Box
          sx={{
            display: 'grid',
            gridTemplateColumns: { xs: '1fr', md: '1.15fr 0.85fr' },
            gap: { xs: 4, md: 6 },
            alignItems: 'center',
          }}
        >
          <Box>
            <Typography
              component="p"
              sx={{
                fontFamily: 'var(--font-mono)',
                fontSize: '0.75rem',
                letterSpacing: '0.08em',
                color: palette.oxide,
                m: 0,
                mb: 2,
              }}
            >
              CONSTRUCTION PROGRESS BILLING
            </Typography>
            <Typography variant="h1" component="h1" sx={{ mb: 2.5 }}>
              Setiap termin punya jejak.
            </Typography>
            <Typography variant="body1" sx={{ color: 'text.secondary', maxWidth: 600, mb: 3.5 }}>
              Situpay menghitung tagihan termin kontraktor utama dari kontrak, opname, dan keputusan
              owner — sampai sertifikat, retensi, dan piutang. Bukan payment gateway, bukan general
              ledger.
            </Typography>
            <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1.5} sx={{ flexWrap: 'wrap' }}>
              <Button component={Link} href="/register" variant="contained" size="large">
                Buat akun kontraktor
              </Button>
              <Button component={Link} href="/login" variant="outlined" size="large">
                Masuk ke aplikasi
              </Button>
              <Button
                component="a"
                href={REPO_URL}
                target="_blank"
                rel="noreferrer"
                variant="text"
                size="large"
                sx={{ color: palette.ink }}
              >
                Lihat kode sumber
              </Button>
            </Stack>
            <Typography variant="caption" color="text.secondary" component="p" sx={{ mt: 2 }}>
              Data demo sintetis tersedia di{' '}
              <a
                href={`${REPO_URL}#data-demo-sintetis`}
                target="_blank"
                rel="noreferrer"
                style={{ color: 'var(--oxide)', fontWeight: 600 }}
              >
                README repositori
              </a>
              . Tidak ada data pelanggan nyata.
            </Typography>
          </Box>

          <Box
            sx={{
              border: `1px solid ${palette.hairline}`,
              borderRadius: '10px',
              bgcolor: palette.surface,
              p: { xs: 2, md: 3 },
            }}
          >
            <Box
              component="img"
              src="/images/tupi-mascot.svg"
              alt="Tupi si tupai menata koin retensi di samping buku besar termin"
              sx={{
                width: '100%',
                maxWidth: 360,
                display: 'block',
                mx: 'auto',
                borderRadius: '6px',
              }}
            />
            <Typography
              variant="body2"
              sx={{ color: 'text.secondary', textAlign: 'center', mt: 2, fontStyle: 'italic' }}
            >
              Tupi menimbun untuk musim berikutnya. Retensi juga.
            </Typography>
          </Box>
        </Box>
      </Container>

      <Box sx={{ borderTop: `1px solid ${palette.hairline}`, bgcolor: palette.surface }}>
        <Container maxWidth="lg" sx={{ py: { xs: 5, md: 7 } }}>
          <Box
            sx={{
              display: 'grid',
              gridTemplateColumns: { xs: '1fr', md: 'repeat(3, 1fr)' },
              gap: 3,
            }}
          >
            {facts.map((fact, index) => (
              <Box key={fact.label} sx={{ borderTop: `2px solid ${palette.ink}`, pt: 2 }}>
                <Typography
                  sx={{
                    fontFamily: 'var(--font-mono)',
                    fontSize: '0.75rem',
                    color: palette.inkMuted,
                    mb: 1,
                  }}
                >
                  0{index + 1}
                </Typography>
                <Typography variant="h3" component="h2" sx={{ mb: 1 }}>
                  {fact.label}
                </Typography>
                <Typography variant="body2" sx={{ color: 'text.secondary' }}>
                  {fact.body}
                </Typography>
              </Box>
            ))}
          </Box>
        </Container>
      </Box>

      <Container maxWidth="lg" sx={{ py: { xs: 6, md: 8 } }}>
        <Typography variant="h2" component="h2" sx={{ mb: 0.75 }}>
          Satu alur dari opname sampai piutang
        </Typography>
        <Typography color="text.secondary" sx={{ mb: 3, maxWidth: 720 }}>
          Yang dicatat sistem adalah fakta kontrak, pengukuran, dan keputusan. Angka tagihan
          dihitung ulang secara deterministik dari fakta tersebut.
        </Typography>
        <Box component="ol" sx={{ listStyle: 'none', p: 0, m: 0 }}>
          {flow.map((item) => (
            <Box
              component="li"
              key={item.step}
              sx={{
                display: 'grid',
                gridTemplateColumns: { xs: '48px 1fr', sm: '64px 240px 1fr' },
                columnGap: 2,
                rowGap: 0.5,
                alignItems: 'baseline',
                py: 2,
                borderTop: `1px solid ${palette.hairline}`,
                ...(item.step === '05' ? { borderBottom: `1px solid ${palette.hairline}` } : {}),
              }}
            >
              <Typography
                component="span"
                sx={{ fontFamily: 'var(--font-mono)', color: palette.oxide, fontSize: '0.875rem' }}
              >
                {item.step}
              </Typography>
              <Typography
                variant="h3"
                component="h3"
                sx={{ fontSize: { xs: '1.05rem', md: '1.125rem' } }}
              >
                {item.title}
              </Typography>
              <Typography
                variant="body2"
                color="text.secondary"
                sx={{ gridColumn: { xs: '2', sm: 'auto' } }}
              >
                {item.body}
              </Typography>
            </Box>
          ))}
        </Box>
      </Container>

      <Box sx={{ borderTop: `1px solid ${palette.hairline}`, bgcolor: palette.surface }}>
        <Container maxWidth="lg" sx={{ py: { xs: 5, md: 7 } }}>
          <Stack
            direction={{ xs: 'column', sm: 'row' }}
            spacing={1}
            sx={{ justifyContent: 'space-between', alignItems: { sm: 'baseline' }, mb: 2.5 }}
          >
            <Box>
              <Typography variant="h2" component="h2" sx={{ mb: 0.5 }}>
                Yang sudah diukur
              </Typography>
              <Typography color="text.secondary">
                Angka di bawah berasal dari pengukuran lokal 28 Desember 2026 (Apple M1, Node 24,
                PostgreSQL 16) — bukan estimasi.
              </Typography>
            </Box>
            <Button
              component="a"
              href={PERF_DOC_URL}
              target="_blank"
              rel="noreferrer"
              variant="outlined"
              size="small"
            >
              Laporan performa & keamanan
            </Button>
          </Stack>
          <Box
            sx={{
              display: 'grid',
              gridTemplateColumns: { xs: '1fr 1fr', md: 'repeat(4, 1fr)' },
              gap: 2,
            }}
          >
            {evidence.map((item) => (
              <Box
                key={item.label}
                sx={{ p: 2, border: `1px solid ${palette.hairline}`, borderRadius: '6px' }}
              >
                <Typography
                  component="p"
                  sx={{
                    fontFamily: 'var(--font-mono)',
                    fontSize: '1.5rem',
                    fontWeight: 600,
                    color: palette.ink,
                    m: 0,
                    mb: 0.5,
                  }}
                >
                  {item.value}
                </Typography>
                <Typography variant="body2" sx={{ fontWeight: 600, mb: 0.5 }}>
                  {item.label}
                </Typography>
                <Typography variant="caption" color="text.secondary">
                  {item.note}
                </Typography>
              </Box>
            ))}
          </Box>
          <Typography variant="body2" color="text.secondary" sx={{ mt: 2.5 }}>
            Detail metodologi, batasan, dan hasil lengkap ada di{' '}
            <a
              href={CASE_STUDY_URL}
              target="_blank"
              rel="noreferrer"
              style={{ color: 'var(--oxide)', fontWeight: 600 }}
            >
              case study
            </a>
            . Proyek ini portofolio teknis dengan data sintetis, bukan produk komersial atau nasihat
            pajak/hukum.
          </Typography>
        </Container>
      </Box>

      <Box component="footer" sx={{ borderTop: `1px solid ${palette.hairline}` }}>
        <Container maxWidth="lg" sx={{ py: 3 }}>
          <Stack
            direction={{ xs: 'column', sm: 'row' }}
            spacing={1.5}
            sx={{ justifyContent: 'space-between', alignItems: { sm: 'center' } }}
          >
            <Typography variant="body2" color="text.secondary">
              Situpay — construction progress billing & financial operations.
            </Typography>
            <Stack direction="row" spacing={2}>
              <a
                href={REPO_URL}
                target="_blank"
                rel="noreferrer"
                style={{ color: palette.ink, fontSize: '0.875rem', fontWeight: 600 }}
              >
                GitHub
              </a>
              <a
                href={CASE_STUDY_URL}
                target="_blank"
                rel="noreferrer"
                style={{ color: palette.ink, fontSize: '0.875rem', fontWeight: 600 }}
              >
                Case study
              </a>
              <Link
                href="/login"
                style={{ color: palette.ink, fontSize: '0.875rem', fontWeight: 600 }}
              >
                Masuk
              </Link>
            </Stack>
          </Stack>
        </Container>
      </Box>
    </Box>
  );
}
