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
            <Typography variant="body1" sx={{ color: 'text.secondary', maxWidth: 560, mb: 3.5 }}>
              Situpay menghitung tagihan termin kontraktor utama dari kontrak, opname, dan keputusan
              owner — sampai sertifikat, retensi, dan piutang. Bukan payment gateway, bukan general
              ledger.
            </Typography>
            <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1.5}>
              <Button component={Link} href="/register" variant="contained" size="large">
                Buat akun kontraktor
              </Button>
              <Button component={Link} href="/login" variant="outlined" size="large">
                Masuk
              </Button>
            </Stack>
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
    </Box>
  );
}
