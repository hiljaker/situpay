'use client';

import { useState, type FormEvent } from 'react';
import Link from 'next/link';
import { useParams } from 'next/navigation';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Alert,
  Box,
  Button,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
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
import { ApiClientError, apiFetch, createIdempotencyKey } from '@/lib/api';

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

interface BillingPeriod {
  id: string;
  contractId: string;
  sequence: number;
  label: string;
  startDate: string;
  endDate: string;
  cutoffDate: string;
  status: 'OPEN' | 'CLOSED';
  closedAt: string | null;
  closedByUserId: string | null;
  createdByUserId: string | null;
  createdAt: string;
  updatedAt: string;
}

interface EditState {
  period: BillingPeriod;
  label: string;
  startDate: string;
  endDate: string;
  cutoffDate: string;
}

function describeDetails(details: unknown[] | undefined): string[] {
  if (!details) {
    return [];
  }
  return details.map((detail) => {
    if (typeof detail === 'string') {
      return detail;
    }
    if (detail !== null && typeof detail === 'object') {
      const record = detail as Record<string, unknown>;
      const parts = [
        typeof record.reason === 'string' ? record.reason : null,
        typeof record.field === 'string' ? `field ${record.field}` : null,
        typeof record.status === 'string' ? `status ${record.status}` : null,
        typeof record.number === 'string' ? `no ${record.number}` : null,
        typeof record.jobId === 'string' ? `job ${record.jobId}` : null,
      ].filter((part): part is string => part !== null);
      return parts.length > 0 ? parts.join(' · ') : JSON.stringify(record);
    }
    return String(detail);
  });
}

export default function BillingPeriodsPage() {
  const params = useParams<{ contractId: string }>();
  const contractId = Array.isArray(params.contractId)
    ? (params.contractId[0] ?? '')
    : params.contractId;
  const queryClient = useQueryClient();

  const [label, setLabel] = useState('');
  const [startDate, setStartDate] = useState('');
  const [endDate, setEndDate] = useState('');
  const [cutoffDate, setCutoffDate] = useState('');
  const [feedback, setFeedback] = useState<{
    severity: 'success' | 'error';
    message: string;
    details: string[];
  } | null>(null);
  const [edit, setEdit] = useState<EditState | null>(null);
  const [editError, setEditError] = useState<{ message: string; details: string[] } | null>(null);
  const [closing, setClosing] = useState<BillingPeriod | null>(null);
  const [closeError, setCloseError] = useState<{ message: string; details: string[] } | null>(null);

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
  const periodsQuery = useQuery({
    queryKey: ['periods', contractId],
    queryFn: () => apiFetch<BillingPeriod[]>(`/api/v1/contracts/${contractId}/periods`),
    enabled: contractId.length > 0 && meQuery.isSuccess,
    retry: false,
  });

  const createMutation = useMutation({
    mutationFn: async () => {
      if (label.trim().length === 0) {
        throw new ApiClientError(400, 'VALIDATION_ERROR', 'Label periode wajib diisi.');
      }
      return apiFetch<BillingPeriod>(`/api/v1/contracts/${contractId}/periods`, {
        method: 'POST',
        body: {
          label: label.trim(),
          startDate: startDate.trim(),
          endDate: endDate.trim(),
          ...(cutoffDate.trim().length > 0 ? { cutoffDate: cutoffDate.trim() } : {}),
        },
      });
    },
    onSuccess: async (created) => {
      setFeedback({
        severity: 'success',
        message: `Periode ${created.label} (urutan ${created.sequence}) dibuat dan berstatus OPEN.`,
        details: [],
      });
      setLabel('');
      setStartDate('');
      setEndDate('');
      setCutoffDate('');
      await queryClient.invalidateQueries({ queryKey: ['periods', contractId] });
    },
    onError: (error) => {
      setFeedback({
        severity: 'error',
        message: error instanceof ApiClientError ? error.message : 'Periode tidak dapat dibuat.',
        details: describeDetails(error instanceof ApiClientError ? error.details : undefined),
      });
    },
  });

  const updateMutation = useMutation({
    mutationFn: (current: EditState) =>
      apiFetch<BillingPeriod>(`/api/v1/periods/${current.period.id}`, {
        method: 'PATCH',
        body: {
          label: current.label.trim(),
          startDate: current.startDate.trim(),
          endDate: current.endDate.trim(),
          cutoffDate: current.cutoffDate.trim(),
        },
      }),
    onSuccess: async (updated) => {
      setEdit(null);
      setEditError(null);
      setFeedback({
        severity: 'success',
        message: `Periode ${updated.label} diperbarui.`,
        details: [],
      });
      await queryClient.invalidateQueries({ queryKey: ['periods', contractId] });
    },
    onError: (error) => {
      setEditError({
        message:
          error instanceof ApiClientError ? error.message : 'Periode tidak dapat diperbarui.',
        details: describeDetails(error instanceof ApiClientError ? error.details : undefined),
      });
    },
  });

  const closeMutation = useMutation({
    mutationFn: (period: BillingPeriod) =>
      apiFetch<BillingPeriod>(`/api/v1/periods/${period.id}/close`, {
        method: 'POST',
        headers: { 'Idempotency-Key': createIdempotencyKey('close-period') },
        body: { confirm: true },
      }),
    onSuccess: async (closed) => {
      setClosing(null);
      setCloseError(null);
      setFeedback({
        severity: 'success',
        message: `Periode ${closed.label} ditutup dan dikunci.`,
        details: [],
      });
      await queryClient.invalidateQueries({ queryKey: ['periods', contractId] });
    },
    onError: (error) => {
      setCloseError({
        message: error instanceof ApiClientError ? error.message : 'Periode tidak dapat ditutup.',
        details: describeDetails(error instanceof ApiClientError ? error.details : undefined),
      });
    },
  });

  function handleSubmit(event: FormEvent) {
    event.preventDefault();
    setFeedback(null);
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
          Masuk dulu untuk mengelola periode termin.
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
  const roles = meQuery.data?.activeOrganization?.roles ?? [];
  const canManage = roles.includes('FINANCE_AR') || roles.includes('CONTRACTOR_ADMIN');
  const canCreate = canManage && contract.status === 'ACTIVE';
  const periods = periodsQuery.data ?? [];
  const openPeriod = periods.find((period) => period.status === 'OPEN');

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
        PERIODE TERMIN
      </Typography>
      <Typography variant="h2" component="h1" sx={{ mb: 0.5 }}>
        {contract.number} — {contract.title}
      </Typography>
      <Typography color="text.secondary" sx={{ mb: 2 }}>
        Satu periode OPEN per kontrak; periode baru mulai setelah periode sebelumnya ditutup dan
        tanggal mulai harus setelah tanggal selesai periode terakhir.
      </Typography>
      <Stack direction="row" spacing={1} sx={{ mb: 3, flexWrap: 'wrap' }}>
        <Button component={Link} href={`/contracts/${contractId}`} variant="outlined" size="small">
          Kontrak & versi
        </Button>
        <Button
          component={Link}
          href={`/contracts/${contractId}/sov`}
          variant="outlined"
          size="small"
        >
          Editor SOV
        </Button>
      </Stack>

      <Stack spacing={2}>
        {feedback ? (
          <Alert severity={feedback.severity}>
            {feedback.message}
            {feedback.details.length > 0 ? (
              <Box component="ul" sx={{ m: 0, mt: 0.5, pl: 2.5 }}>
                {feedback.details.map((detail, index) => (
                  <li key={`${detail}-${index}`}>{detail}</li>
                ))}
              </Box>
            ) : null}
          </Alert>
        ) : null}

        {!canManage ? (
          <Alert severity="info" variant="outlined">
            Hanya Finance AR atau Contractor Admin yang dapat membuat, mengubah, dan menutup
            periode.
          </Alert>
        ) : null}
        {canManage && contract.status !== 'ACTIVE' ? (
          <Alert severity="info" variant="outlined">
            Periode baru hanya dapat dibuat saat kontrak berstatus ACTIVE.
          </Alert>
        ) : null}

        {canCreate ? (
          <Paper sx={{ p: 2.5 }}>
            <Typography variant="h3" component="h2" sx={{ mb: 1.5 }}>
              Buat periode baru
            </Typography>
            <Box component="form" onSubmit={handleSubmit} noValidate>
              <Stack spacing={2}>
                <Box
                  sx={{
                    display: 'grid',
                    gridTemplateColumns: { xs: '1fr', md: '2fr 1fr 1fr 1fr' },
                    gap: 2,
                  }}
                >
                  <TextField
                    label="Label periode"
                    value={label}
                    onChange={(event) => setLabel(event.target.value)}
                    placeholder="mis. Termin 1 — Januari 2026"
                    required
                    fullWidth
                  />
                  <TextField
                    label="Mulai"
                    value={startDate}
                    onChange={(event) => setStartDate(event.target.value)}
                    placeholder="YYYY-MM-DD"
                    required
                    fullWidth
                  />
                  <TextField
                    label="Selesai"
                    value={endDate}
                    onChange={(event) => setEndDate(event.target.value)}
                    placeholder="YYYY-MM-DD"
                    required
                    fullWidth
                  />
                  <TextField
                    label="Cutoff (opsional)"
                    value={cutoffDate}
                    onChange={(event) => setCutoffDate(event.target.value)}
                    placeholder="= selesai"
                    helperText="Tidak boleh di masa depan."
                    fullWidth
                  />
                </Box>
                <Box>
                  <Button type="submit" variant="contained" disabled={createMutation.isPending}>
                    {createMutation.isPending ? 'Membuat…' : 'Buat periode'}
                  </Button>
                </Box>
              </Stack>
            </Box>
          </Paper>
        ) : null}

        <Paper sx={{ p: 2.5 }}>
          <Stack
            direction={{ xs: 'column', sm: 'row' }}
            spacing={1}
            sx={{ justifyContent: 'space-between', alignItems: { sm: 'center' }, mb: 1.5 }}
          >
            <Typography variant="h3" component="h2">
              Daftar periode
            </Typography>
            {openPeriod ? (
              <Typography variant="body2" color="text.secondary">
                Periode OPEN: {openPeriod.label}
              </Typography>
            ) : null}
          </Stack>
          {periodsQuery.isError ? (
            <Alert severity="error">
              {periodsQuery.error instanceof ApiClientError
                ? periodsQuery.error.message
                : 'Daftar periode tidak dapat dimuat.'}
            </Alert>
          ) : null}
          {periodsQuery.isSuccess && periods.length === 0 ? (
            <Typography color="text.secondary">Belum ada periode termin.</Typography>
          ) : null}
          {periods.length > 0 ? (
            <TableContainer>
              <Table size="small" aria-label="Daftar periode termin">
                <TableHead>
                  <TableRow>
                    <TableCell align="right">Urutan</TableCell>
                    <TableCell>Label</TableCell>
                    <TableCell>Mulai</TableCell>
                    <TableCell>Selesai</TableCell>
                    <TableCell>Cutoff</TableCell>
                    <TableCell>Status</TableCell>
                    <TableCell align="right">Aksi</TableCell>
                  </TableRow>
                </TableHead>
                <TableBody>
                  {periods.map((period) => (
                    <TableRow key={period.id}>
                      <TableCell align="right">{period.sequence}</TableCell>
                      <TableCell>{period.label}</TableCell>
                      <TableCell>{period.startDate}</TableCell>
                      <TableCell>{period.endDate}</TableCell>
                      <TableCell>{period.cutoffDate}</TableCell>
                      <TableCell>
                        {period.status}
                        {period.closedAt
                          ? ` · ${new Date(period.closedAt).toLocaleDateString('id-ID')}`
                          : ''}
                      </TableCell>
                      <TableCell align="right">
                        <Stack direction="row" spacing={1} sx={{ justifyContent: 'flex-end' }}>
                          <Button
                            component={Link}
                            href={`/contracts/${contractId}/periods/${period.id}`}
                            size="small"
                          >
                            Buka
                          </Button>
                          {canManage && period.status === 'OPEN' ? (
                            <>
                              <Button
                                size="small"
                                onClick={() => {
                                  setEditError(null);
                                  setEdit({
                                    period,
                                    label: period.label,
                                    startDate: period.startDate,
                                    endDate: period.endDate,
                                    cutoffDate: period.cutoffDate,
                                  });
                                }}
                              >
                                Ubah
                              </Button>
                              <Button
                                size="small"
                                color="error"
                                onClick={() => {
                                  setCloseError(null);
                                  setClosing(period);
                                }}
                              >
                                Tutup periode
                              </Button>
                            </>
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
      </Stack>

      <Dialog
        open={edit !== null}
        onClose={() => {
          if (!updateMutation.isPending) {
            setEdit(null);
            setEditError(null);
          }
        }}
        maxWidth="sm"
        fullWidth
      >
        {edit ? (
          <>
            <DialogTitle>Ubah periode {edit.period.label}</DialogTitle>
            <DialogContent dividers>
              <Stack spacing={2} sx={{ pt: 1 }}>
                {editError ? (
                  <Alert severity="error">
                    {editError.message}
                    {editError.details.length > 0 ? (
                      <Box component="ul" sx={{ m: 0, mt: 0.5, pl: 2.5 }}>
                        {editError.details.map((detail, index) => (
                          <li key={`${detail}-${index}`}>{detail}</li>
                        ))}
                      </Box>
                    ) : null}
                  </Alert>
                ) : null}
                <TextField
                  label="Label"
                  value={edit.label}
                  onChange={(event) => setEdit({ ...edit, label: event.target.value })}
                  fullWidth
                />
                <Stack direction={{ xs: 'column', sm: 'row' }} spacing={2}>
                  <TextField
                    label="Mulai"
                    value={edit.startDate}
                    onChange={(event) => setEdit({ ...edit, startDate: event.target.value })}
                    fullWidth
                  />
                  <TextField
                    label="Selesai"
                    value={edit.endDate}
                    onChange={(event) => setEdit({ ...edit, endDate: event.target.value })}
                    fullWidth
                  />
                  <TextField
                    label="Cutoff"
                    value={edit.cutoffDate}
                    onChange={(event) => setEdit({ ...edit, cutoffDate: event.target.value })}
                    fullWidth
                  />
                </Stack>
              </Stack>
            </DialogContent>
            <DialogActions>
              <Button
                onClick={() => {
                  setEdit(null);
                  setEditError(null);
                }}
                disabled={updateMutation.isPending}
              >
                Batal
              </Button>
              <Button
                variant="contained"
                onClick={() => {
                  setEditError(null);
                  updateMutation.mutate(edit);
                }}
                disabled={updateMutation.isPending}
              >
                {updateMutation.isPending ? 'Menyimpan…' : 'Simpan'}
              </Button>
            </DialogActions>
          </>
        ) : null}
      </Dialog>

      <Dialog
        open={closing !== null}
        onClose={() => {
          if (!closeMutation.isPending) {
            setClosing(null);
            setCloseError(null);
          }
        }}
        maxWidth="sm"
        fullWidth
      >
        {closing ? (
          <>
            <DialogTitle>Tutup periode {closing.label}?</DialogTitle>
            <DialogContent dividers>
              <Stack spacing={2} sx={{ pt: 1 }}>
                {closeError ? (
                  <Alert severity="error">
                    {closeError.message}
                    {closeError.details.length > 0 ? (
                      <Box component="ul" sx={{ m: 0, mt: 0.5, pl: 2.5 }}>
                        {closeError.details.map((detail, index) => (
                          <li key={`${detail}-${index}`}>{detail}</li>
                        ))}
                      </Box>
                    ) : null}
                  </Alert>
                ) : null}
                <Typography variant="body2" color="text.secondary">
                  Penutupan bersifat final (tidak ada reopen di v1). Prasyarat: tidak ada pengajuan
                  aktif pada periode ini dan tidak ada dokumen yang masih diproses. Setelah ditutup,
                  seluruh data periode terkunci.
                </Typography>
              </Stack>
            </DialogContent>
            <DialogActions>
              <Button
                onClick={() => {
                  setClosing(null);
                  setCloseError(null);
                }}
                disabled={closeMutation.isPending}
              >
                Batal
              </Button>
              <Button
                variant="contained"
                color="error"
                onClick={() => {
                  setCloseError(null);
                  closeMutation.mutate(closing);
                }}
                disabled={closeMutation.isPending}
              >
                {closeMutation.isPending ? 'Menutup…' : 'Tutup periode & kunci'}
              </Button>
            </DialogActions>
          </>
        ) : null}
      </Dialog>
    </Box>
  );
}
