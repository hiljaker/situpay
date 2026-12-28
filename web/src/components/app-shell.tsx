'use client';

import type { ReactNode } from 'react';
import Link from 'next/link';
import { AppBar, Box, Button, Container, Stack, Toolbar } from '@mui/material';
import { palette } from '@/theme/theme';

type ShellVariant = 'public' | 'contractor' | 'owner';

const navByVariant: Record<ShellVariant, { href: string; label: string }[]> = {
  public: [],
  contractor: [
    { href: '/dashboard', label: 'Dasbor' },
    { href: '/approvals', label: 'Approval' },
    { href: '/settings/users', label: 'Pengguna' },
    { href: '/settings/policy-presets', label: 'Preset Kebijakan' },
    { href: '/settings/tax-rule-sets', label: 'Pajak' },
  ],
  owner: [
    { href: '/portal', label: 'Proyek' },
    { href: '/portal#persetujuan', label: 'Persetujuan' },
  ],
};

function Wordmark() {
  return (
    <Box
      component={Link}
      href="/"
      sx={{
        textDecoration: 'none',
        fontFamily: 'var(--font-mono)',
        fontWeight: 500,
        letterSpacing: '0.04em',
        fontSize: '1rem',
        color: palette.ink,
      }}
    >
      SITUPAY<span style={{ color: palette.oxide }}>.</span>
    </Box>
  );
}

export function AppShell({ variant, children }: { variant: ShellVariant; children: ReactNode }) {
  const nav = navByVariant[variant];

  return (
    <Box
      sx={{
        minHeight: '100vh',
        display: 'flex',
        flexDirection: 'column',
        bgcolor: 'background.default',
      }}
    >
      <AppBar
        position="static"
        elevation={0}
        sx={{
          bgcolor: 'background.paper',
          color: 'text.primary',
          borderBottom: `1px solid ${palette.hairline}`,
        }}
      >
        <Container maxWidth="lg">
          <Toolbar disableGutters sx={{ gap: 3, minHeight: 60 }}>
            <Wordmark />
            {variant === 'owner' ? (
              <Box
                component="span"
                sx={{
                  fontFamily: 'var(--font-mono)',
                  fontSize: '0.6875rem',
                  letterSpacing: '0.06em',
                  px: 1,
                  py: 0.25,
                  borderRadius: '4px',
                  bgcolor: palette.slateSoft,
                  color: palette.slate,
                }}
              >
                PORTAL OWNER
              </Box>
            ) : null}
            {nav.length > 0 ? (
              <Stack direction="row" spacing={0.5} sx={{ flex: 1 }}>
                {nav.map((item) => (
                  <Button
                    key={item.href}
                    component={Link}
                    href={item.href}
                    size="small"
                    sx={{ color: palette.ink, fontWeight: 500 }}
                  >
                    {item.label}
                  </Button>
                ))}
              </Stack>
            ) : (
              <Box sx={{ flex: 1 }} />
            )}
            {variant === 'public' ? (
              <Stack direction="row" spacing={1}>
                <Button
                  component={Link}
                  href="/login"
                  variant="text"
                  size="small"
                  sx={{ color: palette.ink }}
                >
                  Masuk
                </Button>
                <Button component={Link} href="/register" variant="contained" size="small">
                  Buat akun kontraktor
                </Button>
              </Stack>
            ) : null}
          </Toolbar>
        </Container>
      </AppBar>
      <Box component="main" sx={{ flex: 1 }}>
        {children}
      </Box>
    </Box>
  );
}
