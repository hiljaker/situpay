'use client';

import { useMe } from '@/api/hooks/use-auth';
import Link from 'next/link';
import { Alert, Box, Button, Paper, Stack, Typography } from '@mui/material';
import {
  useOwnerProjects,
  usePendingAddenda,
  usePendingApplications,
  usePendingHandovers,
} from '@/api/hooks/use-portal';
import { ApiClientError } from '@/lib/api';
import { formatRupiah } from '@/lib/format';

export default function OwnerPortalPage() {
  const meQuery = useMe();
  const projectsQuery = useOwnerProjects({ enabled: meQuery.isSuccess });
  const projects = projectsQuery.data;
  const pendingQuery = usePendingAddenda(projects, {
    enabled: meQuery.isSuccess && projectsQuery.isSuccess,
  });

  const pendingApplicationsQuery = usePendingApplications(projects, {
    enabled: meQuery.isSuccess && projectsQuery.isSuccess,
  });

  const pendingHandoversQuery = usePendingHandovers(projects, {
    enabled: meQuery.isSuccess && projectsQuery.isSuccess,
  });

  if (meQuery.isLoading) {
    return (
      <Box sx={{ maxWidth: 1040, mx: 'auto', px: 2, py: 5 }}>
        <Typography color="text.secondary">Memuat…</Typography>
      </Box>
    );
  }

  if (meQuery.isError) {
    return (
      <Box sx={{ maxWidth: 560, mx: 'auto', px: 2, py: 6 }}>
        <Alert severity="info" sx={{ mb: 2 }}>
          Masuk dengan akun owner untuk membuka portal.
        </Alert>
        <Button component={Link} href="/login" variant="contained">
          Masuk
        </Button>
      </Box>
    );
  }

  const pending = pendingQuery.data ?? [];
  const pendingApplications = pendingApplicationsQuery.data ?? [];
  const pendingHandovers = pendingHandoversQuery.data ?? [];

  return (
    <Box sx={{ maxWidth: 1040, mx: 'auto', px: 2, py: { xs: 4, md: 5 } }}>
      <Typography
        sx={{
          fontFamily: 'var(--font-mono)',
          fontSize: '0.75rem',
          letterSpacing: '0.08em',
          color: 'secondary.main',
          mb: 1,
        }}
      >
        PORTAL OWNER
      </Typography>
      <Typography variant="h2" component="h1" sx={{ mb: 0.5 }}>
        Proyek & persetujuan
      </Typography>
      <Typography color="text.secondary" sx={{ mb: 3 }}>
        {meQuery.data?.activeOrganization?.name ?? 'Organisasi owner'} — Anda hanya melihat data
        proyek tempat akses diberikan; draft internal kontraktor tidak ditampilkan.
      </Typography>

      <Stack spacing={3}>
        <Box component="section" id="persetujuan">
          <Typography variant="h3" component="h2" sx={{ mb: 1.5 }}>
            Menunggu keputusan Anda
          </Typography>
          {pendingQuery.isError ? (
            <Alert severity="error">
              {pendingQuery.error instanceof ApiClientError
                ? pendingQuery.error.message
                : 'Antrean persetujuan tidak dapat dimuat.'}
            </Alert>
          ) : null}
          {pendingQuery.isSuccess && pending.length === 0 ? (
            <Paper sx={{ p: 2.5 }}>
              <Typography color="text.secondary">
                Tidak ada addendum yang menunggu keputusan Anda.
              </Typography>
            </Paper>
          ) : null}
          <Stack spacing={1.5}>
            {pending.map((item) => (
              <Paper key={item.order.id} sx={{ p: 2.5 }}>
                <Stack
                  direction={{ xs: 'column', sm: 'row' }}
                  spacing={2}
                  sx={{ justifyContent: 'space-between', alignItems: { sm: 'center' } }}
                >
                  <Box>
                    <Typography
                      sx={{
                        fontFamily: 'var(--font-mono)',
                        fontSize: '0.75rem',
                        letterSpacing: '0.06em',
                        color: 'text.secondary',
                      }}
                    >
                      {item.order.number} · KONTRAK {item.contractNumber}
                    </Typography>
                    <Typography variant="h3" component="h3" sx={{ mt: 0.5 }}>
                      {item.order.title}
                    </Typography>
                    <Typography variant="body2" color="text.secondary">
                      {item.contractTitle} · dampak nilai {formatRupiah(item.order.totalAmount)}
                      {item.order.effectiveDate ? ` · efektif ${item.order.effectiveDate}` : ''}
                    </Typography>
                  </Box>
                  <Button
                    component={Link}
                    href={`/portal/contracts/${item.contractId}/change-orders/${item.order.id}`}
                    variant="contained"
                    size="small"
                  >
                    Tinjau addendum
                  </Button>
                </Stack>
              </Paper>
            ))}
          </Stack>
        </Box>

        <Box component="section" id="pengajuan">
          <Typography variant="h3" component="h2" sx={{ mb: 1.5 }}>
            Menunggu review pengajuan
          </Typography>
          {pendingApplicationsQuery.isError ? (
            <Alert severity="error">
              {pendingApplicationsQuery.error instanceof ApiClientError
                ? pendingApplicationsQuery.error.message
                : 'Antrean pengajuan tidak dapat dimuat.'}
            </Alert>
          ) : null}
          {pendingApplicationsQuery.isSuccess && pendingApplications.length === 0 ? (
            <Paper sx={{ p: 2.5 }}>
              <Typography color="text.secondary">
                Tidak ada pengajuan pembayaran yang menunggu keputusan Anda.
              </Typography>
            </Paper>
          ) : null}
          <Stack spacing={1.5}>
            {pendingApplications.map((item) => (
              <Paper key={item.application.id} sx={{ p: 2.5 }}>
                <Stack
                  direction={{ xs: 'column', sm: 'row' }}
                  spacing={2}
                  sx={{ justifyContent: 'space-between', alignItems: { sm: 'center' } }}
                >
                  <Box>
                    <Typography
                      sx={{
                        fontFamily: 'var(--font-mono)',
                        fontSize: '0.75rem',
                        letterSpacing: '0.06em',
                        color: 'text.secondary',
                      }}
                    >
                      {item.application.number} · KONTRAK {item.contractNumber}
                    </Typography>
                    <Typography variant="h3" component="h3" sx={{ mt: 0.5 }}>
                      {item.application.periodSequence}. {item.application.periodLabel}
                    </Typography>
                    <Typography variant="body2" color="text.secondary">
                      {item.contractTitle} · revisi {item.application.currentRevisionNo} · klaim
                      periode ini {formatRupiah(item.application.totals.claimedCurrentValue)}
                    </Typography>
                  </Box>
                  <Button
                    component={Link}
                    href={`/portal/contracts/${item.contractId}/payment-applications/${item.application.id}`}
                    variant="contained"
                    size="small"
                  >
                    Tinjau pengajuan
                  </Button>
                </Stack>
              </Paper>
            ))}
          </Stack>
        </Box>

        <Box component="section" id="pho-fho">
          <Typography variant="h3" component="h2" sx={{ mb: 1.5 }}>
            Menunggu konfirmasi PHO/FHO
          </Typography>
          {pendingHandoversQuery.isError ? (
            <Alert severity="error">
              {pendingHandoversQuery.error instanceof ApiClientError
                ? pendingHandoversQuery.error.message
                : 'Antrean PHO/FHO tidak dapat dimuat.'}
            </Alert>
          ) : null}
          {pendingHandoversQuery.isSuccess && pendingHandovers.length === 0 ? (
            <Paper sx={{ p: 2.5 }}>
              <Typography color="text.secondary">
                Tidak ada event PHO/FHO yang menunggu konfirmasi Anda.
              </Typography>
            </Paper>
          ) : null}
          <Stack spacing={1.5}>
            {pendingHandovers.map((item) => (
              <Paper key={item.event.id} sx={{ p: 2.5 }}>
                <Stack
                  direction={{ xs: 'column', sm: 'row' }}
                  spacing={2}
                  sx={{ justifyContent: 'space-between', alignItems: { sm: 'center' } }}
                >
                  <Box>
                    <Typography
                      sx={{
                        fontFamily: 'var(--font-mono)',
                        fontSize: '0.75rem',
                        letterSpacing: '0.06em',
                        color: 'text.secondary',
                      }}
                    >
                      {item.event.kind} · KONTRAK {item.contractNumber}
                    </Typography>
                    <Typography variant="h3" component="h3" sx={{ mt: 0.5 }}>
                      Event {item.event.kind} — {item.event.eventDate}
                    </Typography>
                    <Typography variant="body2" color="text.secondary">
                      {item.contractTitle}
                    </Typography>
                  </Box>
                  <Button
                    component={Link}
                    href={`/portal/contracts/${item.contractId}/handover-events`}
                    variant="contained"
                    size="small"
                  >
                    Tinjau PHO/FHO
                  </Button>
                </Stack>
              </Paper>
            ))}
          </Stack>
        </Box>

        <Box component="section">
          <Typography variant="h3" component="h2" sx={{ mb: 1.5 }}>
            Proyek Anda
          </Typography>
          {projectsQuery.isError ? (
            <Alert severity="error">
              {projectsQuery.error instanceof ApiClientError
                ? projectsQuery.error.message
                : 'Daftar proyek tidak dapat dimuat.'}
            </Alert>
          ) : null}
          {projectsQuery.isSuccess && (projects ?? []).length === 0 ? (
            <Paper sx={{ p: 2.5 }}>
              <Typography color="text.secondary">
                Belum ada proyek yang dapat Anda akses. Minta undangan proyek dari kontraktor.
              </Typography>
            </Paper>
          ) : null}
          <Stack spacing={2}>
            {(projects ?? []).map((project) => (
              <Paper key={project.id} sx={{ p: 2.5 }}>
                <Typography
                  sx={{
                    fontFamily: 'var(--font-mono)',
                    fontSize: '0.75rem',
                    letterSpacing: '0.06em',
                    color: 'text.secondary',
                  }}
                >
                  {project.code}
                </Typography>
                <Typography variant="h3" component="h3" sx={{ mb: 0.5 }}>
                  {project.name}
                </Typography>
                {project.location ? (
                  <Typography variant="body2" color="text.secondary" sx={{ mb: 1.5 }}>
                    {project.location}
                  </Typography>
                ) : null}
                {project.contracts.length === 0 ? (
                  <Typography color="text.secondary">
                    Belum ada kontrak aktif yang dapat dilihat.
                  </Typography>
                ) : (
                  <Stack spacing={1}>
                    {project.contracts.map((contract) => (
                      <Stack
                        key={contract.id}
                        direction={{ xs: 'column', sm: 'row' }}
                        spacing={1.5}
                        sx={{ justifyContent: 'space-between', alignItems: { sm: 'center' } }}
                      >
                        <Box>
                          <Typography variant="body1" sx={{ fontWeight: 500 }}>
                            {contract.number} — {contract.title}
                          </Typography>
                          <Typography variant="body2" color="text.secondary">
                            Versi aktif v{contract.currentVersionNo} · nilai kontrak{' '}
                            {formatRupiah(contract.baselineContractSum)}
                          </Typography>
                        </Box>
                        <Stack direction="row" spacing={1} sx={{ flexWrap: 'wrap' }}>
                          <Button
                            component={Link}
                            href={`/portal/contracts/${contract.id}`}
                            variant="outlined"
                            size="small"
                          >
                            Lihat kontrak & versi
                          </Button>
                          <Button
                            component={Link}
                            href={`/portal/contracts/${contract.id}/payment-applications`}
                            variant="outlined"
                            size="small"
                          >
                            Pengajuan
                          </Button>
                          <Button
                            component={Link}
                            href={`/portal/contracts/${contract.id}/certificates`}
                            variant="outlined"
                            size="small"
                          >
                            Sertifikat
                          </Button>
                          <Button
                            component={Link}
                            href={`/portal/contracts/${contract.id}/handover-events`}
                            variant="outlined"
                            size="small"
                          >
                            PHO/FHO
                          </Button>
                        </Stack>
                      </Stack>
                    ))}
                  </Stack>
                )}
              </Paper>
            ))}
          </Stack>
        </Box>
      </Stack>
    </Box>
  );
}
