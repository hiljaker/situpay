'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { useParams } from 'next/navigation';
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
  FormControlLabel,
  MenuItem,
  Paper,
  Stack,
  Switch,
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
import { describeApiDetails as describeDetails } from '@/lib/api-details';
import { formatBasisPoints, formatNumber, formatRupiah } from '@/lib/format';
import type { MeasurementView } from '@/lib/measurements';
import { bpToPercentInput, percentInputToBp } from '@/lib/policy';

interface MeResponse {
  user: { id: string; email: string; name: string };
  activeOrganization: { id: string; name: string; type: string; roles: string[] } | null;
}

type AdjustmentCategory = 'CORRECTION' | 'PENALTY' | 'OTHER';

interface ApplicationLine {
  id: string;
  sovItemId: string;
  code: string;
  description: string;
  measurementMode: 'QUANTITY' | 'WEIGHT';
  unit: string | null;
  quantity: string | null;
  unitRate: string | null;
  itemAmount: number;
  claimedCumQty: string | null;
  claimedCumBp: number | null;
  claimedCumValue: number;
  prevCertifiedCumQty: string | null;
  prevCertifiedCumBp: number | null;
  prevCertifiedCumValue: number;
}

interface ApplicationAdjustment {
  id: string;
  category: AdjustmentCategory;
  description: string;
  amount: number;
  affectsInvoiceDpp: boolean;
  referenceCertificateId: string | null;
  metadata: unknown;
  sortOrder: number;
}

interface PaymentApplication {
  id: string;
  contractId: string;
  periodId: string;
  periodLabel: string;
  number: string;
  status: string;
  currentRevisionId: string | null;
  currentRevisionNo: number;
  createdAt: string;
  updatedAt: string;
  submittedAt: string | null;
  certifiedAt: string | null;
  ownerDecision: string | null;
  ownerDecisionComment: string | null;
  ownerDecidedAt: string | null;
  ownerDecidedByUserId: string | null;
  certifiedByUserId: string | null;
  certifiedLines:
    | {
        sovItemId: string;
        certifiedCumQty: string | null;
        certifiedCumBp: number | null;
        certifiedCumValue: number;
        note: string | null;
      }[]
    | null;
  certificate: {
    id: string;
    certificateNo: string;
    invoiceNo: string | null;
    issueDate: string;
    dueDate: string | null;
    netPayable: number;
  } | null;
  currentRevision: {
    id: string;
    revisionNo: number;
    contractVersionNo: number;
    measurementId: string;
    measurementRevisionNo: number;
    changeReason: string | null;
    staleFlags: string[];
    isStale: boolean;
    lines: ApplicationLine[];
    adjustments: ApplicationAdjustment[];
  } | null;
  totals: {
    claimedCumValue: number;
    prevCertifiedCumValue: number;
    claimedCurrentValue: number;
  };
  latestDecision: {
    status: string;
    comment: string | null;
    decidedAt: string | null;
  } | null;
}

interface ApplicationRevisionDetail {
  id: string;
  revisionNo: number;
  contractVersionNo: number;
  measurementRevisionNo: number;
  changeReason: string | null;
  staleFlags: string[];
  createdAt: string;
  lines: ApplicationLine[];
  adjustments: ApplicationAdjustment[];
}

interface ApplicationPreview {
  applicationId: string;
  revisionNo: number;
  isEstimate: boolean;
  estimateLabel: string;
  taxPointDate: string;
  taxRuleSet: { code: string; ppnRateBp: number; ppnDppFactorNum: number; ppnDppFactorDen: number };
  staleFlags: string[];
  currentWorkValue: number;
  advanceRecovery: number;
  retentionWithheld: number;
  retentionCapAmount: number;
  remainingRetentionCap: number;
  adjustmentsInDpp: number;
  adjustmentsPostTax: number;
  invoiceDpp: number;
  ppnBase: number;
  ppnAmount: number;
  ppnChargedToOwner: number;
  pphAmount: number;
  pphDeducted: number;
  netPayable: number;
}

interface LineInput {
  claimedQty: string;
  claimedPercent: string;
}

interface AdjustmentForm {
  category: AdjustmentCategory;
  description: string;
  amount: string;
  affectsInvoiceDpp: boolean;
  referenceCertificateId: string;
}

const CATEGORY_LABELS: Record<AdjustmentCategory, string> = {
  CORRECTION: 'Koreksi',
  PENALTY: 'Denda',
  OTHER: 'Lainnya',
};

function emptyAdjustment(): AdjustmentForm {
  return {
    category: 'OTHER',
    description: '',
    amount: '',
    affectsInvoiceDpp: true,
    referenceCertificateId: '',
  };
}

function staleLabel(flag: string): string {
  if (flag === 'MEASUREMENT_STALE') {
    return 'Pengukuran acuan sudah diganti revisi yang lebih baru.';
  }
  if (flag === 'SOV_VERSION_STALE') {
    return 'Versi kontrak sudah berubah (addendum disetujui).';
  }
  return flag;
}

export default function PaymentApplicationPage() {
  const params = useParams<{ contractId: string; applicationId: string }>();
  const contractId = Array.isArray(params.contractId)
    ? (params.contractId[0] ?? '')
    : params.contractId;
  const applicationId = Array.isArray(params.applicationId)
    ? (params.applicationId[0] ?? '')
    : params.applicationId;
  const queryClient = useQueryClient();

  const [lineInputs, setLineInputs] = useState<Record<string, LineInput>>({});
  const [adjustments, setAdjustments] = useState<AdjustmentForm[]>([]);
  const [loadedKey, setLoadedKey] = useState<string | null>(null);
  const [formErrors, setFormErrors] = useState<string[]>([]);
  const [apiError, setApiError] = useState<{ message: string; details: string[] } | null>(null);
  const [successMessage, setSuccessMessage] = useState<string | null>(null);
  const [revisionDialog, setRevisionDialog] = useState<{ reason: string } | null>(null);
  const [revisionError, setRevisionError] = useState<string | null>(null);

  const meQuery = useQuery({
    queryKey: ['me'],
    queryFn: () => apiFetch<MeResponse>('/api/v1/auth/me'),
    retry: false,
  });
  const appQuery = useQuery({
    queryKey: ['payment-application', applicationId],
    queryFn: () => apiFetch<PaymentApplication>(`/api/v1/payment-applications/${applicationId}`),
    enabled: meQuery.isSuccess && applicationId.length > 0,
    retry: false,
  });

  const application = appQuery.data;
  useEffect(() => {
    if (!application || !application.currentRevision) {
      return;
    }
    const key = `${application.id}:${application.currentRevision.id}:${application.updatedAt}`;
    if (loadedKey === key) {
      return;
    }
    setLoadedKey(key);
    const nextInputs: Record<string, LineInput> = {};
    for (const line of application.currentRevision.lines) {
      nextInputs[line.sovItemId] = {
        claimedQty: line.claimedCumQty ?? '0',
        claimedPercent: bpToPercentInput(line.claimedCumBp ?? 0),
      };
    }
    setLineInputs(nextInputs);
    setAdjustments(
      application.currentRevision.adjustments.map((adjustment) => ({
        category: adjustment.category,
        description: adjustment.description,
        amount: String(adjustment.amount),
        affectsInvoiceDpp: adjustment.affectsInvoiceDpp,
        referenceCertificateId: adjustment.referenceCertificateId ?? '',
      })),
    );
  }, [application, loadedKey]);

  const roles = meQuery.data?.activeOrganization?.roles ?? [];
  const canWriteRole = roles.includes('QS_ENGINEER') || roles.includes('PROJECT_MANAGER');

  const measurementId = application?.currentRevision?.measurementId;
  const measurementQuery = useQuery({
    queryKey: ['measurement', measurementId],
    queryFn: () => apiFetch<MeasurementView>(`/api/v1/measurements/${measurementId}`),
    enabled: meQuery.isSuccess && measurementId !== undefined,
    retry: false,
  });
  const previewQuery = useQuery({
    queryKey: ['payment-application-preview', applicationId, application?.updatedAt],
    queryFn: () =>
      apiFetch<ApplicationPreview>(`/api/v1/payment-applications/${applicationId}/preview`),
    enabled: meQuery.isSuccess && canWriteRole && application !== undefined,
    retry: false,
  });

  const revisionsQuery = useQuery({
    queryKey: ['payment-application-revisions', applicationId],
    queryFn: () =>
      apiFetch<ApplicationRevisionDetail[]>(
        `/api/v1/payment-applications/${applicationId}/revisions`,
      ),
    enabled: meQuery.isSuccess && applicationId.length > 0,
    retry: false,
  });

  const saveMutation = useMutation({
    mutationFn: () => {
      if (!application || !application.currentRevision) {
        throw new ApiClientError(400, 'VALIDATION_ERROR', 'Pengajuan belum dimuat.');
      }
      const errors: string[] = [];
      const lines: Record<string, unknown>[] = [];
      for (const line of application.currentRevision.lines) {
        const input = lineInputs[line.sovItemId] ?? { claimedQty: '0', claimedPercent: '0' };
        if (line.measurementMode === 'QUANTITY') {
          if (!/^\d{1,14}(\.\d{1,4})?$/.test(input.claimedQty.trim())) {
            errors.push(
              `Baris ${line.code}: klaim kumulatif harus desimal positif maks. 4 desimal`,
            );
          }
          lines.push({ sovItemId: line.sovItemId, claimedCumQty: input.claimedQty.trim() });
        } else {
          const bp = percentInputToBp(input.claimedPercent);
          if (bp === null || bp < 0 || bp > 10_000) {
            errors.push(`Baris ${line.code}: klaim kumulatif harus 0–100% (maks. 2 desimal)`);
          } else {
            lines.push({ sovItemId: line.sovItemId, claimedCumBp: bp });
          }
        }
      }
      const adjustmentPayload: Record<string, unknown>[] = [];
      adjustments.forEach((adjustment, index) => {
        const amountText = adjustment.amount.trim();
        if (!/^-?\d+$/.test(amountText) || !Number.isSafeInteger(Number(amountText))) {
          errors.push(`Adjustment ${index + 1}: amount harus bilangan bulat rupiah`);
        }
        const payload: Record<string, unknown> = {
          category: adjustment.category,
          description: adjustment.description.trim(),
          amount: Number(amountText),
          affectsInvoiceDpp: adjustment.affectsInvoiceDpp,
        };
        if (adjustment.referenceCertificateId.trim().length > 0) {
          payload.referenceCertificateId = adjustment.referenceCertificateId.trim();
        }
        adjustmentPayload.push(payload);
      });
      if (errors.length > 0) {
        setFormErrors(errors);
        setApiError(null);
        setSuccessMessage(null);
        throw new ApiClientError(400, 'LINE_VALIDATION', errors[0] ?? 'Data draft tidak valid.');
      }
      setFormErrors([]);
      return apiFetch<PaymentApplication>(`/api/v1/payment-applications/${applicationId}/draft`, {
        method: 'PUT',
        body: { lines, adjustments: adjustmentPayload },
      });
    },
    onSuccess: async (saved) => {
      setApiError(null);
      setSuccessMessage(
        `Draft pengajuan tersimpan (klaim kumulatif ${formatRupiah(saved.totals.claimedCumValue)}).`,
      );
      queryClient.setQueryData(['payment-application', applicationId], saved);
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ['payment-application', applicationId] }),
        queryClient.invalidateQueries({
          queryKey: ['payment-application-preview', applicationId],
        }),
      ]);
    },
    onError: (error) => {
      if (error instanceof ApiClientError && error.code === 'LINE_VALIDATION') {
        return;
      }
      setSuccessMessage(null);
      setApiError({
        message:
          error instanceof ApiClientError ? error.message : 'Draft pengajuan tidak dapat disimpan.',
        details: describeDetails(error instanceof ApiClientError ? error.details : undefined),
      });
    },
  });

  const submitMutation = useMutation({
    mutationFn: () =>
      apiFetch<{ id: string; revisionNo: number }>(
        `/api/v1/payment-applications/${applicationId}/submit`,
        {
          method: 'POST',
          headers: { 'Idempotency-Key': createIdempotencyKey('submit-pa') },
          body: {},
        },
      ),
    onSuccess: async (approval) => {
      setApiError(null);
      setFormErrors([]);
      setSuccessMessage(
        `Pengajuan disubmit ke approval internal (siklus ${approval.revisionNo}). Pantau di menu Approval.`,
      );
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ['payment-application', applicationId] }),
        queryClient.invalidateQueries({ queryKey: ['payment-applications', contractId] }),
        queryClient.invalidateQueries({ queryKey: ['payment-application-preview', applicationId] }),
        queryClient.invalidateQueries({ queryKey: ['approvals', 'pending'] }),
      ]);
    },
    onError: (error) => {
      setSuccessMessage(null);
      setApiError({
        message:
          error instanceof ApiClientError ? error.message : 'Pengajuan tidak dapat disubmit.',
        details: describeDetails(error instanceof ApiClientError ? error.details : undefined),
      });
    },
  });

  const revisionMutation = useMutation({
    mutationFn: (reason: string) =>
      apiFetch<PaymentApplication>(`/api/v1/payment-applications/${applicationId}/revisions`, {
        method: 'POST',
        headers: { 'Idempotency-Key': createIdempotencyKey('revision-pa') },
        body: { reason },
      }),
    onSuccess: async (revised) => {
      setRevisionDialog(null);
      setRevisionError(null);
      setApiError(null);
      setSuccessMessage(
        `Revisi ${revised.currentRevisionNo} dibuat sebagai DRAFT; revisi lama tetap tersimpan.`,
      );
      queryClient.setQueryData(['payment-application', applicationId], revised);
      await queryClient.invalidateQueries({ queryKey: ['payment-application', applicationId] });
    },
    onError: (error) => {
      setRevisionError(
        error instanceof ApiClientError ? error.message : 'Revisi tidak dapat dibuat.',
      );
    },
  });

  const cancelMutation = useMutation({
    mutationFn: () =>
      apiFetch<PaymentApplication>(`/api/v1/payment-applications/${applicationId}/cancel`, {
        method: 'POST',
        headers: { 'Idempotency-Key': createIdempotencyKey('cancel-pa') },
        body: {},
      }),
    onSuccess: async (cancelled) => {
      setApiError(null);
      setFormErrors([]);
      setSuccessMessage(`Pengajuan ${cancelled.number} dibatalkan.`);
      queryClient.setQueryData(['payment-application', applicationId], cancelled);
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ['payment-application', applicationId] }),
        queryClient.invalidateQueries({ queryKey: ['payment-applications', contractId] }),
        queryClient.invalidateQueries({ queryKey: ['approvals', 'pending'] }),
      ]);
    },
    onError: (error) => {
      setSuccessMessage(null);
      setApiError({
        message:
          error instanceof ApiClientError ? error.message : 'Pengajuan tidak dapat dibatalkan.',
        details: describeDetails(error instanceof ApiClientError ? error.details : undefined),
      });
    },
  });

  if (meQuery.isLoading || appQuery.isLoading) {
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
          Masuk dulu untuk membuka pengajuan pembayaran.
        </Alert>
        <Button component={Link} href="/login" variant="contained">
          Masuk
        </Button>
      </Box>
    );
  }

  if (appQuery.isError) {
    return (
      <Box sx={{ maxWidth: 640, mx: 'auto', px: 2, py: 6 }}>
        <Alert severity="error">
          {appQuery.error instanceof ApiClientError
            ? appQuery.error.message
            : 'Pengajuan pembayaran tidak dapat dimuat.'}
        </Alert>
      </Box>
    );
  }

  if (!application || !application.currentRevision) {
    return null;
  }
  const revision = application.currentRevision;
  const periodClosed = application.status === 'CANCELLED' || application.status === 'REJECTED';
  const isEditable =
    canWriteRole &&
    (application.status === 'DRAFT' || application.status === 'CHANGES_REQUESTED') &&
    !periodClosed;
  const isCancellable =
    canWriteRole &&
    ['DRAFT', 'INTERNAL_REVIEW', 'CHANGES_REQUESTED', 'OWNER_REVIEW'].includes(application.status);
  const earnedByItem = new Map(
    (measurementQuery.data?.lines ?? []).map((line) => [line.sovItemId, line] as const),
  );
  const preview = previewQuery.data;

  function updateLine(sovItemId: string, patch: Partial<LineInput>) {
    setLineInputs((current) => ({
      ...current,
      [sovItemId]: {
        claimedQty: current[sovItemId]?.claimedQty ?? '0',
        claimedPercent: current[sovItemId]?.claimedPercent ?? '0',
        ...patch,
      },
    }));
    setSuccessMessage(null);
  }

  function updateAdjustment(index: number, patch: Partial<AdjustmentForm>) {
    setAdjustments((current) =>
      current.map((entry, entryIndex) => (entryIndex === index ? { ...entry, ...patch } : entry)),
    );
    setSuccessMessage(null);
  }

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
        PENGAJUAN PEMBAYARAN — {application.status}
      </Typography>
      <Typography variant="h2" component="h1" sx={{ mb: 0.5 }}>
        {application.number}
      </Typography>
      <Typography color="text.secondary" sx={{ mb: 2 }}>
        {application.periodLabel} · revisi {application.currentRevisionNo} · versi kontrak v
        {revision.contractVersionNo} · pengukuran revisi {revision.measurementRevisionNo} · klaim
        kumulatif {formatRupiah(application.totals.claimedCumValue)} (periode ini{' '}
        {formatRupiah(application.totals.claimedCurrentValue)})
      </Typography>
      <Stack direction="row" spacing={1} sx={{ mb: 3, flexWrap: 'wrap' }}>
        <Button
          component={Link}
          href={`/contracts/${contractId}/periods/${application.periodId}`}
          variant="outlined"
          size="small"
        >
          Kembali ke periode
        </Button>
        <Button component={Link} href={`/contracts/${contractId}`} variant="outlined" size="small">
          Kontrak & versi
        </Button>
        <Button
          component={Link}
          href={`/contracts/${contractId}/payment-applications`}
          variant="outlined"
          size="small"
        >
          Daftar pengajuan
        </Button>
        {application.certificate ? (
          <Button
            component={Link}
            href={`/contracts/${contractId}/certificates/${application.certificate.id}`}
            variant="contained"
            size="small"
          >
            Sertifikat {application.certificate.certificateNo}
          </Button>
        ) : null}
      </Stack>

      <Stack spacing={2}>
        {revision.isStale ? (
          <Alert severity="warning">
            Draft ini stale: {revision.staleFlags.map((flag) => staleLabel(flag)).join(' ')}{' '}
            Pengajuan perlu direfresh sebelum dapat disubmit.
          </Alert>
        ) : null}
        {application.status === 'INTERNAL_REVIEW' ? (
          <Alert severity="info">
            Menunggu approval internal berurutan: Project Manager lalu Finance AR.
          </Alert>
        ) : null}
        {application.status === 'OWNER_REVIEW' ? (
          <Alert severity="info">
            Lolos approval internal dan menunggu keputusan Owner Reviewer.
          </Alert>
        ) : null}
        {application.status === 'CHANGES_REQUESTED' ? (
          <Alert severity="warning">
            Pengajuan diminta perubahan
            {application.latestDecision?.comment ? `: "${application.latestDecision.comment}"` : ''}
            . Perbarui draft bila perlu, lalu buat revisi baru (alasan wajib) untuk mengajukan
            ulang.
          </Alert>
        ) : null}
        {application.status === 'CERTIFIED' ? (
          <Alert severity="success">
            Pengajuan sudah disertifikasi owner
            {application.ownerDecisionComment ? `: "${application.ownerDecisionComment}"` : ''}.
            {application.certificate
              ? ` Sertifikat ${application.certificate.certificateNo}${
                  application.certificate.invoiceNo
                    ? ` / invoice ${application.certificate.invoiceNo}`
                    : ''
                } · net payable ${formatRupiah(application.certificate.netPayable)} · jatuh tempo ${
                  application.certificate.dueDate ?? '—'
                }.`
              : ''}
          </Alert>
        ) : null}
        {application.status === 'REJECTED' ? (
          <Alert severity="error">
            Pengajuan ditolak
            {application.latestDecision?.comment ? `: "${application.latestDecision.comment}"` : ''}
            . Anda dapat membuat pengajuan baru untuk periode yang sama.
          </Alert>
        ) : null}
        {application.status === 'CANCELLED' ? (
          <Alert severity="info">
            Pengajuan dibatalkan. Anda dapat membuat pengajuan baru untuk periode yang sama.
          </Alert>
        ) : null}
        {!canWriteRole ? (
          <Alert severity="info" variant="outlined">
            Hanya QS Engineer atau Project Manager yang dapat mengubah draft dan melihat estimasi.
          </Alert>
        ) : null}
        {canWriteRole ? (
          <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1.5}>
            {application.status === 'DRAFT' ? (
              <Button
                variant="contained"
                disabled={submitMutation.isPending || revision.isStale || saveMutation.isPending}
                onClick={() => {
                  if (
                    !window.confirm(
                      `Submit ${application.number} ke approval internal (PM lalu Finance)?`,
                    )
                  ) {
                    return;
                  }
                  setApiError(null);
                  setFormErrors([]);
                  submitMutation.mutate();
                }}
              >
                {submitMutation.isPending ? 'Mengirim…' : 'Submit ke approval internal'}
              </Button>
            ) : null}
            {application.status === 'CHANGES_REQUESTED' ? (
              <Button
                variant="contained"
                onClick={() => {
                  setRevisionError(null);
                  setRevisionDialog({ reason: '' });
                }}
                disabled={revisionMutation.isPending}
              >
                Buat revisi baru
              </Button>
            ) : null}
            {isCancellable ? (
              <Button
                variant="outlined"
                color="error"
                disabled={cancelMutation.isPending || submitMutation.isPending}
                onClick={() => {
                  if (
                    !window.confirm(
                      `Batalkan pengajuan ${application.number}? Tindakan ini tidak dapat dibatalkan.`,
                    )
                  ) {
                    return;
                  }
                  setApiError(null);
                  cancelMutation.mutate();
                }}
              >
                {cancelMutation.isPending ? 'Membatalkan…' : 'Batalkan pengajuan'}
              </Button>
            ) : null}
          </Stack>
        ) : null}
        {successMessage ? <Alert severity="success">{successMessage}</Alert> : null}
        {formErrors.length > 0 ? (
          <Alert severity="error">
            <Box component="ul" sx={{ m: 0, pl: 2.5 }}>
              {formErrors.map((message) => (
                <li key={message}>{message}</li>
              ))}
            </Box>
          </Alert>
        ) : null}
        {apiError ? (
          <Alert severity="error">
            {apiError.message}
            {apiError.details.length > 0 ? (
              <Box component="ul" sx={{ m: 0, mt: 0.5, pl: 2.5 }}>
                {apiError.details.map((detail, index) => (
                  <li key={`${detail}-${index}`}>{detail}</li>
                ))}
              </Box>
            ) : null}
          </Alert>
        ) : null}

        <Paper sx={{ p: 2.5 }}>
          <Typography variant="h3" component="h2" sx={{ mb: 1.5 }}>
            Klaim kumulatif per item
          </Typography>
          <Typography variant="body2" color="text.secondary" sx={{ mb: 1.5 }}>
            Batas klaim: prev certified ≤ klaim ≤ earned pengukuran. Nilai rupiah dihitung half-up
            per baris.
          </Typography>
          <TableContainer>
            <Table size="small" aria-label="Baris klaim pengajuan">
              <TableHead>
                <TableRow>
                  <TableCell>Kode</TableCell>
                  <TableCell>Uraian</TableCell>
                  <TableCell>Satuan</TableCell>
                  <TableCell align="right">Prev certified</TableCell>
                  <TableCell align="right">Earned (acuan)</TableCell>
                  <TableCell align="right">Klaim kumulatif</TableCell>
                  <TableCell align="right">Nilai klaim</TableCell>
                  <TableCell align="right">Prev certified (Rp)</TableCell>
                </TableRow>
              </TableHead>
              <TableBody>
                {revision.lines.map((line) => {
                  const input = lineInputs[line.sovItemId] ?? {
                    claimedQty: '0',
                    claimedPercent: '0',
                  };
                  const earnedLine = earnedByItem.get(line.sovItemId);
                  return (
                    <TableRow key={line.id}>
                      <TableCell sx={{ fontFamily: 'var(--font-mono)' }}>{line.code}</TableCell>
                      <TableCell>{line.description}</TableCell>
                      <TableCell>{line.unit ?? '—'}</TableCell>
                      <TableCell align="right" sx={{ fontFamily: 'var(--font-mono)' }}>
                        {line.measurementMode === 'QUANTITY'
                          ? formatNumber(Number(line.prevCertifiedCumQty ?? '0'))
                          : formatBasisPoints(line.prevCertifiedCumBp ?? 0)}
                      </TableCell>
                      <TableCell align="right" sx={{ fontFamily: 'var(--font-mono)' }}>
                        {earnedLine
                          ? line.measurementMode === 'QUANTITY'
                            ? formatNumber(Number(earnedLine.cumQty ?? '0'))
                            : formatBasisPoints(earnedLine.cumPercentBp ?? 0)
                          : '—'}
                      </TableCell>
                      <TableCell align="right" sx={{ minWidth: 150 }}>
                        {line.measurementMode === 'QUANTITY' ? (
                          <TextField
                            size="small"
                            label="Qty kumulatif"
                            value={input.claimedQty}
                            onChange={(event) =>
                              updateLine(line.sovItemId, { claimedQty: event.target.value })
                            }
                            disabled={!isEditable}
                            sx={{ width: 130 }}
                          />
                        ) : (
                          <TextField
                            size="small"
                            label="Kumulatif (%)"
                            value={input.claimedPercent}
                            onChange={(event) =>
                              updateLine(line.sovItemId, { claimedPercent: event.target.value })
                            }
                            disabled={!isEditable}
                            sx={{ width: 130 }}
                          />
                        )}
                      </TableCell>
                      <TableCell align="right" sx={{ fontFamily: 'var(--font-mono)' }}>
                        {formatRupiah(line.claimedCumValue)}
                      </TableCell>
                      <TableCell align="right" sx={{ fontFamily: 'var(--font-mono)' }}>
                        {formatRupiah(line.prevCertifiedCumValue)}
                      </TableCell>
                    </TableRow>
                  );
                })}
              </TableBody>
            </Table>
          </TableContainer>
        </Paper>

        <Paper sx={{ p: 2.5 }}>
          <Stack
            direction={{ xs: 'column', sm: 'row' }}
            spacing={1}
            sx={{ justifyContent: 'space-between', alignItems: { sm: 'center' }, mb: 1.5 }}
          >
            <Box>
              <Typography variant="h3" component="h2">
                Adjustment
              </Typography>
              <Typography variant="body2" color="text.secondary">
                Maksimum 50 baris. Positif menambah tagihan, negatif mengurangi.
              </Typography>
            </Box>
            {isEditable ? (
              <Button
                variant="outlined"
                size="small"
                onClick={() => setAdjustments((current) => [...current, emptyAdjustment()])}
                disabled={adjustments.length >= 50}
              >
                Tambah adjustment
              </Button>
            ) : null}
          </Stack>
          {adjustments.length === 0 ? (
            <Typography color="text.secondary">Belum ada adjustment.</Typography>
          ) : (
            <Stack spacing={1.5}>
              {adjustments.map((adjustment, index) => (
                <Box
                  key={index}
                  sx={{
                    p: 1.5,
                    border: '1px solid',
                    borderColor: 'divider',
                    borderRadius: 1,
                  }}
                >
                  <Stack
                    direction="row"
                    sx={{ justifyContent: 'space-between', alignItems: 'center', mb: 1 }}
                  >
                    <Typography
                      sx={{
                        fontFamily: 'var(--font-mono)',
                        fontSize: '0.75rem',
                        color: 'text.secondary',
                      }}
                    >
                      ADJUSTMENT {index + 1}
                    </Typography>
                    {isEditable ? (
                      <Button
                        size="small"
                        color="error"
                        onClick={() =>
                          setAdjustments((current) =>
                            current.filter((_, entryIndex) => entryIndex !== index),
                          )
                        }
                      >
                        Hapus
                      </Button>
                    ) : null}
                  </Stack>
                  <Box
                    sx={{
                      display: 'grid',
                      gridTemplateColumns: { xs: '1fr', md: '1fr 2fr 1fr 1fr' },
                      gap: 1.5,
                    }}
                  >
                    <TextField
                      select
                      label="Kategori"
                      value={adjustment.category}
                      onChange={(event) =>
                        updateAdjustment(index, {
                          category: event.target.value as AdjustmentCategory,
                        })
                      }
                      disabled={!isEditable}
                      size="small"
                      fullWidth
                    >
                      {(['CORRECTION', 'PENALTY', 'OTHER'] as AdjustmentCategory[]).map(
                        (category) => (
                          <MenuItem key={category} value={category}>
                            {CATEGORY_LABELS[category]}
                          </MenuItem>
                        ),
                      )}
                    </TextField>
                    <TextField
                      label="Deskripsi (10–200 karakter)"
                      value={adjustment.description}
                      onChange={(event) =>
                        updateAdjustment(index, { description: event.target.value })
                      }
                      disabled={!isEditable}
                      size="small"
                      fullWidth
                    />
                    <TextField
                      label="Amount (Rp, bertanda)"
                      value={adjustment.amount}
                      onChange={(event) => updateAdjustment(index, { amount: event.target.value })}
                      disabled={!isEditable}
                      size="small"
                      fullWidth
                    />
                    <TextField
                      label="Referensi sertifikat (opsional)"
                      value={adjustment.referenceCertificateId}
                      onChange={(event) =>
                        updateAdjustment(index, { referenceCertificateId: event.target.value })
                      }
                      disabled={!isEditable}
                      size="small"
                      helperText="UUID sertifikat lama untuk koreksi"
                      fullWidth
                    />
                  </Box>
                  <FormControlLabel
                    sx={{ mt: 1 }}
                    control={
                      <Switch
                        checked={adjustment.affectsInvoiceDpp}
                        disabled={!isEditable}
                        onChange={(event) =>
                          updateAdjustment(index, { affectsInvoiceDpp: event.target.checked })
                        }
                      />
                    }
                    label="Masuk invoice DPP (sebelum pajak); nonaktif berarti potongan setelah pajak"
                  />
                </Box>
              ))}
            </Stack>
          )}
        </Paper>

        {isEditable ? (
          <Box>
            <Button
              variant="contained"
              onClick={() => {
                setFormErrors([]);
                setApiError(null);
                setSuccessMessage(null);
                saveMutation.mutate();
              }}
              disabled={saveMutation.isPending}
            >
              {saveMutation.isPending ? 'Menyimpan…' : 'Simpan draft'}
            </Button>
          </Box>
        ) : null}

        <Paper sx={{ p: 2.5 }}>
          <Stack
            direction={{ xs: 'column', sm: 'row' }}
            spacing={1}
            sx={{ justifyContent: 'space-between', alignItems: { sm: 'center' }, mb: 1.5 }}
          >
            <Typography variant="h3" component="h2">
              Estimasi perhitungan
            </Typography>
            {preview ? (
              <Typography variant="body2" color="text.secondary">
                Tanggal pajak {preview.taxPointDate} · rule set {preview.taxRuleSet.code}
              </Typography>
            ) : null}
          </Stack>
          {!canWriteRole ? (
            <Typography color="text.secondary">
              Estimasi hanya tersedia untuk QS Engineer dan Project Manager.
            </Typography>
          ) : null}
          {previewQuery.isLoading ? (
            <Typography color="text.secondary">Memuat estimasi…</Typography>
          ) : null}
          {previewQuery.isError ? (
            <Alert severity="error">
              {previewQuery.error instanceof ApiClientError
                ? previewQuery.error.message
                : 'Estimasi tidak dapat dihitung.'}
              {previewQuery.error instanceof ApiClientError && previewQuery.error.details ? (
                <Box component="ul" sx={{ m: 0, mt: 0.5, pl: 2.5 }}>
                  {describeDetails(previewQuery.error.details).map((detail, index) => (
                    <li key={`${detail}-${index}`}>{detail}</li>
                  ))}
                </Box>
              ) : null}
            </Alert>
          ) : null}
          {preview ? (
            <Stack spacing={1.25}>
              <Alert severity="info" variant="outlined">
                {preview.estimateLabel}
              </Alert>
              {preview.staleFlags.length > 0 ? (
                <Alert severity="warning">
                  Stale: {preview.staleFlags.map((flag) => staleLabel(flag)).join(' ')}
                </Alert>
              ) : null}
              <Box
                sx={{
                  display: 'grid',
                  gridTemplateColumns: { xs: '1fr 1fr', md: 'repeat(4, 1fr)' },
                  gap: 2,
                }}
              >
                {[
                  ['Nilai pekerjaan periode', preview.currentWorkValue],
                  ['Pemulihan DP', preview.advanceRecovery],
                  ['Retensi ditahan', preview.retentionWithheld],
                  ['Adjustment DPP', preview.adjustmentsInDpp],
                  ['Invoice DPP', preview.invoiceDpp],
                  ['PPN', preview.ppnAmount],
                  ['PPh dipotong', preview.pphDeducted],
                  ['Adjustment post-tax', preview.adjustmentsPostTax],
                ].map(([label, value]) => (
                  <Box key={String(label)}>
                    <Typography variant="body2" color="text.secondary">
                      {String(label)}
                    </Typography>
                    <Typography variant="body1" sx={{ fontFamily: 'var(--font-mono)' }}>
                      {formatRupiah(Number(value))}
                    </Typography>
                  </Box>
                ))}
              </Box>
              <Box sx={{ pt: 1, borderTop: '1px solid', borderColor: 'divider' }}>
                <Typography variant="body2" color="text.secondary">
                  Net payable (estimasi)
                </Typography>
                <Typography variant="h3" component="p" sx={{ fontFamily: 'var(--font-mono)' }}>
                  {formatRupiah(preview.netPayable)}
                </Typography>
              </Box>
              <Typography variant="caption" color="text.secondary">
                PPN dihitung dari basis{' '}
                {preview.ppnBase === preview.invoiceDpp
                  ? 'invoice DPP'
                  : 'nilai pekerjaan tersertifikasi'}{' '}
                ({formatBasisPoints(preview.taxRuleSet.ppnRateBp)} ×{' '}
                {preview.taxRuleSet.ppnDppFactorNum}/{preview.taxRuleSet.ppnDppFactorDen}); PPN
                ditagihkan ke owner {formatRupiah(preview.ppnChargedToOwner)}. Kapasitas retensi{' '}
                {formatRupiah(preview.retentionCapAmount)} (sisa{' '}
                {formatRupiah(preview.remainingRetentionCap)}).
              </Typography>
            </Stack>
          ) : null}
        </Paper>

        {application.certifiedLines && application.certifiedLines.length > 0 ? (
          <Paper sx={{ p: 2.5 }}>
            <Typography variant="h3" component="h2" sx={{ mb: 1 }}>
              Sertifikasi owner per item
            </Typography>
            <Typography variant="body2" color="text.secondary" sx={{ mb: 1.5 }}>
              Keputusan {application.ownerDecision ?? '—'}
              {application.ownerDecidedAt
                ? ` pada ${new Date(application.ownerDecidedAt).toLocaleString('id-ID')}`
                : ''}
              {application.ownerDecisionComment ? ` — "${application.ownerDecisionComment}"` : ''}.
            </Typography>
            <TableContainer>
              <Table size="small" aria-label="Sertifikasi owner per item">
                <TableHead>
                  <TableRow>
                    <TableCell>Kode</TableCell>
                    <TableCell>Uraian</TableCell>
                    <TableCell align="right">Sertifikasi kumulatif</TableCell>
                    <TableCell align="right">Nilai kumulatif</TableCell>
                    <TableCell>Catatan</TableCell>
                  </TableRow>
                </TableHead>
                <TableBody>
                  {revision.lines.map((line) => {
                    const certified = application.certifiedLines?.find(
                      (entry) => entry.sovItemId === line.sovItemId,
                    );
                    if (!certified) {
                      return null;
                    }
                    return (
                      <TableRow key={line.id}>
                        <TableCell sx={{ fontFamily: 'var(--font-mono)' }}>{line.code}</TableCell>
                        <TableCell>{line.description}</TableCell>
                        <TableCell align="right" sx={{ fontFamily: 'var(--font-mono)' }}>
                          {line.measurementMode === 'QUANTITY'
                            ? formatNumber(Number(certified.certifiedCumQty ?? '0'))
                            : formatBasisPoints(certified.certifiedCumBp ?? 0)}
                        </TableCell>
                        <TableCell align="right" sx={{ fontFamily: 'var(--font-mono)' }}>
                          {formatRupiah(certified.certifiedCumValue)}
                        </TableCell>
                        <TableCell>{certified.note ?? '—'}</TableCell>
                      </TableRow>
                    );
                  })}
                </TableBody>
              </Table>
            </TableContainer>
          </Paper>
        ) : null}

        <Paper sx={{ p: 2.5 }}>
          <Typography variant="h3" component="h2" sx={{ mb: 1.5 }}>
            Timeline status
          </Typography>
          <Stack direction="row" spacing={1} sx={{ flexWrap: 'wrap', mb: 1 }}>
            {(
              [
                ['DRAFT', 'Draft'],
                ['INTERNAL_REVIEW', 'Review internal'],
                ['OWNER_REVIEW', 'Review owner'],
                ['CERTIFIED', 'Certified'],
              ] as const
            ).map(([status, label]) => (
              <Chip
                key={status}
                size="small"
                label={label}
                color={application.status === status ? 'primary' : 'default'}
                variant={
                  application.status === status ||
                  ['CHANGES_REQUESTED', 'REJECTED', 'CANCELLED'].includes(application.status)
                    ? 'filled'
                    : 'outlined'
                }
              />
            ))}
            {['CHANGES_REQUESTED', 'REJECTED', 'CANCELLED'].includes(application.status) ? (
              <Chip
                size="small"
                color={application.status === 'REJECTED' ? 'error' : 'warning'}
                label={
                  application.status === 'CHANGES_REQUESTED'
                    ? 'Diminta perubahan'
                    : application.status === 'REJECTED'
                      ? 'Ditolak'
                      : 'Dibatalkan'
                }
              />
            ) : null}
          </Stack>
          <Typography variant="body2" color="text.secondary">
            Draft dibuat {new Date(application.createdAt).toLocaleString('id-ID')}
            {application.submittedAt
              ? ` · disubmit ${new Date(application.submittedAt).toLocaleString('id-ID')}`
              : ''}
            {revision.changeReason ? ` · alasan revisi terakhir: "${revision.changeReason}"` : ''}
          </Typography>
        </Paper>

        <Paper sx={{ p: 2.5 }}>
          <Typography variant="h3" component="h2" sx={{ mb: 1.5 }}>
            Riwayat & perbandingan revisi
          </Typography>
          {revisionsQuery.isError ? (
            <Alert severity="error" sx={{ mb: 1.5 }}>
              {revisionsQuery.error instanceof ApiClientError
                ? revisionsQuery.error.message
                : 'Riwayat revisi tidak dapat dimuat.'}
            </Alert>
          ) : null}
          {revisionsQuery.isLoading ? (
            <Typography color="text.secondary">Memuat riwayat revisi…</Typography>
          ) : null}
          {revisionsQuery.data && revisionsQuery.data.length > 0 ? (
            <Stack spacing={2}>
              <TableContainer>
                <Table size="small" aria-label="Riwayat revisi pengajuan">
                  <TableHead>
                    <TableRow>
                      <TableCell align="right">Revisi</TableCell>
                      <TableCell>Dibuat</TableCell>
                      <TableCell>Alasan perubahan</TableCell>
                      <TableCell>Stale flags</TableCell>
                    </TableRow>
                  </TableHead>
                  <TableBody>
                    {revisionsQuery.data.map((entry) => (
                      <TableRow key={entry.id}>
                        <TableCell align="right">
                          {entry.revisionNo}
                          {entry.id === application.currentRevisionId ? ' (aktif)' : ''}
                        </TableCell>
                        <TableCell>{new Date(entry.createdAt).toLocaleString('id-ID')}</TableCell>
                        <TableCell>{entry.changeReason ?? '—'}</TableCell>
                        <TableCell>{entry.staleFlags.join(', ') || '—'}</TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </TableContainer>

              {revisionsQuery.data.length >= 2
                ? (() => {
                    const revisions = revisionsQuery.data;
                    const previous = revisions[revisions.length - 2];
                    const latest = revisions[revisions.length - 1];
                    if (!previous || !latest) {
                      return null;
                    }
                    const previousLines = new Map(
                      previous.lines.map((line) => [line.sovItemId, line] as const),
                    );
                    const latestLines = new Map(
                      latest.lines.map((line) => [line.sovItemId, line] as const),
                    );
                    const itemIds = [...new Set([...previousLines.keys(), ...latestLines.keys()])];
                    const previousAdj = previous.adjustments.reduce(
                      (sum, adjustment) => sum + adjustment.amount,
                      0,
                    );
                    const latestAdj = latest.adjustments.reduce(
                      (sum, adjustment) => sum + adjustment.amount,
                      0,
                    );
                    return (
                      <Box>
                        <Typography variant="subtitle2" sx={{ mb: 1 }}>
                          Perbandingan revisi {previous.revisionNo} → revisi {latest.revisionNo}
                        </Typography>
                        <TableContainer>
                          <Table size="small" aria-label="Perbandingan revisi pengajuan">
                            <TableHead>
                              <TableRow>
                                <TableCell>Kode</TableCell>
                                <TableCell>Uraian</TableCell>
                                <TableCell align="right">Klaim rev {previous.revisionNo}</TableCell>
                                <TableCell align="right">Klaim rev {latest.revisionNo}</TableCell>
                                <TableCell align="right">Delta nilai</TableCell>
                              </TableRow>
                            </TableHead>
                            <TableBody>
                              {itemIds.map((sovItemId) => {
                                const before = previousLines.get(sovItemId);
                                const after = latestLines.get(sovItemId);
                                const beforeValue = before?.claimedCumValue ?? 0;
                                const afterValue = after?.claimedCumValue ?? 0;
                                const line = after ?? before;
                                return (
                                  <TableRow key={sovItemId}>
                                    <TableCell sx={{ fontFamily: 'var(--font-mono)' }}>
                                      {line?.code ?? sovItemId}
                                    </TableCell>
                                    <TableCell>{line?.description ?? '—'}</TableCell>
                                    <TableCell
                                      align="right"
                                      sx={{ fontFamily: 'var(--font-mono)' }}
                                    >
                                      {before
                                        ? before.measurementMode === 'QUANTITY'
                                          ? `${formatNumber(
                                              Number(before.claimedCumQty ?? '0'),
                                            )} · ${formatRupiah(before.claimedCumValue)}`
                                          : `${formatBasisPoints(
                                              before.claimedCumBp ?? 0,
                                            )} · ${formatRupiah(before.claimedCumValue)}`
                                        : '—'}
                                    </TableCell>
                                    <TableCell
                                      align="right"
                                      sx={{ fontFamily: 'var(--font-mono)' }}
                                    >
                                      {after
                                        ? after.measurementMode === 'QUANTITY'
                                          ? `${formatNumber(
                                              Number(after.claimedCumQty ?? '0'),
                                            )} · ${formatRupiah(after.claimedCumValue)}`
                                          : `${formatBasisPoints(
                                              after.claimedCumBp ?? 0,
                                            )} · ${formatRupiah(after.claimedCumValue)}`
                                        : '—'}
                                    </TableCell>
                                    <TableCell
                                      align="right"
                                      sx={{ fontFamily: 'var(--font-mono)' }}
                                    >
                                      {formatRupiah(afterValue - beforeValue)}
                                    </TableCell>
                                  </TableRow>
                                );
                              })}
                            </TableBody>
                          </Table>
                        </TableContainer>
                        <Typography variant="body2" color="text.secondary" sx={{ mt: 1 }}>
                          Total adjustment: revisi {previous.revisionNo} {formatRupiah(previousAdj)}{' '}
                          → revisi {latest.revisionNo} {formatRupiah(latestAdj)}.
                        </Typography>
                      </Box>
                    );
                  })()
                : null}
            </Stack>
          ) : null}
        </Paper>
      </Stack>

      <Dialog
        open={revisionDialog !== null}
        onClose={() => {
          if (!revisionMutation.isPending) {
            setRevisionDialog(null);
            setRevisionError(null);
          }
        }}
        maxWidth="sm"
        fullWidth
      >
        {revisionDialog ? (
          <>
            <DialogTitle>Buat revisi pengajuan {application.number}</DialogTitle>
            <DialogContent dividers>
              <Stack spacing={2} sx={{ pt: 1 }}>
                {revisionError ? <Alert severity="error">{revisionError}</Alert> : null}
                <Typography variant="body2" color="text.secondary">
                  Revisi baru menyalin baris klaim dan adjustment dari revisi{' '}
                  {application.currentRevisionNo}, lalu menaikkan nomor revisi. Revisi lama tetap
                  tersimpan.
                </Typography>
                <TextField
                  label="Alasan revisi"
                  value={revisionDialog.reason}
                  onChange={(event) =>
                    setRevisionDialog({ ...revisionDialog, reason: event.target.value })
                  }
                  required
                  multiline
                  minRows={2}
                  helperText="Minimal 5 karakter; wajib diisi."
                  fullWidth
                />
              </Stack>
            </DialogContent>
            <DialogActions>
              <Button
                onClick={() => {
                  setRevisionDialog(null);
                  setRevisionError(null);
                }}
                disabled={revisionMutation.isPending}
              >
                Batal
              </Button>
              <Button
                variant="contained"
                disabled={revisionMutation.isPending || revisionDialog.reason.trim().length < 5}
                onClick={() => {
                  setRevisionError(null);
                  revisionMutation.mutate(revisionDialog.reason.trim());
                }}
              >
                {revisionMutation.isPending ? 'Membuat revisi…' : 'Buat revisi'}
              </Button>
            </DialogActions>
          </>
        ) : null}
      </Dialog>
    </Box>
  );
}
