'use client';

import { useState } from 'react';
import Link from 'next/link';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Alert,
  Box,
  Button,
  Chip,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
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
import { ApiClientError, apiFetch, createIdempotencyKey } from '@/lib/api';
import { describeApiDetails } from '@/lib/api-details';

interface MeResponse {
  user: { id: string; email: string; name: string };
  activeOrganization: { id: string; name: string; type: string; roles: string[] } | null;
}

interface ContractHeader {
  id: string;
  number: string;
  title: string;
}

type HandoverKind = 'PHO' | 'FHO';
type HandoverStatus = 'PENDING_OWNER' | 'CONFIRMED' | 'REJECTED';
type OwnerDecision = 'APPROVE' | 'REJECT';

interface HandoverEventView {
  id: string;
  contractId: string;
  kind: HandoverKind;
  eventDate: string;
  note: string | null;
  status: HandoverStatus;
  createdByUserId: string | null;
  createdAt: string;
  confirmedByUserId: string | null;
  confirmedAt: string | null;
  rejectionComment: string | null;
}

interface DecisionDialogState {
  event: HandoverEventView;
  decision: OwnerDecision;
  comment: string;
}

const KIND_LABELS: Record<HandoverKind, string> = {
  PHO: 'PHO — Provisional Hand Over',
  FHO: 'FHO — Final Hand Over',
};

const STATUS_LABELS: Record<HandoverStatus, string> = {
  PENDING_OWNER: 'Menunggu owner',
  CONFIRMED: 'Terkonfirmasi',
  REJECTED: 'Ditolak',
};

function ErrorAlert({ error }: { error: { message: string; details: string[] } | null }) {
  if (!error) {
    return null;
  }
  return (
    <Alert severity="error" sx={{ mb: 2 }}>
      {error.message}
      {error.details.length > 0 ? (
        <Box component="ul" sx={{ m: 0, mt: 0.5, pl: 2.5 }}>
          {error.details.map((detail, index) => (
            <li key={`${detail}-${index}`}>{detail}</li>
          ))}
        </Box>
      ) : null}
    </Alert>
  );
}

export function HandoverEvents({
  contractId,
  variant,
}: {
  contractId: string;
  variant: 'contractor' | 'owner';
}) {
  const queryClient = useQueryClient();
  const basePath =
    variant === 'owner' ? `/portal/contracts/${contractId}` : `/contracts/${contractId}`;
  const [kind, setKind] = useState<HandoverKind>('PHO');
  const [eventDate, setEventDate] = useState('');
  const [note, setNote] = useState('');
  const [formError, setFormError] = useState<{ message: string; details: string[] } | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [dialog, setDialog] = useState<DecisionDialogState | null>(null);
  const [dialogError, setDialogError] = useState<{ message: string; details: string[] } | null>(
    null,
  );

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
  const eventsQuery = useQuery({
    queryKey: ['handover-events', contractId],
    queryFn: () => apiFetch<HandoverEventView[]>(`/api/v1/contracts/${contractId}/handover-events`),
    enabled: meQuery.isSuccess && contractId.length > 0,
    retry: false,
  });

  const createMutation = useMutation({
    mutationFn: () =>
      apiFetch<HandoverEventView>(`/api/v1/contracts/${contractId}/handover-events`, {
        method: 'POST',
        headers: { 'Idempotency-Key': createIdempotencyKey('handover-event') },
        body: {
          kind,
          eventDate: eventDate.trim(),
          ...(note.trim().length > 0 ? { note: note.trim() } : {}),
        },
      }),
    onSuccess: async (created) => {
      setFormError(null);
      setEventDate('');
      setNote('');
      setNotice(
        `Event ${created.kind} tanggal ${created.eventDate} dicatat dan menunggu konfirmasi owner.`,
      );
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ['handover-events', contractId] }),
        queryClient.invalidateQueries({ queryKey: ['portal-pending-handovers'] }),
      ]);
    },
    onError: (error) => {
      setNotice(null);
      setFormError({
        message:
          error instanceof ApiClientError ? error.message : 'Event PHO/FHO tidak dapat dicatat.',
        details: describeApiDetails(error instanceof ApiClientError ? error.details : undefined),
      });
    },
  });

  const decideMutation = useMutation({
    mutationFn: (current: DecisionDialogState) =>
      apiFetch<HandoverEventView>(`/api/v1/handover-events/${current.event.id}/owner-decision`, {
        method: 'POST',
        headers: { 'Idempotency-Key': createIdempotencyKey('handover-decision') },
        body: {
          decision: current.decision,
          ...(current.comment.trim().length > 0 ? { comment: current.comment.trim() } : {}),
        },
      }),
    onSuccess: async (updated) => {
      setDialog(null);
      setDialogError(null);
      setNotice(
        updated.status === 'CONFIRMED'
          ? `Event ${updated.kind} tanggal ${updated.eventDate} dikonfirmasi.`
          : `Event ${updated.kind} tanggal ${updated.eventDate} ditolak.`,
      );
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ['handover-events', contractId] }),
        queryClient.invalidateQueries({ queryKey: ['portal-pending-handovers'] }),
      ]);
    },
    onError: async (error) => {
      setDialogError({
        message:
          error instanceof ApiClientError ? error.message : 'Keputusan tidak dapat disimpan.',
        details: describeApiDetails(error instanceof ApiClientError ? error.details : undefined),
      });
      if (
        error instanceof ApiClientError &&
        (error.code === 'HANDOVER_ALREADY_CONFIRMED' ||
          error.code === 'HANDOVER_STATE_CONFLICT' ||
          error.code === 'HANDOVER_SEQUENCE_INVALID')
      ) {
        await queryClient.invalidateQueries({ queryKey: ['handover-events', contractId] });
      }
    },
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
          Masuk dulu untuk melihat event PHO/FHO.
        </Alert>
        <Button component={Link} href="/login" variant="contained">
          Masuk
        </Button>
      </Box>
    );
  }

  if (eventsQuery.isError) {
    return (
      <Box sx={{ maxWidth: 640, mx: 'auto', px: 2, py: 6 }}>
        <Alert severity="error">
          {eventsQuery.error instanceof ApiClientError
            ? eventsQuery.error.message
            : 'Event PHO/FHO tidak dapat dimuat.'}
        </Alert>
        <Button component={Link} href={basePath} sx={{ mt: 2 }}>
          Kembali ke kontrak
        </Button>
      </Box>
    );
  }

  const contract = contractQuery.data;
  const events = eventsQuery.data ?? [];
  const roles = meQuery.data?.activeOrganization?.roles ?? [];
  const canRecord =
    variant === 'contractor' && (roles.includes('PROJECT_MANAGER') || roles.includes('FINANCE_AR'));
  const canDecideRole = variant === 'owner' && roles.includes('OWNER_REVIEWER');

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
        {variant === 'owner' ? 'PORTAL OWNER — SERAH TERIMA PHO/FHO' : 'SERAH TERIMA PHO/FHO'}
      </Typography>
      <Typography variant="h2" component="h1" sx={{ mb: 0.5 }}>
        {contract ? `${contract.number} — ${contract.title}` : 'Event PHO/FHO'}
      </Typography>
      <Typography color="text.secondary" sx={{ mb: 2 }}>
        PHO harus tercatat sebelum FHO dan tanggal FHO tidak boleh lebih awal dari PHO. Hanya ada
        satu event aktif per jenis; event yang ditolak dapat diganti event baru. Event CONFIRMED
        tidak dapat diubah.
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
            href={`/contracts/${contractId}/position`}
            variant="outlined"
            size="small"
          >
            Posisi & underbilling
          </Button>
        )}
      </Stack>

      <Stack spacing={2}>
        {notice ? <Alert severity="success">{notice}</Alert> : null}

        {variant === 'contractor' && !canRecord ? (
          <Alert severity="info" variant="outlined">
            Hanya Project Manager atau Finance AR yang dapat mencatat event PHO/FHO.
          </Alert>
        ) : null}

        {canRecord ? (
          <Paper sx={{ p: 2.5 }}>
            <Typography variant="h3" component="h2" sx={{ mb: 1 }}>
              Catat event serah terima
            </Typography>
            <Typography color="text.secondary" sx={{ mb: 2 }}>
              Event tercatat sebagai PENDING_OWNER dan menunggu keputusan Owner Reviewer di portal.
            </Typography>
            <ErrorAlert error={formError} />
            <Box
              sx={{
                display: 'grid',
                gridTemplateColumns: { xs: '1fr', md: '1fr 1fr' },
                gap: 2,
                mb: 2,
              }}
            >
              <TextField
                select
                label="Jenis event"
                value={kind}
                onChange={(event) => setKind(event.target.value as HandoverKind)}
                fullWidth
              >
                <MenuItem value="PHO">{KIND_LABELS.PHO}</MenuItem>
                <MenuItem value="FHO">{KIND_LABELS.FHO}</MenuItem>
              </TextField>
              <TextField
                label="Tanggal event"
                value={eventDate}
                onChange={(event) => setEventDate(event.target.value)}
                placeholder="YYYY-MM-DD"
                helperText="Format YYYY-MM-DD; untuk FHO harus ≥ tanggal PHO."
                fullWidth
              />
            </Box>
            <TextField
              label="Catatan (opsional)"
              value={note}
              onChange={(event) => setNote(event.target.value)}
              multiline
              minRows={2}
              fullWidth
            />
            <Box sx={{ mt: 2 }}>
              <Button
                variant="contained"
                disabled={createMutation.isPending || eventDate.trim().length === 0}
                onClick={() => {
                  setFormError(null);
                  setNotice(null);
                  createMutation.mutate();
                }}
              >
                {createMutation.isPending ? 'Menyimpan…' : 'Catat event'}
              </Button>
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
              Riwayat event PHO/FHO
            </Typography>
            <Typography variant="body2" color="text.secondary">
              {events.length} event
            </Typography>
          </Stack>
          {eventsQuery.isLoading ? (
            <Typography color="text.secondary">Memuat event…</Typography>
          ) : null}
          {eventsQuery.isSuccess && events.length === 0 ? (
            <Typography color="text.secondary">Belum ada event PHO/FHO.</Typography>
          ) : null}
          {events.length > 0 ? (
            <TableContainer>
              <Table size="small" aria-label="Riwayat event PHO/FHO">
                <TableHead>
                  <TableRow>
                    <TableCell>Jenis</TableCell>
                    <TableCell>Tanggal</TableCell>
                    <TableCell>Status</TableCell>
                    <TableCell>Catatan</TableCell>
                    <TableCell>Keputusan owner</TableCell>
                    {canDecideRole ? <TableCell align="right">Aksi</TableCell> : null}
                  </TableRow>
                </TableHead>
                <TableBody>
                  {events.map((event) => (
                    <TableRow key={event.id}>
                      <TableCell>{KIND_LABELS[event.kind]}</TableCell>
                      <TableCell>{event.eventDate}</TableCell>
                      <TableCell>
                        <Chip
                          size="small"
                          label={STATUS_LABELS[event.status]}
                          color={
                            event.status === 'CONFIRMED'
                              ? 'success'
                              : event.status === 'REJECTED'
                                ? 'error'
                                : 'warning'
                          }
                        />
                      </TableCell>
                      <TableCell>{event.note ?? '—'}</TableCell>
                      <TableCell>
                        {event.status === 'CONFIRMED' && event.confirmedAt
                          ? `Dikonfirmasi ${new Date(event.confirmedAt).toLocaleString('id-ID')}`
                          : event.status === 'REJECTED'
                            ? (event.rejectionComment ?? 'Ditolak owner')
                            : '—'}
                      </TableCell>
                      {canDecideRole ? (
                        <TableCell align="right">
                          {event.status === 'PENDING_OWNER' ? (
                            <Stack direction="row" spacing={1} sx={{ justifyContent: 'flex-end' }}>
                              <Button
                                size="small"
                                variant="contained"
                                onClick={() => {
                                  setDialogError(null);
                                  setDialog({ event, decision: 'APPROVE', comment: '' });
                                }}
                              >
                                Konfirmasi
                              </Button>
                              <Button
                                size="small"
                                color="error"
                                variant="outlined"
                                onClick={() => {
                                  setDialogError(null);
                                  setDialog({ event, decision: 'REJECT', comment: '' });
                                }}
                              >
                                Tolak
                              </Button>
                            </Stack>
                          ) : (
                            '—'
                          )}
                        </TableCell>
                      ) : null}
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </TableContainer>
          ) : null}
        </Paper>
      </Stack>

      <Dialog
        open={dialog !== null}
        onClose={() => {
          if (!decideMutation.isPending) {
            setDialog(null);
            setDialogError(null);
          }
        }}
        maxWidth="sm"
        fullWidth
      >
        {dialog ? (
          <>
            <DialogTitle>
              {dialog.decision === 'APPROVE' ? 'Konfirmasi' : 'Tolak'} event {dialog.event.kind}{' '}
              {dialog.event.eventDate}
            </DialogTitle>
            <DialogContent dividers>
              <Stack spacing={2} sx={{ pt: 1 }}>
                <ErrorAlert error={dialogError} />
                <Typography variant="body2" color="text.secondary">
                  {dialog.decision === 'APPROVE'
                    ? dialog.event.kind === 'FHO'
                      ? 'FHO hanya dapat dikonfirmasi setelah PHO terkonfirmasi. Komentar opsional.'
                      : 'Komentar opsional. Konfirmasi PHO membuka pencatatan/konfirmasi FHO.'
                    : 'Komentar wajib diisi sebagai alasan penolakan. Event yang ditolak dapat diganti event baru.'}
                </Typography>
                <TextField
                  label="Komentar"
                  value={dialog.comment}
                  onChange={(event) => setDialog({ ...dialog, comment: event.target.value })}
                  multiline
                  minRows={3}
                  required={dialog.decision === 'REJECT'}
                  fullWidth
                />
              </Stack>
            </DialogContent>
            <DialogActions>
              <Button
                onClick={() => {
                  setDialog(null);
                  setDialogError(null);
                }}
                disabled={decideMutation.isPending}
              >
                Batal
              </Button>
              <Button
                variant="contained"
                color={dialog.decision === 'REJECT' ? 'error' : 'primary'}
                disabled={
                  decideMutation.isPending ||
                  (dialog.decision === 'REJECT' && dialog.comment.trim().length === 0)
                }
                onClick={() => {
                  setDialogError(null);
                  decideMutation.mutate(dialog);
                }}
              >
                {decideMutation.isPending
                  ? 'Menyimpan…'
                  : dialog.decision === 'APPROVE'
                    ? 'Konfirmasi event'
                    : 'Tolak event'}
              </Button>
            </DialogActions>
          </>
        ) : null}
      </Dialog>
    </Box>
  );
}
