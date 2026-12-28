'use client';

import { useState } from 'react';
import Link from 'next/link';
import { useParams } from 'next/navigation';
import { useQuery } from '@tanstack/react-query';
import {
  Alert,
  Box,
  Button,
  MenuItem,
  Paper,
  Stack,
  Table,
  TableBody,
  TableCell,
  TableContainer,
  TableHead,
  TableRow,
  TextField,
  Typography,
} from '@mui/material';
import { ApiClientError, apiFetch } from '@/lib/api';
import { formatRupiah } from '@/lib/format';

interface MeResponse {
  user: { id: string; email: string; name: string };
  activeOrganization: { id: string; name: string; type: string; roles: string[] } | null;
}

interface ContractResponse {
  id: string;
  number: string;
  title: string;
  status: string;
}

interface PaymentApplicationSummary {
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
}

const STATUS_OPTIONS = [
  'DRAFT',
  'INTERNAL_REVIEW',
  'CHANGES_REQUESTED',
  'OWNER_REVIEW',
  'CERTIFIED',
  'REJECTED',
  'CANCELLED',
];

export default function PaymentApplicationsListPage() {
  const params = useParams<{ contractId: string }>();
  const contractId = Array.isArray(params.contractId)
    ? (params.contractId[0] ?? '')
    : params.contractId;
  const [status, setStatus] = useState('');

  const meQuery = useQuery({
    queryKey: ['me'],
    queryFn: () => apiFetch<MeResponse>('/api/v1/auth/me'),
    retry: false,
  });
  const contractQuery = useQuery({
    queryKey: ['contract', contractId],
    queryFn: () => apiFetch<ContractResponse>(`/api/v1/contracts/${contractId}`),
    enabled: meQuery.isSuccess && contractId.length > 0,
    retry: false,
  });
  const applicationsQuery = useQuery({
    queryKey: ['payment-applications', contractId, status],
    queryFn: () =>
      apiFetch<PaymentApplicationSummary[]>(
        `/api/v1/contracts/${contractId}/payment-applications${
          status.length > 0 ? `?status=${status}` : ''
        }`,
      ),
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
          Masuk dulu untuk melihat daftar pengajuan pembayaran.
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
        PENGAJUAN PEMBAYARAN
      </Typography>
      <Typography variant="h2" component="h1" sx={{ mb: 0.5 }}>
        {contract ? `${contract.number} — ${contract.title}` : 'Daftar pengajuan'}
      </Typography>
      <Typography color="text.secondary" sx={{ mb: 2 }}>
        Pengajuan dibuat dari periode termin yang memiliki pengukuran CONFIRMED. Filter berdasarkan
        status untuk memantau draft, approval, atau hasil review owner.
      </Typography>
      <Stack direction="row" spacing={1} sx={{ mb: 3, flexWrap: 'wrap' }}>
        <Button component={Link} href={`/contracts/${contractId}`} variant="outlined" size="small">
          Kontrak & versi
        </Button>
        <Button
          component={Link}
          href={`/contracts/${contractId}/periods`}
          variant="outlined"
          size="small"
        >
          Periode termin
        </Button>
      </Stack>

      <Paper sx={{ p: 2.5 }}>
        <Stack
          direction={{ xs: 'column', sm: 'row' }}
          spacing={2}
          sx={{ justifyContent: 'space-between', alignItems: { sm: 'center' }, mb: 2 }}
        >
          <Typography variant="h3" component="h2">
            Daftar pengajuan
          </Typography>
          <TextField
            select
            label="Filter status"
            value={status}
            onChange={(event) => setStatus(event.target.value)}
            sx={{ minWidth: 240 }}
          >
            <MenuItem value="">Semua status</MenuItem>
            {STATUS_OPTIONS.map((option) => (
              <MenuItem key={option} value={option}>
                {option}
              </MenuItem>
            ))}
          </TextField>
        </Stack>

        {applicationsQuery.isError ? (
          <Alert severity="error">
            {applicationsQuery.error instanceof ApiClientError
              ? applicationsQuery.error.message
              : 'Daftar pengajuan tidak dapat dimuat.'}
          </Alert>
        ) : null}
        {applicationsQuery.isSuccess && applications.length === 0 ? (
          <Typography color="text.secondary">Tidak ada pengajuan untuk filter ini.</Typography>
        ) : null}
        {applications.length > 0 ? (
          <TableContainer>
            <Table size="small" aria-label="Daftar pengajuan pembayaran">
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
                    <TableCell>{application.status}</TableCell>
                    <TableCell align="right">{application.currentRevisionNo}</TableCell>
                    <TableCell align="right" sx={{ fontFamily: 'var(--font-mono)' }}>
                      {formatRupiah(application.totals.claimedCumValue)}
                    </TableCell>
                    <TableCell align="right" sx={{ fontFamily: 'var(--font-mono)' }}>
                      {formatRupiah(application.totals.claimedCurrentValue)}
                    </TableCell>
                    <TableCell>{new Date(application.updatedAt).toLocaleString('id-ID')}</TableCell>
                    <TableCell align="right">
                      <Button
                        component={Link}
                        href={`/contracts/${contractId}/payment-applications/${application.id}`}
                        size="small"
                      >
                        Buka
                      </Button>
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
