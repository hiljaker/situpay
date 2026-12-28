'use client';

import Link from 'next/link';
import { useQuery } from '@tanstack/react-query';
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
import { ApiClientError, apiFetch } from '@/lib/api';
import {
  CERTIFICATE_KIND_LABELS,
  PAYMENT_STATUS_LABELS,
  type Certificate,
} from '@/lib/certificates';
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

export function CertificateList({
  contractId,
  variant,
}: {
  contractId: string;
  variant: 'contractor' | 'owner';
}) {
  const basePath =
    variant === 'owner' ? `/portal/contracts/${contractId}` : `/contracts/${contractId}`;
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
  const certificatesQuery = useQuery({
    queryKey: ['certificates', contractId],
    queryFn: () => apiFetch<Certificate[]>(`/api/v1/contracts/${contractId}/certificates`),
    enabled: meQuery.isSuccess && contractId.length > 0,
    retry: false,
  });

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
          Masuk dulu untuk melihat sertifikat dan invoice.
        </Alert>
        <Button component={Link} href="/login" variant="contained">
          Masuk
        </Button>
      </Box>
    );
  }

  if (certificatesQuery.isError) {
    return (
      <Box sx={{ maxWidth: 640, mx: 'auto', px: 2, py: 6 }}>
        <Alert severity="error">
          {certificatesQuery.error instanceof ApiClientError
            ? certificatesQuery.error.message
            : 'Sertifikat tidak dapat dimuat.'}
        </Alert>
        <Button component={Link} href={basePath} sx={{ mt: 2 }}>
          Kembali ke kontrak
        </Button>
      </Box>
    );
  }

  const contract = contractQuery.data;
  const certificates = certificatesQuery.data ?? [];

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
        {variant === 'owner' ? 'PORTAL OWNER — SERTIFIKAT & INVOICE' : 'SERTIFIKAT & INVOICE'}
      </Typography>
      <Typography variant="h2" component="h1" sx={{ mb: 0.5 }}>
        {contract ? `${contract.number} — ${contract.title}` : 'Sertifikat kontrak'}
      </Typography>
      <Typography color="text.secondary" sx={{ mb: 2 }}>
        Sertifikat progres diterbitkan atomik saat owner menyertifikasi pengajuan; invoice dan entri
        ledger (DP/retensi) tercatat pada transaksi yang sama.
      </Typography>
      <Stack direction="row" spacing={1} sx={{ mb: 3, flexWrap: 'wrap' }}>
        <Button component={Link} href={basePath} variant="outlined" size="small">
          Kontrak & versi
        </Button>
        {variant === 'owner' ? (
          <Button component={Link} href="/portal" variant="outlined" size="small">
            Kembali ke portal
          </Button>
        ) : (
          <Button
            component={Link}
            href={`/contracts/${contractId}/payment-applications`}
            variant="outlined"
            size="small"
          >
            Daftar pengajuan
          </Button>
        )}
      </Stack>

      <Paper sx={{ p: 2.5 }}>
        <Stack
          direction={{ xs: 'column', sm: 'row' }}
          spacing={1}
          sx={{ justifyContent: 'space-between', alignItems: { sm: 'center' }, mb: 1.5 }}
        >
          <Typography variant="h3" component="h2">
            Daftar sertifikat
          </Typography>
          <Typography variant="body2" color="text.secondary">
            {certificates.length} sertifikat
          </Typography>
        </Stack>
        {certificatesQuery.isLoading ? (
          <Typography color="text.secondary">Memuat sertifikat…</Typography>
        ) : null}
        {certificatesQuery.isSuccess && certificates.length === 0 ? (
          <Typography color="text.secondary">
            Belum ada sertifikat. Sertifikat terbit setelah Owner Reviewer menyertifikasi pengajuan
            pada review owner.
          </Typography>
        ) : null}
        {certificates.length > 0 ? (
          <TableContainer>
            <Table size="small" aria-label="Daftar sertifikat dan invoice">
              <TableHead>
                <TableRow>
                  <TableCell>Sertifikat</TableCell>
                  <TableCell>Invoice</TableCell>
                  <TableCell>Terbit</TableCell>
                  <TableCell>Jatuh tempo</TableCell>
                  <TableCell align="right">Net payable</TableCell>
                  <TableCell>Status bayar</TableCell>
                  <TableCell align="right">Aksi</TableCell>
                </TableRow>
              </TableHead>
              <TableBody>
                {certificates.map((certificate) => (
                  <TableRow key={certificate.id}>
                    <TableCell>
                      <Typography
                        variant="body2"
                        sx={{ fontFamily: 'var(--font-mono)', fontWeight: 500 }}
                      >
                        {certificate.certificateNo}
                      </Typography>
                      <Typography variant="caption" color="text.secondary">
                        {CERTIFICATE_KIND_LABELS[certificate.kind]}
                      </Typography>
                    </TableCell>
                    <TableCell sx={{ fontFamily: 'var(--font-mono)' }}>
                      {certificate.invoiceNo ?? '—'}
                    </TableCell>
                    <TableCell>{certificate.issueDate}</TableCell>
                    <TableCell>{certificate.dueDate ?? '—'}</TableCell>
                    <TableCell align="right" sx={{ fontFamily: 'var(--font-mono)' }}>
                      {formatRupiah(certificate.netPayable)}
                    </TableCell>
                    <TableCell>
                      <Stack direction="row" spacing={1} sx={{ alignItems: 'center' }}>
                        <Chip
                          size="small"
                          label={PAYMENT_STATUS_LABELS[certificate.paymentStatus]}
                          color={
                            certificate.paymentStatus === 'PAID'
                              ? 'success'
                              : certificate.paymentStatus === 'PARTIALLY_PAID'
                                ? 'warning'
                                : 'default'
                          }
                        />
                        <Typography variant="caption" color="text.secondary">
                          sisa {formatRupiah(certificate.outstanding)}
                        </Typography>
                      </Stack>
                    </TableCell>
                    <TableCell align="right">
                      <Button
                        component={Link}
                        href={`${basePath}/certificates/${certificate.id}`}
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
        ) : null}
      </Paper>
    </Box>
  );
}
