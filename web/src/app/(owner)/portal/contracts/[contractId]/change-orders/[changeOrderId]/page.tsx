'use client';

import { useState } from 'react';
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
import { CHANGE_ORDER_STATUS_LABELS, type ChangeOrder } from '@/lib/change-orders';
import { formatNumber, formatRupiah } from '@/lib/format';
import { formatPolicyDetail } from '@/lib/policy';

interface MeResponse {
  user: { id: string; email: string; name: string };
  activeOrganization: { id: string; name: string; type: string; roles: string[] } | null;
}

interface ContractHeader {
  id: string;
  number: string;
  title: string;
}

type Decision = 'APPROVE' | 'REQUEST_CHANGES' | 'REJECT';

interface DecisionDialogState {
  decision: Decision;
  comment: string;
}

const DECISION_TITLES: Record<Decision, string> = {
  APPROVE: 'Setujui addendum',
  REQUEST_CHANGES: 'Minta perubahan addendum',
  REJECT: 'Tolak addendum',
};

function detailLines(details: unknown[] | undefined): string[] {
  if (!details) {
    return [];
  }
  return details.map((detail) => formatPolicyDetail(detail));
}

export default function OwnerChangeOrderDetailPage() {
  const params = useParams<{ contractId: string; changeOrderId: string }>();
  const contractId = Array.isArray(params.contractId)
    ? (params.contractId[0] ?? '')
    : params.contractId;
  const changeOrderId = Array.isArray(params.changeOrderId)
    ? (params.changeOrderId[0] ?? '')
    : params.changeOrderId;
  const queryClient = useQueryClient();
  const [dialog, setDialog] = useState<DecisionDialogState | null>(null);
  const [dialogError, setDialogError] = useState<{ message: string; details: string[] } | null>(
    null,
  );
  const [notice, setNotice] = useState<string | null>(null);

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
  const orderQuery = useQuery({
    queryKey: ['change-order', changeOrderId],
    queryFn: () => apiFetch<ChangeOrder>(`/api/v1/change-orders/${changeOrderId}`),
    enabled: meQuery.isSuccess && changeOrderId.length > 0,
    retry: false,
  });

  const decideMutation = useMutation({
    mutationFn: (current: DecisionDialogState) =>
      apiFetch<ChangeOrder>(`/api/v1/change-orders/${changeOrderId}/owner-decision`, {
        method: 'POST',
        headers: { 'Idempotency-Key': createIdempotencyKey('owner-decision') },
        body: { decision: current.decision, comment: current.comment.trim() },
      }),
    onSuccess: async (updated) => {
      setDialog(null);
      setDialogError(null);
      queryClient.setQueryData(['change-order', changeOrderId], updated);
      setNotice(
        updated.status === 'APPROVED'
          ? 'Addendum disetujui. Kontrak mendapat versi baru dan draft pengajuan lama ditandai stale.'
          : updated.status === 'CHANGES_REQUESTED'
            ? 'Permintaan perubahan terkirim ke kontraktor.'
            : 'Addendum ditolak.',
      );
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ['change-order', changeOrderId] }),
        queryClient.invalidateQueries({ queryKey: ['contract', contractId] }),
        queryClient.invalidateQueries({ queryKey: ['change-orders', contractId] }),
        queryClient.invalidateQueries({ queryKey: ['contract-version-sov', contractId] }),
        queryClient.invalidateQueries({ queryKey: ['portal-pending-addenda'] }),
      ]);
    },
    onError: async (error) => {
      setDialogError({
        message:
          error instanceof ApiClientError ? error.message : 'Keputusan tidak dapat disimpan.',
        details: detailLines(error instanceof ApiClientError ? error.details : undefined),
      });
      if (error instanceof ApiClientError && error.code === 'CHANGE_ORDER_NOT_IN_OWNER_REVIEW') {
        await queryClient.invalidateQueries({ queryKey: ['change-order', changeOrderId] });
      }
    },
  });

  if (meQuery.isLoading) {
    return (
      <Box sx={{ maxWidth: 1000, mx: 'auto', px: 2, py: 5 }}>
        <Typography color="text.secondary">Memuat…</Typography>
      </Box>
    );
  }

  if (meQuery.isError) {
    return (
      <Box sx={{ maxWidth: 560, mx: 'auto', px: 2, py: 6 }}>
        <Alert severity="info" sx={{ mb: 2 }}>
          Masuk dengan akun owner untuk melihat addendum.
        </Alert>
        <Button component={Link} href="/login" variant="contained">
          Masuk
        </Button>
      </Box>
    );
  }

  if (orderQuery.isError) {
    return (
      <Box sx={{ maxWidth: 640, mx: 'auto', px: 2, py: 6 }}>
        <Alert severity="error">
          {orderQuery.error instanceof ApiClientError
            ? orderQuery.error.message
            : 'Addendum tidak dapat dimuat.'}
        </Alert>
        <Button component={Link} href={`/portal/contracts/${contractId}`} sx={{ mt: 2 }}>
          Kembali ke kontrak
        </Button>
      </Box>
    );
  }

  const order = orderQuery.data;
  if (!order) {
    return null;
  }
  const roles = meQuery.data?.activeOrganization?.roles ?? [];
  const isOwnerReviewer = roles.includes('OWNER_REVIEWER');
  const canDecide = isOwnerReviewer && order.status === 'OWNER_REVIEW';
  const contract = contractQuery.data;

  return (
    <Box sx={{ maxWidth: 1000, mx: 'auto', px: 2, py: { xs: 4, md: 5 } }}>
      <Typography
        sx={{
          fontFamily: 'var(--font-mono)',
          fontSize: '0.75rem',
          letterSpacing: '0.08em',
          color: 'secondary.main',
          mb: 1,
        }}
      >
        ADDENDUM — {CHANGE_ORDER_STATUS_LABELS[order.status].toUpperCase()}
      </Typography>
      <Typography variant="h2" component="h1" sx={{ mb: 0.5 }}>
        {order.number} — {order.title}
      </Typography>
      <Typography color="text.secondary" sx={{ mb: 2 }}>
        {contract ? `Kontrak ${contract.number} — ${contract.title} · ` : ''}
        Revisi {order.revisionNo} · efektif {order.effectiveDate ?? 'belum ditentukan'} · dampak
        nilai {formatRupiah(order.totalAmount)}
      </Typography>
      <Stack direction="row" spacing={1} sx={{ mb: 3, flexWrap: 'wrap' }}>
        <Button
          component={Link}
          href={`/portal/contracts/${contractId}`}
          variant="outlined"
          size="small"
        >
          Kembali ke kontrak & versi
        </Button>
      </Stack>

      <Stack spacing={2}>
        {notice ? <Alert severity="success">{notice}</Alert> : null}

        {order.status === 'OWNER_REVIEW' && !canDecide ? (
          <Alert severity="info">
            Addendum menunggu keputusan Owner Reviewer. Akun Anda hanya dapat melihat.
          </Alert>
        ) : null}
        {canDecide ? (
          <Paper sx={{ p: 2.5 }}>
            <Typography variant="h3" component="h2" sx={{ mb: 1 }}>
              Keputusan owner
            </Typography>
            <Typography color="text.secondary" sx={{ mb: 2 }}>
              Persetujuan membuat versi kontrak dan item SOV baru; item lama tidak berubah. Jika
              variasi melebihi cap kebijakan dengan penegakan BLOCK, persetujuan ditolak.
            </Typography>
            <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1.5}>
              <Button
                variant="contained"
                onClick={() => {
                  setDialogError(null);
                  setDialog({ decision: 'APPROVE', comment: '' });
                }}
              >
                Setujui
              </Button>
              <Button
                variant="outlined"
                onClick={() => {
                  setDialogError(null);
                  setDialog({ decision: 'REQUEST_CHANGES', comment: '' });
                }}
              >
                Minta perubahan
              </Button>
              <Button
                variant="outlined"
                color="error"
                onClick={() => {
                  setDialogError(null);
                  setDialog({ decision: 'REJECT', comment: '' });
                }}
              >
                Tolak
              </Button>
            </Stack>
          </Paper>
        ) : null}

        {order.status === 'CHANGES_REQUESTED' ? (
          <Alert severity="warning">
            Perubahan diminta
            {order.ownerDecisionComment ? `: "${order.ownerDecisionComment}"` : ''}. Menunggu revisi
            dari kontraktor.
          </Alert>
        ) : null}
        {order.status === 'APPROVED' ? (
          <Alert severity="success">
            Disetujui{order.ownerDecisionComment ? `: "${order.ownerDecisionComment}"` : ''}.
            Kontrak telah memiliki versi baru dengan item dari addendum ini.
          </Alert>
        ) : null}
        {order.status === 'REJECTED' ? (
          <Alert severity="error">
            Ditolak{order.ownerDecisionComment ? `: "${order.ownerDecisionComment}"` : ''}.
          </Alert>
        ) : null}
        {order.status === 'CANCELLED' ? (
          <Alert severity="info">Addendum dibatalkan oleh kontraktor.</Alert>
        ) : null}

        {order.ownerDecidedAt ? (
          <Typography variant="body2" color="text.secondary">
            Keputusan owner dicatat pada {new Date(order.ownerDecidedAt).toLocaleString('id-ID')}
            {order.ownerDecisionComment ? ` — "${order.ownerDecisionComment}"` : ''}.
          </Typography>
        ) : null}

        <Paper sx={{ p: 2.5 }}>
          <Typography variant="h3" component="h2" sx={{ mb: 1 }}>
            Alasan perubahan
          </Typography>
          <Typography sx={{ whiteSpace: 'pre-line' }}>{order.reason}</Typography>
        </Paper>

        <Paper sx={{ p: 2.5 }}>
          <Stack
            direction={{ xs: 'column', sm: 'row' }}
            spacing={1}
            sx={{ justifyContent: 'space-between', alignItems: { sm: 'center' }, mb: 1.5 }}
          >
            <Typography variant="h3" component="h2">
              Baris addendum ({order.lines.length})
            </Typography>
            <Typography variant="body2" color="text.secondary">
              Total dampak nilai: {formatRupiah(order.totalAmount)}
            </Typography>
          </Stack>
          <TableContainer>
            <Table size="small" aria-label="Baris addendum">
              <TableHead>
                <TableRow>
                  <TableCell>Kode</TableCell>
                  <TableCell>Uraian</TableCell>
                  <TableCell>Mode</TableCell>
                  <TableCell>Satuan</TableCell>
                  <TableCell align="right">Qty / Harga</TableCell>
                  <TableCell align="right">Amount</TableCell>
                </TableRow>
              </TableHead>
              <TableBody>
                {order.lines.map((line) => (
                  <TableRow key={line.id}>
                    <TableCell sx={{ fontFamily: 'var(--font-mono)' }}>{line.sovCode}</TableCell>
                    <TableCell>{line.description}</TableCell>
                    <TableCell>{line.measurementMode}</TableCell>
                    <TableCell>{line.unit ?? '—'}</TableCell>
                    <TableCell align="right" sx={{ fontFamily: 'var(--font-mono)' }}>
                      {line.measurementMode === 'QUANTITY' &&
                      line.quantity !== null &&
                      line.unitRate !== null
                        ? `${formatNumber(Number(line.quantity))} × ${formatRupiah(
                            Number.isInteger(Number(line.unitRate))
                              ? Number(line.unitRate)
                              : Math.round(Number(line.unitRate)),
                          )}`
                        : '—'}
                    </TableCell>
                    <TableCell align="right" sx={{ fontFamily: 'var(--font-mono)' }}>
                      {formatRupiah(line.amount)}
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </TableContainer>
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
              {DECISION_TITLES[dialog.decision]} — {order.number}
            </DialogTitle>
            <DialogContent dividers>
              <Stack spacing={2} sx={{ pt: 1 }}>
                {dialogError ? (
                  <Alert severity="error">
                    {dialogError.message}
                    {dialogError.details.length > 0 ? (
                      <Box component="ul" sx={{ m: 0, mt: 0.5, pl: 2.5 }}>
                        {dialogError.details.map((detail, index) => (
                          <li key={`${detail}-${index}`}>{detail}</li>
                        ))}
                      </Box>
                    ) : null}
                  </Alert>
                ) : null}
                <Typography variant="body2" color="text.secondary">
                  {dialog.decision === 'APPROVE'
                    ? 'Komentar opsional. Persetujuan akan membuat versi kontrak baru.'
                    : 'Komentar wajib diisi sebagai alasan.'}
                </Typography>
                <TextField
                  label="Komentar"
                  value={dialog.comment}
                  onChange={(event) => setDialog({ ...dialog, comment: event.target.value })}
                  multiline
                  minRows={3}
                  required={dialog.decision !== 'APPROVE'}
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
                  (dialog.decision !== 'APPROVE' && dialog.comment.trim().length === 0)
                }
                onClick={() => {
                  setDialogError(null);
                  decideMutation.mutate(dialog);
                }}
              >
                {decideMutation.isPending ? 'Menyimpan…' : 'Kirim keputusan'}
              </Button>
            </DialogActions>
          </>
        ) : null}
      </Dialog>
    </Box>
  );
}
