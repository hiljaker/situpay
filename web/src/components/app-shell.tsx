'use client';

import type { ReactNode } from 'react';
import Link from 'next/link';
import { AppBar, Badge, Box, Button, Container, Stack, Toolbar } from '@mui/material';
import { useMe } from '@/api/hooks/use-auth';
import { useNotifications } from '@/api/hooks/use-notifications';
import { authenticatedHomeLabel, authenticatedHomePath } from '@/lib/session';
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

function NotificationBell({ href }: { href: string }) {
  const meQuery = useMe();
  const notificationsQuery = useNotifications({ enabled: meQuery.isSuccess });
  const unreadCount = notificationsQuery.data?.unreadCount ?? 0;
  return (
    <Badge
      color="error"
      badgeContent={unreadCount}
      max={99}
      overlap="rectangular"
      sx={{ '& .MuiBadge-badge': { fontFamily: 'var(--font-mono)', fontSize: '0.6875rem' } }}
    >
      <Button
        component={Link}
        href={href}
        size="small"
        aria-label={unreadCount > 0 ? `Notifikasi, ${unreadCount} belum dibaca` : 'Notifikasi'}
        sx={{ color: palette.ink, fontWeight: 500, gap: 0.75, minHeight: 36 }}
      >
        <svg
          width="16"
          height="16"
          viewBox="0 0 24 24"
          fill="currentColor"
          aria-hidden="true"
          focusable="false"
        >
          <path d="M12 22a2.5 2.5 0 0 0 2.45-2h-4.9A2.5 2.5 0 0 0 12 22Zm7-6v-5a7 7 0 0 0-5.5-6.84V3a1.5 1.5 0 0 0-3 0v1.16A7 7 0 0 0 5 11v5l-2 2v1h18v-1l-2-2Z" />
        </svg>
        Notifikasi
      </Button>
    </Badge>
  );
}

function PublicAuthActions() {
  const meQuery = useMe();
  const homePath = meQuery.isSuccess
    ? authenticatedHomePath(meQuery.data.activeOrganization)
    : null;

  if (meQuery.isPending) {
    return <Box sx={{ minHeight: 40, minWidth: 170 }} aria-hidden="true" />;
  }

  if (homePath) {
    return (
      <Button component={Link} href={homePath} variant="contained" size="small">
        {authenticatedHomeLabel(homePath)}
      </Button>
    );
  }

  return (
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
  );
}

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
          <Toolbar
            disableGutters
            sx={{
              flexWrap: { xs: 'wrap', md: 'nowrap' },
              gap: { xs: 1, md: 2 },
              py: { xs: 1, md: 0 },
              minHeight: { xs: 'auto', md: 60 },
              justifyContent: 'space-between',
            }}
          >
            <Stack
              direction="row"
              spacing={1.5}
              sx={{ alignItems: 'center', flexShrink: 0, order: 1 }}
            >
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
            </Stack>
            {nav.length > 0 ? (
              <Stack
                direction="row"
                spacing={0.5}
                sx={{
                  order: { xs: 3, md: 2 },
                  width: { xs: '100%', md: 'auto' },
                  flex: { md: 1 },
                  flexWrap: 'wrap',
                  rowGap: 0,
                  minWidth: 0,
                }}
              >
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
              <Box sx={{ flex: { md: 1 }, order: 2 }} />
            )}
            <Box
              sx={{ order: { xs: 2, md: 3 }, flexShrink: 0, display: 'flex', alignItems: 'center' }}
            >
              {variant === 'public' ? (
                <PublicAuthActions />
              ) : (
                <NotificationBell
                  href={variant === 'owner' ? '/portal/notifications' : '/notifications'}
                />
              )}
            </Box>
          </Toolbar>
        </Container>
      </AppBar>
      <Box component="main" sx={{ flex: 1 }}>
        {children}
      </Box>
    </Box>
  );
}
