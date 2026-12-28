'use client';

import Link from 'next/link';
import { Box, Button, Container, Stack, Typography } from '@mui/material';
import { useMe } from '@/api/hooks/use-auth';
import { authenticatedHomeLabel, authenticatedHomePath } from '@/lib/session';
import { palette } from '@/theme/theme';

const facts = [
  {
    label: 'Selisih dari kumulatif sebelumnya',
    body: 'Nilai termin periode ini dihitung dari kumulatif tersertifikasi. Opname, klaim, dan sertifikat memakai angka yang sama.',
  },
  {
    label: 'Owner menetapkan angka per item',
    body: 'Owner Reviewer meninjau klaim di portalnya dan mengisi angka tersertifikasi tiap item. Sertifikat dan invoice terbit dari keputusan itu.',
  },
  {
    label: 'Dokumen terbit terkunci',
    body: 'Setiap dokumen menyimpan snapshot dengan SHA-256 dan kode verifikasi. Perbaikan dilakukan lewat revisi baru; dokumen lama tetap dapat diverifikasi.',
  },
];

const flow = [
  {
    step: '01',
    title: 'Kontrak, SOV, dan kebijakan',
    body: 'SOV berversi untuk harga satuan dan lump sum berbobot. Kebijakan DP, retensi, dan pajak dibekukan saat aktivasi; addendum melewati approval.',
  },
  {
    step: '02',
    title: 'Opname dan pengajuan',
    body: 'QS mengisi progres kumulatif, PM mengonfirmasi, lalu pengajuan pembayaran melewati approval PM dan Finance dengan four-eyes.',
  },
  {
    step: '03',
    title: 'Sertifikasi owner',
    body: 'Owner Reviewer menetapkan angka tersertifikasi tiap item di antara prev certified dan klaim.',
  },
  {
    step: '04',
    title: 'Sertifikat dan dokumen',
    body: 'Billing engine menghitung DP, retensi, PPN/PPh, dan net payable. Sertifikat, invoice, dan PDF terbit dengan QR verifikasi.',
  },
  {
    step: '05',
    title: 'Pembayaran, retensi, dan piutang',
    body: 'Pembayaran dialokasikan sebagian atau penuh, ledger DP dan retensi bersifat append-only, retensi dilepas lewat PHO/FHO, dan aging piutang mengikuti sertifikat yang belum lunas.',
  },
];

const evidence = [
  {
    value: '1,3 ms',
    label: 'p95 hitung 5.000 item SOV',
    note: '50 pengulangan engine murni di Apple M1',
  },
  {
    value: '187 ms',
    label: 'p99 baca API pada 50 koneksi × 60 detik',
    note: '42.132 request, 0 error (autocannon)',
  },
  {
    value: '120',
    label: 'uji integrasi lulus, 40 suite',
    note: 'PostgreSQL nyata, termasuk suite keamanan',
  },
  {
    value: '0',
    label: 'pelanggaran axe critical/serious',
    note: 'Rute utama desktop dan mobile',
  },
];

const REPO_URL = 'https://github.com/hiljaker/situpay';
const CASE_STUDY_URL = `${REPO_URL}/blob/main/docs/17-case-study.md`;
const PERF_DOC_URL = `${REPO_URL}/blob/main/docs/19-performance-report.md`;

export default function HomePage() {
  const meQuery = useMe();
  const homePath = meQuery.isSuccess
    ? authenticatedHomePath(meQuery.data.activeOrganization)
    : null;
  const isAuthPending = meQuery.isPending;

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
              Situpay menghitung tagihan termin kontraktor dari kontrak, opname, dan keputusan owner
              sampai sertifikat, retensi, dan piutang.
            </Typography>
            <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1.5} sx={{ flexWrap: 'wrap' }}>
              {isAuthPending ? (
                <Box sx={{ minHeight: 48, minWidth: 210 }} aria-hidden="true" />
              ) : homePath ? (
                <Button component={Link} href={homePath} variant="contained" size="large">
                  {authenticatedHomeLabel(homePath)}
                </Button>
              ) : (
                <>
                  <Button component={Link} href="/register" variant="contained" size="large">
                    Buat akun kontraktor
                  </Button>
                  <Button component={Link} href="/login" variant="outlined" size="large">
                    Masuk ke aplikasi
                  </Button>
                </>
              )}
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
              Semua data demo sintetis. Daftar akun ada di{' '}
              <a
                href={`${REPO_URL}#data-demo-sintetis`}
                target="_blank"
                rel="noreferrer"
                style={{ color: 'var(--oxide)', fontWeight: 600 }}
              >
                README repositori
              </a>
              .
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
              alt="Ilustrasi tupai Situpay"
              sx={{
                width: '100%',
                maxWidth: 280,
                display: 'block',
                mx: 'auto',
              }}
            />
            <Typography
              variant="body2"
              sx={{ color: 'text.secondary', textAlign: 'center', mt: 2 }}
            >
              Tupai menyimpan untuk musim berikutnya. Retensi ditahan untuk masa pemeliharaan.
            </Typography>
            <Typography
              variant="caption"
              color="text.secondary"
              component="p"
              sx={{ textAlign: 'center', mt: 0.5 }}
            >
              Ilustrasi tupai:{' '}
              <a
                href="https://github.com/twitter/twemoji"
                target="_blank"
                rel="noreferrer"
                style={{ color: 'inherit', textDecoration: 'underline' }}
              >
                Twemoji
              </a>{' '}
              (CC-BY 4.0)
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
          Alur dari opname sampai piutang
        </Typography>
        <Typography color="text.secondary" sx={{ mb: 3, maxWidth: 720 }}>
          Sistem mencatat kontrak, pengukuran, dan keputusan. Billing engine menghitung tagihan dari
          data itu.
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
                sx={{ gridColumn: { xs: '2', sm: 'auto' }, minWidth: 0 }}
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
            spacing={1.5}
            sx={{ justifyContent: 'space-between', alignItems: { sm: 'baseline' }, mb: 2.5 }}
          >
            <Box>
              <Typography variant="h2" component="h2" sx={{ mb: 0.5 }}>
                Hasil pengukuran
              </Typography>
              <Typography color="text.secondary">
                Diukur 28 Desember 2026 di Apple M1, Node 24, dan PostgreSQL 16.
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
              Baca laporan performa
            </Button>
          </Stack>
          <Box
            sx={{
              display: 'grid',
              gridTemplateColumns: { xs: '1fr', sm: '1fr 1fr', md: 'repeat(4, 1fr)' },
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
            Metodologi, batasan, dan hasil lengkap ada di laporan performa dan{' '}
            <a
              href={CASE_STUDY_URL}
              target="_blank"
              rel="noreferrer"
              style={{ color: 'var(--oxide)', fontWeight: 600 }}
            >
              case study
            </a>
            . Proyek ini portofolio teknis dengan data sintetis; bukan produk komersial atau nasihat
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
              Situpay · Construction progress billing & financial operations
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
                href={homePath ?? '/login'}
                style={{ color: palette.ink, fontSize: '0.875rem', fontWeight: 600 }}
              >
                {homePath ? authenticatedHomeLabel(homePath) : 'Masuk'}
              </Link>
            </Stack>
          </Stack>
        </Container>
      </Box>
    </Box>
  );
}
