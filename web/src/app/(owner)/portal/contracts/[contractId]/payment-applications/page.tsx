'use client';

import Link from 'next/link';
import { useParams } from 'next/navigation';
import { useQuery } from '@tanstack/react-query';
import {
  Alert,
  Box,
  Button,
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
import { ApiClientError, apiFetch } from '@/lib/api';
import type { CertificateSummary } from '@/lib/certificates';
import { formatRupiah } from '@/lib/format';

interface MeResponse {
  user: { id: string; email: string; name: string };
  activeOrganization: { id: string; name: string; type: string; roles: string[] } | null;
}

interface ContractHeader {
  id: string;
  number: string;
  title: string;
}

interface OwnerApplicationSummary {
  id: string;
  number: string;
  periodLabel: string;
  periodSequence: number;
  status: string;
  currentRevisionNo: number;
  updatedAt: string;
  totals: {
    claimedCumValue: number;
    prevCertifiedCumValue: number;
    claimedCurrentValue: number;
  };
  certificate: CertificateSummary | null;
}

const STATUS_LABELS: Record<string, string> = {
  CHANGES_REQUESTED: 'Diminta perubahan',
  OWNER_REVIEW: 'Review owner',
  CERTIFIED: 'Disertifikasi',
  REJECTED: 'Ditolak',
  CANCELLED: 'Dibatalkan',
};

export default function OwnerPaymentApplicationsPage() {
  const params = useParams<{ contractId: string }>();
  const contractId = Array.isArray(params.contractId)
    ? (params.contractId[0] ?? '')
    : params.contractId;

  const meQuery = useQuery({
    queryKey: ['me'],
    queryFn: () => apiFetch<MeResponse>('/api/v1/auth/me'),
    retry: false,
  });
  const contractQuery = useQuery({
    queryKey: ['contract', contractId],
    queryFn: () => apiFetch<ContractHeader>(`/api/v1/contracts/${contractId}`),
    enabled: meQuery.isSuccess && contractId.length > 0,
    retry: false,
  });
  const applicationsQuery = useQuery({
    queryKey: ['payment-applications', contractId, 'owner'],
    queryFn: () =>
      apiFetch<OwnerApplicationSummary[]>(`/api/v1/contracts/${contractId}/payment-applications`),
    enabled: meQuery.isSuccess && contractId.length > 0,
    retry: false,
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
          Masuk dengan akun owner untuk melihat pengajuan pembayaran.
        </Alert>
        <Button component={Link} href="/login" variant="contained">
          Masuk
        </Button>
      </Box>
    );
  }

  const contract = contractQuery.data;
  const applications = applicationsQuery.data ?? [];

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
        PORTAL OWNER — PENGAJUAN PEMBAYARAN
      </Typography>
      <Typography variant="h2" component="h1" sx={{ mb: 0.5 }}>
        {contract ? `${contract.number} — ${contract.title}` : 'Pengajuan pembayaran'}
      </Typography>
      <Typography color="text.secondary" sx={{ mb: 2 }}>
        Hanya pengajuan yang sudah lolos review internal kontraktor yang ditampilkan. Draft dan
        pengajuan dalam review internal tidak terlihat di portal owner.
      </Typography>
      <Stack direction="row" spacing={1} sx={{ mb: 3, flexWrap: 'wrap' }}>
        <Button
          component={Link}
          href={`/portal/contracts/${contractId}`}
          variant="outlined"
          size="small"
        >
          Kontrak & versi
        </Button>
        <Button
          component={Link}
          href={`/portal/contracts/${contractId}/certificates`}
          variant="outlined"
          size="small"
        >
          Sertifikat & invoice
        </Button>
        <Button component={Link} href="/portal" variant="outlined" size="small">
          Kembali ke portal
        </Button>
      </Stack>

      <Paper sx={{ p: 2.5 }}>
        <Typography variant="h3" component="h2" sx={{ mb: 1.5 }}>
          Daftar pengajuan
        </Typography>
        {applicationsQuery.isError ? (
          <Alert severity="error">
            {applicationsQuery.error instanceof ApiClientError
              ? applicationsQuery.error.message
              : 'Daftar pengajuan tidak dapat dimuat.'}
          </Alert>
        ) : null}
        {applicationsQuery.isLoading ? (
          <Typography color="text.secondary">Memuat pengajuan…</Typography>
        ) : null}
        {applicationsQuery.isSuccess && applications.length === 0 ? (
          <Typography color="text.secondary">
            Belum ada pengajuan yang dikirim kontraktor untuk kontrak ini.
          </Typography>
        ) : null}
        {applications.length > 0 ? (
          <TableContainer>
            <Table size="small" aria-label="Daftar pengajuan pembayaran owner">
              <TableHead>
                <TableRow>
                  <TableCell>Nomor</TableCell>
                  <TableCell>Periode</TableCell>
                  <TableCell>Status</TableCell>
                  <TableCell align="right">Revisi</TableCell>
                  <TableCell align="right">Klaim kumulatif</TableCell>
                  <TableCell align="right">Klaim periode</TableCell>
                  <TableCell>Diperbarui</TableCell>
                  <TableCell align="right">Aksi</TableCell>
                </TableRow>
              </TableHead>
              <TableBody>
                {applications.map((application) => (
                  <TableRow key={application.id}>
                    <TableCell sx={{ fontFamily: 'var(--font-mono)', fontSize: '0.8125rem' }}>
                      {application.number}
                    </TableCell>
                    <TableCell>
                      {application.periodSequence}. {application.periodLabel}
                    </TableCell>
                    <TableCell>{STATUS_LABELS[application.status] ?? application.status}</TableCell>
                    <TableCell align="right">{application.currentRevisionNo}</TableCell>
                    <TableCell align="right" sx={{ fontFamily: 'var(--font-mono)' }}>
                      {formatRupiah(application.totals.claimedCumValue)}
                    </TableCell>
                    <TableCell align="right" sx={{ fontFamily: 'var(--font-mono)' }}>
                      {formatRupiah(application.totals.claimedCurrentValue)}
                    </TableCell>
                    <TableCell>{new Date(application.updatedAt).toLocaleString('id-ID')}</TableCell>
                    <TableCell align="right">
                      <Stack direction="row" spacing={1} sx={{ justifyContent: 'flex-end' }}>
                        <Button
                          component={Link}
                          href={`/portal/contracts/${contractId}/payment-applications/${application.id}`}
                          size="small"
                        >
                          {application.status === 'OWNER_REVIEW' ? 'Tinjau' : 'Lihat'}
                        </Button>
                        {application.certificate ? (
                          <Button
                            component={Link}
                            href={`/portal/contracts/${contractId}/certificates/${application.certificate.id}`}
                            size="small"
                          >
                            Sertifikat
                          </Button>
                        ) : null}
                      </Stack>
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </TableContainer>
        ) : null}
      </Paper>
    </Box>
  );
}
