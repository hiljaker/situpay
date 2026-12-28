'use client';

import { useState, type FormEvent } from 'react';
import Link from 'next/link';
import { useParams, useRouter } from 'next/navigation';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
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
  TextField,
  Typography,
} from '@mui/material';
import { ApiClientError, apiFetch } from '@/lib/api';
import { CHANGE_ORDER_STATUS_LABELS, type ChangeOrder } from '@/lib/change-orders';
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
  baselineContractSum: number;
}

export default function ChangeOrdersPage() {
  const params = useParams<{ contractId: string }>();
  const contractId = Array.isArray(params.contractId)
    ? (params.contractId[0] ?? '')
    : params.contractId;
  const router = useRouter();
  const queryClient = useQueryClient();
  const [title, setTitle] = useState('');
  const [reason, setReason] = useState('');
  const [effectiveDate, setEffectiveDate] = useState('');
  const [formError, setFormError] = useState<string | null>(null);

  const meQuery = useQuery({
    queryKey: ['me'],
    queryFn: () => apiFetch<MeResponse>('/api/v1/auth/me'),
    retry: false,
  });
  const contractQuery = useQuery({
    queryKey: ['contract', contractId],
    queryFn: () => apiFetch<ContractResponse>(`/api/v1/contracts/${contractId}`),
    enabled: contractId.length > 0 && meQuery.isSuccess,
    retry: false,
  });
  const ordersQuery = useQuery({
    queryKey: ['change-orders', contractId],
    queryFn: () => apiFetch<ChangeOrder[]>(`/api/v1/contracts/${contractId}/change-orders`),
    enabled: contractId.length > 0 && meQuery.isSuccess,
    retry: false,
  });

  const createMutation = useMutation({
    mutationFn: async () => {
      setFormError(null);
      if (title.trim().length < 2) {
        throw new ApiClientError(400, 'VALIDATION_ERROR', 'Judul addendum minimal 2 karakter.');
      }
      if (reason.trim().length === 0) {
        throw new ApiClientError(400, 'VALIDATION_ERROR', 'Alasan addendum wajib diisi.');
      }
      const payload: Record<string, unknown> = {
        title: title.trim(),
        reason: reason.trim(),
      };
      if (effectiveDate.trim().length > 0) {
        payload.effectiveDate = effectiveDate.trim();
      }
      return apiFetch<ChangeOrder>(`/api/v1/contracts/${contractId}/change-orders`, {
        method: 'POST',
        body: payload,
      });
    },
    onSuccess: async (created) => {
      await queryClient.invalidateQueries({ queryKey: ['change-orders', contractId] });
      router.push(`/contracts/${contractId}/change-orders/${created.id}`);
    },
    onError: (error) => {
      setFormError(
        error instanceof ApiClientError ? error.message : 'Addendum tidak dapat dibuat.',
      );
    },
  });

  function handleSubmit(event: FormEvent) {
    event.preventDefault();
    createMutation.mutate();
  }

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
          Masuk dulu untuk mengelola addendum.
        </Alert>
        <Button component={Link} href="/login" variant="contained">
          Masuk
        </Button>
      </Box>
    );
  }

  if (contractQuery.isError) {
    return (
      <Box sx={{ maxWidth: 640, mx: 'auto', px: 2, py: 6 }}>
        <Alert severity="error">
          {contractQuery.error instanceof ApiClientError
            ? contractQuery.error.message
            : 'Kontrak tidak dapat dimuat.'}
        </Alert>
      </Box>
    );
  }

  const contract = contractQuery.data;
  if (!contract) {
    return null;
  }
  const canCreate = contract.status === 'ACTIVE';
  const orders = ordersQuery.data ?? [];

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
        ADDENDUM / CHANGE ORDER
      </Typography>
      <Typography variant="h2" component="h1" sx={{ mb: 0.5 }}>
        {contract.number} — {contract.title}
      </Typography>
      <Typography color="text.secondary" sx={{ mb: 2 }}>
        Nilai kontrak baseline {formatRupiah(contract.baselineContractSum)}. Addendum yang disetujui
        membuat versi kontrak dan item SOV baru; item lama tidak berubah.
      </Typography>
      <Stack direction="row" spacing={1} sx={{ mb: 3, flexWrap: 'wrap' }}>
        <Button
          component={Link}
          href={`/contracts/${contractId}/sov`}
          variant="outlined"
          size="small"
        >
          Editor SOV
        </Button>
        <Button
          component={Link}
          href={`/contracts/${contractId}/policy`}
          variant="outlined"
          size="small"
        >
          Kebijakan kontrak
        </Button>
        <Button component={Link} href={`/contracts/${contractId}`} variant="outlined" size="small">
          Kontrak & versi
        </Button>
      </Stack>

      {!canCreate ? (
        <Alert severity="info" sx={{ mb: 3 }}>
          Addendum hanya dapat dibuat untuk kontrak berstatus ACTIVE. Status kontrak saat ini:{' '}
          {contract.status}.
        </Alert>
      ) : null}

      {canCreate ? (
        <Paper sx={{ p: 2.5, mb: 3 }}>
          <Typography variant="h3" component="h2" sx={{ mb: 1.5 }}>
            Buat draft addendum
          </Typography>
          <Box component="form" onSubmit={handleSubmit} noValidate>
            <Stack spacing={2}>
              {formError ? <Alert severity="error">{formError}</Alert> : null}
              <Box
                sx={{
                  display: 'grid',
                  gridTemplateColumns: { xs: '1fr', md: '2fr 1fr' },
                  gap: 2,
                }}
              >
                <TextField
                  label="Judul addendum"
                  value={title}
                  onChange={(event) => setTitle(event.target.value)}
                  required
                  fullWidth
                />
                <TextField
                  label="Tanggal efektif (opsional)"
                  value={effectiveDate}
                  onChange={(event) => setEffectiveDate(event.target.value)}
                  placeholder="YYYY-MM-DD"
                  helperText="Format YYYY-MM-DD."
                  fullWidth
                />
              </Box>
              <TextField
                label="Alasan perubahan"
                value={reason}
                onChange={(event) => setReason(event.target.value)}
                required
                multiline
                minRows={2}
                fullWidth
              />
              <Box>
                <Button type="submit" variant="contained" disabled={createMutation.isPending}>
                  {createMutation.isPending ? 'Membuat draft…' : 'Buat draft & tambah baris'}
                </Button>
              </Box>
            </Stack>
          </Box>
        </Paper>
      ) : null}

      <Paper sx={{ p: 2.5 }}>
        <Typography variant="h3" component="h2" sx={{ mb: 1.5 }}>
          Daftar addendum
        </Typography>
        {ordersQuery.isError ? (
          <Alert severity="error">
            {ordersQuery.error instanceof ApiClientError
              ? ordersQuery.error.message
              : 'Daftar addendum tidak dapat dimuat.'}
          </Alert>
        ) : null}
        {orders.length === 0 && ordersQuery.isSuccess ? (
          <Typography color="text.secondary">Belum ada addendum untuk kontrak ini.</Typography>
        ) : null}
        {orders.length > 0 ? (
          <TableContainer>
            <Table size="small" aria-label="Daftar addendum">
              <TableHead>
                <TableRow>
                  <TableCell>Nomor</TableCell>
                  <TableCell>Judul</TableCell>
                  <TableCell>Status</TableCell>
                  <TableCell align="right">Revisi</TableCell>
                  <TableCell align="right">Dampak nilai</TableCell>
                  <TableCell>Efektif</TableCell>
                  <TableCell align="right">Aksi</TableCell>
                </TableRow>
              </TableHead>
              <TableBody>
                {orders.map((order) => (
                  <TableRow key={order.id}>
                    <TableCell sx={{ fontFamily: 'var(--font-mono)', fontSize: '0.8125rem' }}>
                      {order.number}
                    </TableCell>
                    <TableCell>{order.title}</TableCell>
                    <TableCell>{CHANGE_ORDER_STATUS_LABELS[order.status]}</TableCell>
                    <TableCell align="right">{order.revisionNo}</TableCell>
                    <TableCell align="right" sx={{ fontFamily: 'var(--font-mono)' }}>
                      {formatRupiah(order.totalAmount)}
                    </TableCell>
                    <TableCell>{order.effectiveDate ?? '—'}</TableCell>
                    <TableCell align="right">
                      <Button
                        component={Link}
                        href={`/contracts/${contractId}/change-orders/${order.id}`}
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
