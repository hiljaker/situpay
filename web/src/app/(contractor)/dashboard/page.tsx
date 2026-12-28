'use client';

import Link from 'next/link';
import {
  Alert,
  Box,
  Button,
  Chip,
  Paper,
  Stack,
  Table,
  TableBody,
  TableCell,
  TableContainer,
  TableHead,
  TableRow,
  Typography,
} from '@mui/material';
import { useMe } from '@/api/hooks/use-auth';
import {
  useDashboard,
  type ApprovalStepRole,
  type DashboardApprovalItem,
} from '@/api/hooks/use-dashboard';
import { ApiClientError } from '@/lib/api';
import { CERTIFICATE_KIND_LABELS } from '@/lib/certificates';
import { formatRupiah } from '@/lib/format';

const ROLE_LABELS: Record<ApprovalStepRole, string> = {
  PROJECT_MANAGER: 'Project Manager',
  FINANCE_AR: 'Finance AR',
};

const STALE_FLAG_LABELS: Record<string, string> = {
  MEASUREMENT_STALE: 'Pengukuran acuan sudah diganti revisi lebih baru',
  SOV_VERSION_STALE: 'Versi kontrak berubah (addendum disetujui)',
};

function approvalLink(item: DashboardApprovalItem): string {
  if (item.contractId) {
    return item.entityType === 'PAYMENT_APPLICATION'
      ? `/contracts/${item.contractId}/payment-applications/${item.entityId}`
      : `/contracts/${item.contractId}/change-orders/${item.entityId}`;
  }
  return '/approvals';
}

function Metric({
  label,
  count,
  severity,
}: {
  label: string;
  count: number;
  severity: 'default' | 'warning' | 'error';
}) {
  return (
    <Paper
      sx={{
        p: 2,
        borderLeft: '4px solid',
        borderLeftColor:
          count === 0
            ? 'divider'
            : severity === 'error'
              ? 'error.main'
              : severity === 'warning'
                ? 'warning.main'
                : 'secondary.main',
      }}
    >
      <Typography variant="body2" color="text.secondary">
        {label}
      </Typography>
      <Typography variant="h4" component="p" sx={{ fontFamily: 'var(--font-mono)' }}>
        {count}
      </Typography>
    </Paper>
  );
}

export default function DashboardPage() {
  const meQuery = useMe();
  const dashboardQuery = useDashboard({ enabled: meQuery.isSuccess });

  if (meQuery.isLoading) {
    return (
      <Box sx={{ maxWidth: 1120, mx: 'auto', px: 2, py: 5 }}>
        <Typography color="text.secondary">Memuat…</Typography>
      </Box>
    );
  }

  if (meQuery.isError) {
    return (
      <Box sx={{ maxWidth: 560, mx: 'auto', px: 2, py: 6 }}>
        <Alert severity="info" sx={{ mb: 2 }}>
          Masuk dulu untuk membuka dasbor kontraktor.
        </Alert>
        <Button component={Link} href="/login" variant="contained">
          Masuk
        </Button>
      </Box>
    );
  }

  if (dashboardQuery.isError) {
    return (
      <Box sx={{ maxWidth: 640, mx: 'auto', px: 2, py: 6 }}>
        <Alert severity="error">
          {dashboardQuery.error instanceof ApiClientError
            ? dashboardQuery.error.message
            : 'Dasbor tidak dapat dimuat.'}
        </Alert>
      </Box>
    );
  }

  const dashboard = dashboardQuery.data;
  const orgName = meQuery.data?.activeOrganization?.name ?? 'Organisasi kontraktor';
  const hasAny =
    dashboard !== undefined &&
    (dashboard.pendingApprovals.length > 0 ||
      dashboard.staleApplications.length > 0 ||
      dashboard.overdueCertificates.length > 0 ||
      dashboard.retentionReady.length > 0 ||
      dashboard.pendingHandoverEvents.length > 0 ||
      dashboard.draftApplications.length > 0);

  return (
    <Box sx={{ maxWidth: 1120, mx: 'auto', px: 2, py: { xs: 4, md: 5 } }}>
      <Typography
        sx={{
          fontFamily: 'var(--font-mono)',
          fontSize: '0.75rem',
          letterSpacing: '0.08em',
          color: 'secondary.main',
          mb: 1,
        }}
      >
        DASBOR KONTRAKTOR
      </Typography>
      <Typography variant="h2" component="h1" sx={{ mb: 0.5 }}>
        Perlu perhatian
      </Typography>
      <Typography color="text.secondary" sx={{ mb: 3 }}>
        {orgName}
        {dashboard ? ` · per ${dashboard.asOf} (GMT+7)` : ''} — daftar exception sesuai role dan
        organisasi aktif Anda.
      </Typography>

      {dashboard ? (
        <Stack spacing={3}>
          <Box
            sx={{
              display: 'grid',
              gridTemplateColumns: { xs: '1fr 1fr', md: 'repeat(3, 1fr)' },
              gap: 2,
            }}
          >
            <Metric
              label="Antrean approval saya"
              count={dashboard.counts.pendingApprovals}
              severity="default"
            />
            <Metric
              label="Pengajuan stale"
              count={dashboard.counts.staleApplications}
              severity="warning"
            />
            <Metric
              label="Sertifikat jatuh tempo / overdue"
              count={dashboard.counts.overdueCertificates}
              severity="error"
            />
            <Metric
              label="Retensi siap dilepas"
              count={dashboard.counts.retentionReady}
              severity="default"
            />
            <Metric
              label="Event PHO/FHO menunggu owner"
              count={dashboard.counts.pendingHandoverEvents}
              severity="default"
            />
            <Metric
              label="Draft pengajuan belum selesai"
              count={dashboard.counts.draftApplications}
              severity="warning"
            />
          </Box>

          {!hasAny ? (
            <Alert severity="success">
              Tidak ada item yang membutuhkan perhatian saat ini. Semua antrean bersih.
            </Alert>
          ) : null}

          {dashboard.pendingApprovals.length > 0 ? (
            <Paper sx={{ p: 2.5 }}>
              <Stack
                direction={{ xs: 'column', sm: 'row' }}
                spacing={1}
                sx={{ justifyContent: 'space-between', alignItems: { sm: 'center' }, mb: 1.5 }}
              >
                <Typography variant="h3" component="h2">
                  Antrean approval saya ({dashboard.pendingApprovals.length})
                </Typography>
                <Button component={Link} href="/approvals" size="small" variant="outlined">
                  Buka antrean approval
                </Button>
              </Stack>
              <TableContainer>
                <Table size="small" aria-label="Antrean approval saya">
                  <TableHead>
                    <TableRow>
                      <TableCell>Entitas</TableCell>
                      <TableCell>Kontrak</TableCell>
                      <TableCell>Langkah</TableCell>
                      <TableCell align="right">Nilai</TableCell>
                      <TableCell align="right">Aksi</TableCell>
                    </TableRow>
                  </TableHead>
                  <TableBody>
                    {dashboard.pendingApprovals.map((item) => (
                      <TableRow key={item.requestId}>
                        <TableCell>
                          <Typography variant="body2" sx={{ fontWeight: 500 }}>
                            {item.label ?? item.entityType}
                          </Typography>
                          <Typography variant="caption" color="text.secondary">
                            {item.title ?? item.entityType}
                          </Typography>
                        </TableCell>
                        <TableCell sx={{ fontFamily: 'var(--font-mono)' }}>
                          {item.contractNumber ?? '—'}
                        </TableCell>
                        <TableCell>
                          Langkah {item.currentStepNo} · {ROLE_LABELS[item.requiredRole]}
                        </TableCell>
                        <TableCell align="right" sx={{ fontFamily: 'var(--font-mono)' }}>
                          {item.amount !== null ? formatRupiah(item.amount) : '—'}
                        </TableCell>
                        <TableCell align="right">
                          <Button component={Link} href={approvalLink(item)} size="small">
                            Tinjau
                          </Button>
                        </TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </TableContainer>
            </Paper>
          ) : null}

          {dashboard.staleApplications.length > 0 ? (
            <Paper sx={{ p: 2.5 }}>
              <Typography variant="h3" component="h2" sx={{ mb: 1.5 }}>
                Pengajuan stale ({dashboard.staleApplications.length})
              </Typography>
              <TableContainer>
                <Table size="small" aria-label="Pengajuan stale">
                  <TableHead>
                    <TableRow>
                      <TableCell>Pengajuan</TableCell>
                      <TableCell>Kontrak</TableCell>
                      <TableCell>Periode</TableCell>
                      <TableCell>Alasan stale</TableCell>
                      <TableCell align="right">Aksi</TableCell>
                    </TableRow>
                  </TableHead>
                  <TableBody>
                    {dashboard.staleApplications.map((item) => (
                      <TableRow key={`${item.applicationId}-${item.staleFlags.join(',')}`}>
                        <TableCell sx={{ fontFamily: 'var(--font-mono)' }}>{item.number}</TableCell>
                        <TableCell sx={{ fontFamily: 'var(--font-mono)' }}>
                          {item.contractNumber}
                        </TableCell>
                        <TableCell>{item.periodLabel}</TableCell>
                        <TableCell>
                          <Stack direction="row" spacing={1} sx={{ flexWrap: 'wrap' }}>
                            {item.staleFlags.map((flag) => (
                              <Chip
                                key={flag}
                                size="small"
                                color="warning"
                                label={STALE_FLAG_LABELS[flag] ?? flag}
                              />
                            ))}
                          </Stack>
                        </TableCell>
                        <TableCell align="right">
                          <Button
                            component={Link}
                            href={`/contracts/${item.contractId}/payment-applications/${item.applicationId}`}
                            size="small"
                          >
                            Perbaiki
                          </Button>
                        </TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </TableContainer>
            </Paper>
          ) : null}

          {dashboard.overdueCertificates.length > 0 ? (
            <Paper sx={{ p: 2.5 }}>
              <Typography variant="h3" component="h2" sx={{ mb: 1.5 }}>
                Sertifikat jatuh tempo / overdue ({dashboard.overdueCertificates.length})
              </Typography>
              <TableContainer>
                <Table size="small" aria-label="Sertifikat overdue">
                  <TableHead>
                    <TableRow>
                      <TableCell>Sertifikat</TableCell>
                      <TableCell>Kontrak</TableCell>
                      <TableCell>Jenis</TableCell>
                      <TableCell>Jatuh tempo</TableCell>
                      <TableCell align="right">Terlambat</TableCell>
                      <TableCell align="right">Outstanding</TableCell>
                      <TableCell align="right">Aksi</TableCell>
                    </TableRow>
                  </TableHead>
                  <TableBody>
                    {dashboard.overdueCertificates.map((item) => (
                      <TableRow key={item.certificateId}>
                        <TableCell>
                          <Typography
                            variant="body2"
                            sx={{ fontFamily: 'var(--font-mono)', fontWeight: 500 }}
                          >
                            {item.certificateNo}
                          </Typography>
                          <Typography variant="caption" color="text.secondary">
                            {item.invoiceNo ?? '—'}
                          </Typography>
                        </TableCell>
                        <TableCell sx={{ fontFamily: 'var(--font-mono)' }}>
                          {item.contractNumber}
                        </TableCell>
                        <TableCell>{CERTIFICATE_KIND_LABELS[item.kind]}</TableCell>
                        <TableCell>{item.dueDate}</TableCell>
                        <TableCell align="right">
                          <Chip size="small" color="error" label={`${item.daysOverdue} hari`} />
                        </TableCell>
                        <TableCell align="right" sx={{ fontFamily: 'var(--font-mono)' }}>
                          {formatRupiah(item.outstanding)}
                        </TableCell>
                        <TableCell align="right">
                          <Button
                            component={Link}
                            href={`/contracts/${item.contractId}/certificates/${item.certificateId}`}
                            size="small"
                          >
                            Lihat
                          </Button>
                        </TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </TableContainer>
            </Paper>
          ) : null}

          {dashboard.retentionReady.length > 0 ? (
            <Paper sx={{ p: 2.5 }}>
              <Typography variant="h3" component="h2" sx={{ mb: 1.5 }}>
                Retensi siap dilepas ({dashboard.retentionReady.length})
              </Typography>
              <TableContainer>
                <Table size="small" aria-label="Retensi siap dilepas">
                  <TableHead>
                    <TableRow>
                      <TableCell>Kontrak</TableCell>
                      <TableCell>Milestone</TableCell>
                      <TableCell>Dikonfirmasi</TableCell>
                      <TableCell align="right">Saldo retensi</TableCell>
                      <TableCell align="right">Aksi</TableCell>
                    </TableRow>
                  </TableHead>
                  <TableBody>
                    {dashboard.retentionReady.map((item) => (
                      <TableRow key={`${item.contractId}-${item.milestone}`}>
                        <TableCell>
                          <Typography
                            variant="body2"
                            sx={{ fontFamily: 'var(--font-mono)', fontWeight: 500 }}
                          >
                            {item.contractNumber}
                          </Typography>
                          <Typography variant="caption" color="text.secondary">
                            {item.contractTitle}
                          </Typography>
                        </TableCell>
                        <TableCell>
                          <Chip size="small" label={item.milestone} color="success" />
                        </TableCell>
                        <TableCell>
                          {item.confirmedAt
                            ? new Date(item.confirmedAt).toLocaleString('id-ID')
                            : '—'}
                        </TableCell>
                        <TableCell align="right" sx={{ fontFamily: 'var(--font-mono)' }}>
                          {formatRupiah(item.heldBalance)}
                        </TableCell>
                        <TableCell align="right">
                          <Button
                            component={Link}
                            href={`/contracts/${item.contractId}/retention-ledger`}
                            size="small"
                          >
                            Ledger retensi
                          </Button>
                        </TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </TableContainer>
            </Paper>
          ) : null}

          {dashboard.pendingHandoverEvents.length > 0 ? (
            <Paper sx={{ p: 2.5 }}>
              <Typography variant="h3" component="h2" sx={{ mb: 1.5 }}>
                Event PHO/FHO menunggu konfirmasi owner ({dashboard.pendingHandoverEvents.length})
              </Typography>
              <TableContainer>
                <Table size="small" aria-label="Event PHO/FHO menunggu owner">
                  <TableHead>
                    <TableRow>
                      <TableCell>Kontrak</TableCell>
                      <TableCell>Jenis</TableCell>
                      <TableCell>Tanggal event</TableCell>
                      <TableCell align="right">Aksi</TableCell>
                    </TableRow>
                  </TableHead>
                  <TableBody>
                    {dashboard.pendingHandoverEvents.map((item) => (
                      <TableRow key={item.eventId}>
                        <TableCell sx={{ fontFamily: 'var(--font-mono)' }}>
                          {item.contractNumber}
                        </TableCell>
                        <TableCell>
                          <Chip size="small" label={item.kind} color="warning" />
                        </TableCell>
                        <TableCell>{item.eventDate}</TableCell>
                        <TableCell align="right">
                          <Button
                            component={Link}
                            href={`/contracts/${item.contractId}/handover-events`}
                            size="small"
                          >
                            Lihat PHO/FHO
                          </Button>
                        </TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </TableContainer>
            </Paper>
          ) : null}

          {dashboard.draftApplications.length > 0 ? (
            <Paper sx={{ p: 2.5 }}>
              <Typography variant="h3" component="h2" sx={{ mb: 1.5 }}>
                Draft pengajuan belum selesai ({dashboard.draftApplications.length})
              </Typography>
              <TableContainer>
                <Table size="small" aria-label="Draft pengajuan belum selesai">
                  <TableHead>
                    <TableRow>
                      <TableCell>Pengajuan</TableCell>
                      <TableCell>Kontrak</TableCell>
                      <TableCell>Periode</TableCell>
                      <TableCell>Status</TableCell>
                      <TableCell>Diperbarui</TableCell>
                      <TableCell align="right">Aksi</TableCell>
                    </TableRow>
                  </TableHead>
                  <TableBody>
                    {dashboard.draftApplications.map((item) => (
                      <TableRow key={item.applicationId}>
                        <TableCell sx={{ fontFamily: 'var(--font-mono)' }}>{item.number}</TableCell>
                        <TableCell sx={{ fontFamily: 'var(--font-mono)' }}>
                          {item.contractNumber}
                        </TableCell>
                        <TableCell>{item.periodLabel}</TableCell>
                        <TableCell>
                          <Chip
                            size="small"
                            label={item.status === 'DRAFT' ? 'Draft' : 'Diminta perubahan'}
                            color={item.status === 'DRAFT' ? 'default' : 'warning'}
                          />
                        </TableCell>
                        <TableCell>{new Date(item.updatedAt).toLocaleString('id-ID')}</TableCell>
                        <TableCell align="right">
                          <Button
                            component={Link}
                            href={`/contracts/${item.contractId}/payment-applications/${item.applicationId}`}
                            size="small"
                          >
                            Lanjutkan
                          </Button>
                        </TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </TableContainer>
            </Paper>
          ) : null}
        </Stack>
      ) : (
        <Typography color="text.secondary">Memuat dasbor…</Typography>
      )}
    </Box>
  );
}
