'use client';

import { useMe } from '@/api/hooks/use-auth';
import { useState } from 'react';
import Link from 'next/link';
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
  TextField,
  Typography,
} from '@mui/material';
import {
  useDecideApprovalStep,
  usePendingApprovals,
  type ApprovalRequest,
  type ApprovalStep,
} from '@/api/hooks/use-approvals';
import { ApiClientError } from '@/lib/api';
import { formatRupiah } from '@/lib/format';

type Decision = 'APPROVE' | 'REQUEST_CHANGES' | 'REJECT';

interface DecisionDialogState {
  request: ApprovalRequest;
  stepNo: number;
  decision: Decision;
  comment: string;
}

const ROLE_LABELS: Record<ApprovalStep['requiredRole'], string> = {
  PROJECT_MANAGER: 'Project Manager',
  FINANCE_AR: 'Finance AR',
};

const STEP_STATUS_LABELS: Record<ApprovalStep['status'], string> = {
  PENDING: 'Menunggu',
  APPROVED: 'Disetujui',
  CHANGES_REQUESTED: 'Diminta perubahan',
  REJECTED: 'Ditolak',
  SKIPPED: 'Dilewati',
};

const DECISION_TITLES: Record<Decision, string> = {
  APPROVE: 'Setujui langkah approval',
  REQUEST_CHANGES: 'Minta perubahan',
  REJECT: 'Tolak',
};

export default function ApprovalsPage() {
  const [dialog, setDialog] = useState<DecisionDialogState | null>(null);
  const [dialogError, setDialogError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const meQuery = useMe();
  const roles = meQuery.data?.activeOrganization?.roles ?? [];
  const canApprove = roles.includes('PROJECT_MANAGER') || roles.includes('FINANCE_AR');
  const queueQuery = usePendingApprovals({ enabled: meQuery.isSuccess && canApprove });

  const decideMutation = useDecideApprovalStep({
    onSuccess: (updated) => {
      setDialog(null);
      setDialogError(null);
      const nextStep = updated.steps.find((step) => step.stepNo === updated.currentStepNo);
      if (updated.status === 'APPROVED') {
        setNotice(`Approval ${updated.entity?.label ?? ''} selesai: disetujui.`);
      } else if (updated.status === 'IN_PROGRESS' && nextStep) {
        setNotice(`Langkah tersimpan. Berikutnya: ${ROLE_LABELS[nextStep.requiredRole]}.`);
      } else {
        setNotice(`Approval ${updated.entity?.label ?? ''} ditutup: ${updated.status}.`);
      }
    },
    onError: (error) => {
      setDialogError(
        error instanceof ApiClientError ? error.message : 'Keputusan tidak dapat disimpan.',
      );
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
          Masuk dulu untuk melihat antrean approval.
        </Alert>
        <Button component={Link} href="/login" variant="contained">
          Masuk
        </Button>
      </Box>
    );
  }

  const requests = queueQuery.data ?? [];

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
        APPROVAL INTERNAL
      </Typography>
      <Typography variant="h2" component="h1" sx={{ mb: 0.5 }}>
        Antrean approval
      </Typography>
      <Typography color="text.secondary" sx={{ mb: 3 }}>
        Pengajuan dan addendum yang menunggu langkah Anda. Urutan tetap: Project Manager lalu
        Finance AR; aktor yang sama tidak boleh memutuskan dua langkah berurutan.
      </Typography>

      {!canApprove ? (
        <Alert severity="info">
          Antrean approval hanya tersedia untuk role Project Manager dan Finance AR.
        </Alert>
      ) : null}

      <Stack spacing={2}>
        {notice ? <Alert severity="success">{notice}</Alert> : null}
        {queueQuery.isError ? (
          <Alert severity="error">
            {queueQuery.error instanceof ApiClientError
              ? queueQuery.error.message
              : 'Antrean approval tidak dapat dimuat.'}
          </Alert>
        ) : null}
        {canApprove && queueQuery.isSuccess && requests.length === 0 ? (
          <Paper sx={{ p: 3 }}>
            <Typography color="text.secondary">
              Tidak ada item yang menunggu keputusan Anda saat ini.
            </Typography>
          </Paper>
        ) : null}

        {requests.map((request) => {
          const currentStep = request.steps.find((step) => step.stepNo === request.currentStepNo);
          const canDecide =
            currentStep !== undefined &&
            currentStep.status === 'PENDING' &&
            roles.includes(currentStep.requiredRole);
          return (
            <Paper key={request.id} sx={{ p: 2.5 }}>
              <Stack
                direction={{ xs: 'column', sm: 'row' }}
                spacing={2}
                sx={{ justifyContent: 'space-between', alignItems: { sm: 'flex-start' } }}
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
                    {request.entityType === 'CHANGE_ORDER' ? 'ADDENDUM' : 'PENGAJUAN PEMBAYARAN'} ·
                    SIKLUS {request.revisionNo}
                  </Typography>
                  <Typography variant="h3" component="h2" sx={{ mt: 0.5 }}>
                    {request.entity?.label ?? request.entityId}
                  </Typography>
                  <Typography color="text.secondary" sx={{ mb: 1 }}>
                    {request.entity?.title ?? '—'}
                    {request.entity?.contractNumber
                      ? ` · kontrak ${request.entity.contractNumber}`
                      : ''}
                  </Typography>
                  {request.entity?.amount !== null && request.entity?.amount !== undefined ? (
                    <Typography variant="body2" sx={{ fontFamily: 'var(--font-mono)' }}>
                      Dampak nilai: {formatRupiah(request.entity.amount)}
                    </Typography>
                  ) : null}
                  {request.entity?.contractId ? (
                    <Button
                      component={Link}
                      href={
                        request.entityType === 'CHANGE_ORDER'
                          ? `/contracts/${request.entity.contractId}/change-orders/${request.entityId}`
                          : `/contracts/${request.entity.contractId}/payment-applications/${request.entityId}`
                      }
                      size="small"
                      sx={{ mt: 1 }}
                    >
                      {request.entityType === 'CHANGE_ORDER' ? 'Lihat addendum' : 'Lihat pengajuan'}
                    </Button>
                  ) : null}
                </Box>
                {canDecide ? (
                  <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1}>
                    <Button
                      variant="contained"
                      size="small"
                      onClick={() =>
                        setDialog({
                          request,
                          stepNo: request.currentStepNo,
                          decision: 'APPROVE',
                          comment: '',
                        })
                      }
                    >
                      Setujui
                    </Button>
                    <Button
                      variant="outlined"
                      size="small"
                      onClick={() =>
                        setDialog({
                          request,
                          stepNo: request.currentStepNo,
                          decision: 'REQUEST_CHANGES',
                          comment: '',
                        })
                      }
                    >
                      Minta perubahan
                    </Button>
                    <Button
                      variant="outlined"
                      color="error"
                      size="small"
                      onClick={() =>
                        setDialog({
                          request,
                          stepNo: request.currentStepNo,
                          decision: 'REJECT',
                          comment: '',
                        })
                      }
                    >
                      Tolak
                    </Button>
                  </Stack>
                ) : null}
              </Stack>

              <Box
                sx={{
                  display: 'grid',
                  gridTemplateColumns: { xs: '1fr', sm: '1fr 1fr' },
                  gap: 1.5,
                  mt: 2,
                  pt: 2,
                  borderTop: '1px solid',
                  borderColor: 'divider',
                }}
              >
                {request.steps.map((step) => (
                  <Box key={step.id}>
                    <Typography variant="body2" sx={{ fontWeight: 600 }}>
                      Langkah {step.stepNo}: {ROLE_LABELS[step.requiredRole]}
                    </Typography>
                    <Typography variant="body2" color="text.secondary">
                      {STEP_STATUS_LABELS[step.status]}
                      {step.comment ? ` — "${step.comment}"` : ''}
                    </Typography>
                  </Box>
                ))}
              </Box>
            </Paper>
          );
        })}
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
              {DECISION_TITLES[dialog.decision]} — {dialog.request.entity?.label ?? 'item'}
            </DialogTitle>
            <DialogContent dividers>
              <Stack spacing={2} sx={{ pt: 1 }}>
                {dialogError ? <Alert severity="error">{dialogError}</Alert> : null}
                <Typography variant="body2" color="text.secondary">
                  Langkah {dialog.stepNo}.{' '}
                  {dialog.decision === 'APPROVE'
                    ? 'Komentar opsional.'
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
                  decideMutation.mutate({
                    requestId: dialog.request.id,
                    stepNo: dialog.stepNo,
                    decision: dialog.decision,
                    comment: dialog.comment.trim(),
                  });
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
