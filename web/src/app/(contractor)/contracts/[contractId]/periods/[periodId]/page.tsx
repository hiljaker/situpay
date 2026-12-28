'use client';

import { useState } from 'react';
import Link from 'next/link';
import { useParams, useRouter } from 'next/navigation';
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
import { ApiClientError, apiFetch } from '@/lib/api';
import { formatRupiah } from '@/lib/format';
import type { MeasurementView } from '@/lib/measurements';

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
  status: string;
  currentRevisionNo: number;
  createdAt: string;
  totals: {
    claimedCumValue: number;
    prevCertifiedCumValue: number;
    claimedCurrentValue: number;
  };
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
      ].filter((part): part is string => part !== null);
      return parts.length > 0 ? parts.join(' · ') : JSON.stringify(record);
    }
    return String(detail);
  });
}

export default function BillingPeriodDetailPage() {
  const params = useParams<{ contractId: string; periodId: string }>();
  const contractId = Array.isArray(params.contractId)
    ? (params.contractId[0] ?? '')
    : params.contractId;
  const periodId = Array.isArray(params.periodId) ? (params.periodId[0] ?? '') : params.periodId;
  const router = useRouter();
  const queryClient = useQueryClient();
  const [createDialog, setCreateDialog] = useState<{ note: string } | null>(null);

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
  const periodQuery = useQuery({
    queryKey: ['period', periodId],
    queryFn: () => apiFetch<BillingPeriod>(`/api/v1/periods/${periodId}`),
    enabled: meQuery.isSuccess && periodId.length > 0,
    retry: false,
  });
  const measurementsQuery = useQuery({
    queryKey: ['measurements', periodId],
    queryFn: () => apiFetch<MeasurementView[]>(`/api/v1/periods/${periodId}/measurements`),
    enabled: meQuery.isSuccess && periodId.length > 0,
    retry: false,
  });

  const applicationsQuery = useQuery({
    queryKey: ['payment-applications', contractId, periodId],
    queryFn: () =>
      apiFetch<PaymentApplicationSummary[]>(
        `/api/v1/contracts/${contractId}/payment-applications?periodId=${periodId}`,
      ),
    enabled: meQuery.isSuccess && periodId.length > 0,
    retry: false,
  });

  const createApplication = useMutation({
    mutationFn: () =>
      apiFetch<{ id: string }>(`/api/v1/periods/${periodId}/payment-applications`, {
        method: 'POST',
        body: {},
      }),
    onSuccess: async (created) => {
      await queryClient.invalidateQueries({
        queryKey: ['payment-applications', contractId, periodId],
      });
      router.push(`/contracts/${contractId}/payment-applications/${created.id}`);
    },
    onError: async () => {
      await queryClient.invalidateQueries({
        queryKey: ['payment-applications', contractId, periodId],
      });
    },
  });

  const createDraft = useMutation({
    mutationFn: (note: string) =>
      apiFetch<MeasurementView>(`/api/v1/periods/${periodId}/measurements`, {
        method: 'POST',
        body: note.trim().length > 0 ? { note: note.trim() } : {},
      }),
    onSuccess: async (created) => {
      setCreateDialog(null);
      await queryClient.invalidateQueries({ queryKey: ['measurements', periodId] });
      router.push(`/contracts/${contractId}/periods/${periodId}/measurements/${created.id}`);
    },
    onError: async () => {
      await queryClient.invalidateQueries({ queryKey: ['measurements', periodId] });
    },
  });

  if (meQuery.isLoading || periodQuery.isLoading) {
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
          Masuk dulu untuk membuka periode termin.
        </Alert>
        <Button component={Link} href="/login" variant="contained">
          Masuk
        </Button>
      </Box>
    );
  }

  if (periodQuery.isError) {
    return (
      <Box sx={{ maxWidth: 640, mx: 'auto', px: 2, py: 6 }}>
        <Alert severity="error">
          {periodQuery.error instanceof ApiClientError
            ? periodQuery.error.message
            : 'Periode tidak dapat dimuat.'}
        </Alert>
        <Button component={Link} href={`/contracts/${contractId}/periods`} sx={{ mt: 2 }}>
          Kembali ke daftar periode
        </Button>
      </Box>
    );
  }

  const period = periodQuery.data;
  if (!period) {
    return null;
  }
  const contract = contractQuery.data;
  const roles = meQuery.data?.activeOrganization?.roles ?? [];
  const canWrite = roles.includes('QS_ENGINEER') || roles.includes('PROJECT_MANAGER');
  const measurements = measurementsQuery.data ?? [];
  const draft = measurements.find((measurement) => measurement.status === 'DRAFT');
  const applications = applicationsQuery.data ?? [];
  const activeApplication = applications.find((application) =>
    ['DRAFT', 'INTERNAL_REVIEW', 'CHANGES_REQUESTED', 'OWNER_REVIEW', 'CERTIFIED'].includes(
      application.status,
    ),
  );
  const hasConfirmedMeasurement = measurements.some(
    (measurement) => measurement.status === 'CONFIRMED',
  );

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
        PERIODE {period.sequence} — {period.status}
      </Typography>
      <Typography variant="h2" component="h1" sx={{ mb: 0.5 }}>
        {period.label}
      </Typography>
      <Typography color="text.secondary" sx={{ mb: 2 }}>
        {contract ? `${contract.number} — ${contract.title} · ` : ''}
        {period.startDate} s.d. {period.endDate} · cutoff {period.cutoffDate}
        {period.closedAt ? ` · ditutup ${new Date(period.closedAt).toLocaleString('id-ID')}` : ''}
      </Typography>
      <Stack direction="row" spacing={1} sx={{ mb: 3, flexWrap: 'wrap' }}>
        <Button
          component={Link}
          href={`/contracts/${contractId}/periods`}
          variant="outlined"
          size="small"
        >
          Daftar periode
        </Button>
        <Button component={Link} href={`/contracts/${contractId}`} variant="outlined" size="small">
          Kontrak & versi
        </Button>
      </Stack>

      <Stack spacing={2}>
        {period.status === 'CLOSED' ? (
          <Alert severity="info">
            Periode sudah ditutup dan seluruh data pengukuran terkunci. Data terlambat masuk ke
            periode berikutnya.
          </Alert>
        ) : null}
        {createDraft.isError ? (
          <Alert severity="error">
            {createDraft.error instanceof ApiClientError
              ? createDraft.error.message
              : 'Draft pengukuran tidak dapat dibuat.'}
            {createDraft.error instanceof ApiClientError && createDraft.error.details ? (
              <Box component="ul" sx={{ m: 0, mt: 0.5, pl: 2.5 }}>
                {describeDetails(createDraft.error.details).map((detail, index) => (
                  <li key={`${detail}-${index}`}>{detail}</li>
                ))}
              </Box>
            ) : null}
          </Alert>
        ) : null}

        {period.status === 'OPEN' && canWrite ? (
          <Paper sx={{ p: 2.5 }}>
            <Stack
              direction={{ xs: 'column', sm: 'row' }}
              spacing={1.5}
              sx={{ justifyContent: 'space-between', alignItems: { sm: 'center' } }}
            >
              <Box>
                <Typography variant="h3" component="h2" sx={{ mb: 0.5 }}>
                  Pengukuran progres (opname)
                </Typography>
                <Typography variant="body2" color="text.secondary">
                  {draft
                    ? `Draft revisi ${draft.revisionNo} masih terbuka dan dapat diubah.`
                    : 'Buat draft baru; nilai kumulatif diisi QS, dikonfirmasi PM.'}
                </Typography>
              </Box>
              {draft ? (
                <Button
                  component={Link}
                  href={`/contracts/${contractId}/periods/${periodId}/measurements/${draft.id}`}
                  variant="contained"
                  size="small"
                >
                  Buka draft revisi {draft.revisionNo}
                </Button>
              ) : (
                <Button
                  variant="contained"
                  size="small"
                  onClick={() => {
                    createDraft.reset();
                    setCreateDialog({ note: '' });
                  }}
                  disabled={createDraft.isPending}
                >
                  {measurements.some((measurement) => measurement.status === 'CONFIRMED')
                    ? 'Buat revisi pengukuran'
                    : 'Buat draft pengukuran'}
                </Button>
              )}
            </Stack>
          </Paper>
        ) : null}

        <Paper sx={{ p: 2.5 }}>
          <Typography variant="h3" component="h2" sx={{ mb: 1.5 }}>
            Revisi pengukuran
          </Typography>
          {measurementsQuery.isError ? (
            <Alert severity="error">
              {measurementsQuery.error instanceof ApiClientError
                ? measurementsQuery.error.message
                : 'Daftar pengukuran tidak dapat dimuat.'}
            </Alert>
          ) : null}
          {measurementsQuery.isSuccess && measurements.length === 0 ? (
            <Typography color="text.secondary">Belum ada pengukuran pada periode ini.</Typography>
          ) : null}
          {measurements.length > 0 ? (
            <TableContainer>
              <Table size="small" aria-label="Revisi pengukuran periode">
                <TableHead>
                  <TableRow>
                    <TableCell align="right">Revisi</TableCell>
                    <TableCell>Status</TableCell>
                    <TableCell align="right">Versi kontrak</TableCell>
                    <TableCell align="right">Earned kumulatif</TableCell>
                    <TableCell>Catatan</TableCell>
                    <TableCell>Diperbarui</TableCell>
                    <TableCell align="right">Aksi</TableCell>
                  </TableRow>
                </TableHead>
                <TableBody>
                  {measurements.map((measurement) => (
                    <TableRow key={measurement.id}>
                      <TableCell align="right">{measurement.revisionNo}</TableCell>
                      <TableCell>{measurement.status}</TableCell>
                      <TableCell align="right">v{measurement.contractVersionNo}</TableCell>
                      <TableCell align="right" sx={{ fontFamily: 'var(--font-mono)' }}>
                        {formatRupiah(measurement.totalEarned)}
                      </TableCell>
                      <TableCell>{measurement.note ?? '—'}</TableCell>
                      <TableCell>
                        {new Date(measurement.updatedAt).toLocaleString('id-ID')}
                      </TableCell>
                      <TableCell align="right">
                        <Button
                          component={Link}
                          href={`/contracts/${contractId}/periods/${periodId}/measurements/${measurement.id}`}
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

        <Paper sx={{ p: 2.5 }}>
          <Stack
            direction={{ xs: 'column', sm: 'row' }}
            spacing={1.5}
            sx={{ justifyContent: 'space-between', alignItems: { sm: 'center' }, mb: 1.5 }}
          >
            <Box>
              <Typography variant="h3" component="h2" sx={{ mb: 0.5 }}>
                Pengajuan pembayaran
              </Typography>
              <Typography variant="body2" color="text.secondary">
                Draft dibuat dari pengukuran CONFIRMED dan prefill klaim = earned. Satu pengajuan
                aktif per periode.
              </Typography>
            </Box>
            {canWrite &&
            period.status === 'OPEN' &&
            hasConfirmedMeasurement &&
            !activeApplication ? (
              <Button
                variant="contained"
                size="small"
                onClick={() => createApplication.mutate()}
                disabled={createApplication.isPending}
              >
                {createApplication.isPending ? 'Membuat draft…' : 'Buat draft pengajuan'}
              </Button>
            ) : null}
            {activeApplication ? (
              <Button
                component={Link}
                href={`/contracts/${contractId}/payment-applications/${activeApplication.id}`}
                variant="outlined"
                size="small"
              >
                Buka {activeApplication.number}
              </Button>
            ) : null}
          </Stack>
          {createApplication.isError ? (
            <Alert severity="error" sx={{ mb: 1.5 }}>
              {createApplication.error instanceof ApiClientError
                ? createApplication.error.message
                : 'Draft pengajuan tidak dapat dibuat.'}
            </Alert>
          ) : null}
          {applicationsQuery.isError ? (
            <Alert severity="error">
              {applicationsQuery.error instanceof ApiClientError
                ? applicationsQuery.error.message
                : 'Daftar pengajuan tidak dapat dimuat.'}
            </Alert>
          ) : null}
          {applicationsQuery.isSuccess && applications.length === 0 ? (
            <Typography color="text.secondary">Belum ada pengajuan pada periode ini.</Typography>
          ) : null}
          {applications.length > 0 ? (
            <TableContainer>
              <Table size="small" aria-label="Pengajuan pembayaran periode">
                <TableHead>
                  <TableRow>
                    <TableCell>Nomor</TableCell>
                    <TableCell>Status</TableCell>
                    <TableCell align="right">Revisi</TableCell>
                    <TableCell align="right">Klaim kumulatif</TableCell>
                    <TableCell align="right">Klaim periode</TableCell>
                    <TableCell align="right">Aksi</TableCell>
                  </TableRow>
                </TableHead>
                <TableBody>
                  {applications.map((application) => (
                    <TableRow key={application.id}>
                      <TableCell sx={{ fontFamily: 'var(--font-mono)', fontSize: '0.8125rem' }}>
                        {application.number}
                      </TableCell>
                      <TableCell>{application.status}</TableCell>
                      <TableCell align="right">{application.currentRevisionNo}</TableCell>
                      <TableCell align="right" sx={{ fontFamily: 'var(--font-mono)' }}>
                        {formatRupiah(application.totals.claimedCumValue)}
                      </TableCell>
                      <TableCell align="right" sx={{ fontFamily: 'var(--font-mono)' }}>
                        {formatRupiah(application.totals.claimedCurrentValue)}
                      </TableCell>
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
      </Stack>

      <Dialog
        open={createDialog !== null}
        onClose={() => {
          if (!createDraft.isPending) {
            setCreateDialog(null);
          }
        }}
        maxWidth="sm"
        fullWidth
      >
        {createDialog ? (
          <>
            <DialogTitle>
              {measurements.some((measurement) => measurement.status === 'CONFIRMED')
                ? 'Buat revisi pengukuran'
                : 'Buat draft pengukuran'}
            </DialogTitle>
            <DialogContent dividers>
              <Stack spacing={2} sx={{ pt: 1 }}>
                {createDraft.isError ? (
                  <Alert severity="error">
                    {createDraft.error instanceof ApiClientError
                      ? createDraft.error.message
                      : 'Draft pengukuran tidak dapat dibuat.'}
                    {createDraft.error instanceof ApiClientError && createDraft.error.details ? (
                      <Box component="ul" sx={{ m: 0, mt: 0.5, pl: 2.5 }}>
                        {describeDetails(createDraft.error.details).map((detail, index) => (
                          <li key={`${detail}-${index}`}>{detail}</li>
                        ))}
                      </Box>
                    ) : null}
                  </Alert>
                ) : null}
                <Typography variant="body2" color="text.secondary">
                  Baris akan diprefill dari pengukuran CONFIRMED sebelumnya (atau 0 untuk item
                  baru). Nilai kumulatif tetap dapat diubah selama periode OPEN.
                </Typography>
                <TextField
                  label="Catatan revisi (opsional)"
                  value={createDialog.note}
                  onChange={(event) =>
                    setCreateDialog({ ...createDialog, note: event.target.value })
                  }
                  multiline
                  minRows={2}
                  helperText="Wajib minimal 10 karakter bila revisi menurunkan nilai item."
                  fullWidth
                />
              </Stack>
            </DialogContent>
            <DialogActions>
              <Button onClick={() => setCreateDialog(null)} disabled={createDraft.isPending}>
                Batal
              </Button>
              <Button
                variant="contained"
                onClick={() => createDraft.mutate(createDialog.note)}
                disabled={createDraft.isPending}
              >
                {createDraft.isPending ? 'Membuat…' : 'Buat draft'}
              </Button>
            </DialogActions>
          </>
        ) : null}
      </Dialog>
    </Box>
  );
}
