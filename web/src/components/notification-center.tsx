'use client';

import Link from 'next/link';
import { Alert, Box, Button, Chip, Paper, Stack, Typography } from '@mui/material';
import {
  useMarkAllNotificationsRead,
  useMarkNotificationRead,
  useNotifications,
  type NotificationView,
} from '@/api/hooks/use-notifications';
import { ApiClientError } from '@/lib/api';
import { notificationHref, type NotificationVariant } from '@/lib/notifications';

function formatTimestamp(value: string): string {
  return new Date(value).toLocaleString('id-ID');
}

export function NotificationCenter({ variant }: { variant: NotificationVariant }) {
  const notificationsQuery = useNotifications();
  const markRead = useMarkNotificationRead();
  const markAllRead = useMarkAllNotificationsRead();
  const notifications = notificationsQuery.data?.items ?? [];
  const unreadCount = notificationsQuery.data?.unreadCount ?? 0;
  const mutationError = markRead.error ?? markAllRead.error;

  return (
    <Box sx={{ maxWidth: 960, mx: 'auto', px: 2, py: { xs: 4, md: 5 } }}>
      <Typography
        sx={{
          fontFamily: 'var(--font-mono)',
          fontSize: '0.75rem',
          letterSpacing: '0.08em',
          color: 'secondary.main',
          mb: 1,
        }}
      >
        {variant === 'owner' ? 'PORTAL OWNER — NOTIFIKASI' : 'NOTIFIKASI'}
      </Typography>
      <Stack
        direction={{ xs: 'column', sm: 'row' }}
        spacing={1.5}
        sx={{ justifyContent: 'space-between', alignItems: { sm: 'center' }, mb: 1 }}
      >
        <Box>
          <Typography variant="h2" component="h1" sx={{ mb: 0.5 }}>
            Notifikasi
          </Typography>
          <Typography color="text.secondary">
            {unreadCount > 0
              ? `${unreadCount} notifikasi belum dibaca.`
              : 'Semua notifikasi sudah dibaca.'}
          </Typography>
        </Box>
        <Stack direction="row" spacing={1} sx={{ flexWrap: 'wrap' }}>
          <Button
            variant="outlined"
            size="small"
            onClick={() => void notificationsQuery.refetch()}
            disabled={notificationsQuery.isFetching}
          >
            {notificationsQuery.isFetching ? 'Memuat ulang…' : 'Muat ulang'}
          </Button>
          <Button
            variant="contained"
            size="small"
            onClick={() => markAllRead.mutate()}
            disabled={unreadCount === 0 || markAllRead.isPending}
          >
            {markAllRead.isPending ? 'Menandai…' : 'Tandai semua dibaca'}
          </Button>
        </Stack>
      </Stack>
      {variant === 'contractor' ? (
        <Button
          component={Link}
          href="/dashboard"
          variant="text"
          size="small"
          sx={{ mb: 2, px: 0 }}
        >
          Kembali ke dasbor
        </Button>
      ) : (
        <Button component={Link} href="/portal" variant="text" size="small" sx={{ mb: 2, px: 0 }}>
          Kembali ke portal
        </Button>
      )}

      {notificationsQuery.isError ? (
        <Alert severity="error" sx={{ mb: 2 }}>
          {notificationsQuery.error instanceof ApiClientError
            ? notificationsQuery.error.message
            : 'Notifikasi tidak dapat dimuat.'}
        </Alert>
      ) : null}
      {mutationError ? (
        <Alert severity="error" sx={{ mb: 2 }}>
          {mutationError instanceof ApiClientError
            ? mutationError.message
            : 'Status baca notifikasi tidak dapat disimpan.'}
        </Alert>
      ) : null}
      {notificationsQuery.isLoading ? (
        <Typography color="text.secondary">Memuat notifikasi…</Typography>
      ) : null}
      {notificationsQuery.isSuccess && notifications.length === 0 ? (
        <Paper sx={{ p: 2.5 }}>
          <Typography color="text.secondary">
            Belum ada notifikasi. Notifikasi muncul saat pengajuan disubmit, perubahan diminta,
            sertifikat terbit, addendum diputuskan, PHO/FHO menunggu konfirmasi, atau pembayaran
            dicatat.
          </Typography>
        </Paper>
      ) : null}

      <Stack spacing={1.5}>
        {notifications.map((notification: NotificationView) => {
          const href = notificationHref(notification, variant);
          const isUnread = notification.readAt === null;
          return (
            <Paper
              key={notification.id}
              sx={{
                p: 2,
                borderLeft: '4px solid',
                borderLeftColor: isUnread ? 'secondary.main' : 'divider',
              }}
            >
              <Stack
                direction={{ xs: 'column', sm: 'row' }}
                spacing={1.5}
                sx={{ justifyContent: 'space-between', alignItems: { sm: 'flex-start' } }}
              >
                <Box>
                  <Stack
                    direction="row"
                    spacing={1}
                    sx={{ alignItems: 'center', flexWrap: 'wrap' }}
                  >
                    <Typography variant="subtitle2" component="h2">
                      {notification.title}
                    </Typography>
                    {isUnread ? <Chip size="small" color="secondary" label="Belum dibaca" /> : null}
                  </Stack>
                  <Typography variant="body2" color="text.secondary" sx={{ mt: 0.5 }}>
                    {notification.body}
                  </Typography>
                  <Typography
                    variant="caption"
                    color="text.secondary"
                    component="div"
                    sx={{ mt: 0.75 }}
                  >
                    {formatTimestamp(notification.createdAt)}
                  </Typography>
                </Box>
                <Stack direction="row" spacing={1} sx={{ flexShrink: 0, flexWrap: 'wrap' }}>
                  {href ? (
                    <Button component={Link} href={href} variant="outlined" size="small">
                      Lihat detail
                    </Button>
                  ) : null}
                  {isUnread ? (
                    <Button
                      variant="contained"
                      size="small"
                      onClick={() => markRead.mutate(notification.id)}
                      disabled={markRead.isPending}
                    >
                      Tandai dibaca
                    </Button>
                  ) : null}
                </Stack>
              </Stack>
            </Paper>
          );
        })}
      </Stack>
    </Box>
  );
}
