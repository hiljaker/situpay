'use client';

import { useEffect, useState } from 'react';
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
import { AmountSummary } from '@/components/amount-summary';
import { ApiClientError, apiFetch, createIdempotencyKey } from '@/lib/api';
import { describeApiDetails } from '@/lib/api-details';
import type { CertificateSummary } from '@/lib/certificates';
import { formatBasisPoints, formatNumber, formatRupiah } from '@/lib/format';
import {
  buildCertifiedLinePayload,
  hasCertificationErrors,
  initialCertificationInput,
  validateCertificationInput,
  type CertificationLine,
  type CertificationLineInput,
} from '@/lib/owner-certification';

interface MeResponse {
  user: { id: string; email: string; name: string };
  activeOrganization: { id: string; name: string; type: string; roles: string[] } | null;
}

interface ContractHeader {
  id: string;
  number: string;
  title: string;
}

type OwnerDecision = 'CERTIFY' | 'REQUEST_CHANGES' | 'REJECT';

interface DecisionDialogState {
  decision: OwnerDecision;
  comment: string;
}

interface ApplicationLine extends CertificationLine {
  category: string | null;
  quantity: string | null;
  unitRate: string | null;
  itemAmount: number;
  claimedCumValue: number;
  prevCertifiedCumValue: number;
  earnedCumQty: string | null;
  earnedCumBp: number | null;
  earnedCumValue: number;
  sortOrder: number;
}

interface ApplicationAdjustment {
  id: string;
  category: 'CORRECTION' | 'PENALTY' | 'OTHER';
  description: string;
  amount: number;
  affectsInvoiceDpp: boolean;
  referenceCertificateId: string | null;
  sortOrder: number;
}

interface CertifiedLine {
  sovItemId: string;
  certifiedCumQty: string | null;
  certifiedCumBp: number | null;
  certifiedCumValue: number;
  note: string | null;
}

interface OwnerApplication {
  id: string;
  contractId: string;
  periodId: string;
  periodLabel: string;
  periodSequence: number;
  periodStatus: string;
  number: string;
  status: string;
  currentRevisionNo: number;
  createdAt: string;
  updatedAt: string;
  submittedAt: string | null;
  certifiedAt: string | null;
  currentRevision: {
    id: string;
    revisionNo: number;
    contractVersionNo: number;
    measurementRevisionNo: number;
    changeReason: string | null;
    lines: ApplicationLine[];
    adjustments: ApplicationAdjustment[];
  } | null;
  totals: {
    claimedCumValue: number;
    prevCertifiedCumValue: number;
    claimedCurrentValue: number;
  };
  ownerDecision: string | null;
  ownerDecisionComment: string | null;
  ownerDecidedAt: string | null;
  latestDecision: {
    status: string;
    comment: string | null;
    decidedAt: string | null;
  } | null;
  certifiedLines: CertifiedLine[] | null;
  certificate: CertificateSummary | null;
  revisionHistory: {
    id: string;
    revisionNo: number;
    changeReason: string | null;
    staleFlags: string[];
    createdAt: string;
  }[];
}

interface ApplicationPreview {
  estimateLabel: string;
  taxPointDate: string;
  taxRuleSet: {
    code: string;
    name: string;
    ppnRateBp: number;
    ppnDppFactorNum: number;
    ppnDppFactorDen: number;
  };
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

const STATUS_LABELS: Record<string, string> = {
  CHANGES_REQUESTED: 'Diminta perubahan',
  OWNER_REVIEW: 'Review owner',
  CERTIFIED: 'Disertifikasi',
  REJECTED: 'Ditolak',
  CANCELLED: 'Dibatalkan',
};

const ADJUSTMENT_CATEGORY_LABELS: Record<ApplicationAdjustment['category'], string> = {
  CORRECTION: 'Koreksi',
  PENALTY: 'Denda',
  OTHER: 'Lainnya',
};

const DECISION_TITLES: Record<OwnerDecision, string> = {
  CERTIFY: 'Sertifikasi & terbitkan sertifikat',
  REQUEST_CHANGES: 'Minta perubahan pengajuan',
  REJECT: 'Tolak pengajuan',
};

const DECISION_CONFIRM_LABELS: Record<OwnerDecision, string> = {
  CERTIFY: 'Terbitkan sertifikat',
  REQUEST_CHANGES: 'Kirim permintaan perubahan',
  REJECT: 'Kirim penolakan',
};

function InfoRow({ label, value }: { label: string; value: string }) {
  return (
    <Stack direction="row" sx={{ justifyContent: 'space-between', gap: 2 }}>
      <Typography variant="body2" color="text.secondary">
        {label}
      </Typography>
      <Typography variant="body2" sx={{ textAlign: 'right' }}>
        {value}
      </Typography>
    </Stack>
  );
}

export default function OwnerPaymentApplicationDetailPage() {
  const params = useParams<{ contractId: string; applicationId: string }>();
  const contractId = Array.isArray(params.contractId)
    ? (params.contractId[0] ?? '')
    : params.contractId;
  const applicationId = Array.isArray(params.applicationId)
    ? (params.applicationId[0] ?? '')
    : params.applicationId;
  const queryClient = useQueryClient();

  const [lineInputs, setLineInputs] = useState<Record<string, CertificationLineInput>>({});
  const [loadedKey, setLoadedKey] = useState<string | null>(null);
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
  const appQuery = useQuery({
    queryKey: ['payment-application', applicationId],
    queryFn: () => apiFetch<OwnerApplication>(`/api/v1/payment-applications/${applicationId}`),
    enabled: meQuery.isSuccess && applicationId.length > 0,
    retry: false,
  });
  const previewQuery = useQuery({
    queryKey: ['payment-application-preview', applicationId, appQuery.data?.updatedAt],
    queryFn: () =>
      apiFetch<ApplicationPreview>(`/api/v1/payment-applications/${applicationId}/preview`),
    enabled: meQuery.isSuccess && appQuery.isSuccess,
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
    const nextInputs: Record<string, CertificationLineInput> = {};
    for (const line of application.currentRevision.lines) {
      nextInputs[line.sovItemId] = initialCertificationInput(line);
    }
    setLineInputs(nextInputs);
  }, [application, loadedKey]);

  const decisionMutation = useMutation({
    mutationFn: (current: DecisionDialogState) => {
      if (!application || !application.currentRevision) {
        throw new ApiClientError(400, 'VALIDATION_ERROR', 'Pengajuan belum dimuat.');
      }
      const comment = current.comment.trim();
      const body =
        current.decision === 'CERTIFY'
          ? {
              decision: 'CERTIFY' as const,
              ...(comment.length > 0 ? { comment } : {}),
              certifiedLines: application.currentRevision.lines.map((line) =>
                buildCertifiedLinePayload(
                  line,
                  lineInputs[line.sovItemId] ?? initialCertificationInput(line),
                ),
              ),
            }
          : { decision: current.decision, comment };
      return apiFetch<OwnerApplication>(
        `/api/v1/payment-applications/${applicationId}/owner-decision`,
        {
          method: 'POST',
          headers: { 'Idempotency-Key': createIdempotencyKey('owner-decision') },
          body,
        },
      );
    },
    onSuccess: async (updated) => {
      setDialog(null);
      setDialogError(null);
      queryClient.setQueryData(['payment-application', applicationId], updated);
      setNotice(
        updated.status === 'CERTIFIED'
          ? updated.certificate
            ? `Pengajuan disertifikasi. Sertifikat ${updated.certificate.certificateNo}${
                updated.certificate.invoiceNo ? ` / invoice ${updated.certificate.invoiceNo}` : ''
              } diterbitkan dengan net payable ${formatRupiah(
                updated.certificate.netPayable,
              )} dan jatuh tempo ${updated.certificate.dueDate ?? '—'}.`
            : 'Pengajuan disertifikasi.'
          : updated.status === 'CHANGES_REQUESTED'
            ? 'Permintaan perubahan terkirim ke kontraktor.'
            : 'Pengajuan ditolak.',
      );
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ['payment-application', applicationId] }),
        queryClient.invalidateQueries({ queryKey: ['payment-applications', contractId] }),
        queryClient.invalidateQueries({
          queryKey: ['payment-application-preview', applicationId],
        }),
        queryClient.invalidateQueries({ queryKey: ['portal-pending-applications'] }),
        queryClient.invalidateQueries({ queryKey: ['certificates', contractId] }),
      ]);
    },
    onError: async (error) => {
      setDialogError({
        message:
          error instanceof ApiClientError ? error.message : 'Keputusan tidak dapat disimpan.',
        details: describeApiDetails(error instanceof ApiClientError ? error.details : undefined),
      });
      if (error instanceof ApiClientError && error.code === 'APPLICATION_NOT_IN_OWNER_REVIEW') {
        await queryClient.invalidateQueries({ queryKey: ['payment-application', applicationId] });
      }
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
          Masuk dengan akun owner untuk meninjau pengajuan.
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
        <Button
          component={Link}
          href={`/portal/contracts/${contractId}/payment-applications`}
          sx={{ mt: 2 }}
        >
          Kembali ke daftar pengajuan
        </Button>
      </Box>
    );
  }

  if (!application || !application.currentRevision) {
    return null;
  }
  const revision = application.currentRevision;
  const contract = contractQuery.data;
  const roles = meQuery.data?.activeOrganization?.roles ?? [];
  const isOwnerReviewer = roles.includes('OWNER_REVIEWER');
  const canDecide = isOwnerReviewer && application.status === 'OWNER_REVIEW';
  const isCertified = application.status === 'CERTIFIED';
  const certifiedByItem = new Map(
    (application.certifiedLines ?? []).map((line) => [line.sovItemId, line] as const),
  );
  const lineErrors = new Map(
    revision.lines.map(
      (line) =>
        [
          line.sovItemId,
          validateCertificationInput(
            line,
            lineInputs[line.sovItemId] ?? initialCertificationInput(line),
          ),
        ] as const,
    ),
  );
  const hasInvalidLines = [...lineErrors.values()].some(hasCertificationErrors);
  const preview = previewQuery.data;

  function updateLineInput(sovItemId: string, patch: Partial<CertificationLineInput>) {
    setLineInputs((current) => ({
      ...current,
      [sovItemId]: {
        quantity: current[sovItemId]?.quantity ?? '',
        percent: current[sovItemId]?.percent ?? '',
        note: current[sovItemId]?.note ?? '',
        ...patch,
      },
    }));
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
        PORTAL OWNER — REVIEW PENGAJUAN —{' '}
        {(STATUS_LABELS[application.status] ?? application.status).toUpperCase()}
      </Typography>
      <Typography variant="h2" component="h1" sx={{ mb: 0.5 }}>
        {application.number}
      </Typography>
      <Typography color="text.secondary" sx={{ mb: 2 }}>
        {contract ? `Kontrak ${contract.number} — ${contract.title} · ` : ''}
        {application.periodSequence}. {application.periodLabel} · revisi{' '}
        {application.currentRevisionNo} · versi kontrak v{revision.contractVersionNo} · klaim
        kumulatif {formatRupiah(application.totals.claimedCumValue)} (periode ini{' '}
        {formatRupiah(application.totals.claimedCurrentValue)})
        {application.submittedAt
          ? ` · disubmit ${new Date(application.submittedAt).toLocaleString('id-ID')}`
          : ''}
      </Typography>
      <Stack direction="row" spacing={1} sx={{ mb: 3, flexWrap: 'wrap' }}>
        <Button
          component={Link}
          href={`/portal/contracts/${contractId}/payment-applications`}
          variant="outlined"
          size="small"
        >
          Daftar pengajuan
        </Button>
        <Button
          component={Link}
          href={`/portal/contracts/${contractId}`}
          variant="outlined"
          size="small"
        >
          Kontrak & versi
        </Button>
        <Button component={Link} href="/portal" variant="outlined" size="small">
          Kembali ke portal
        </Button>
      </Stack>

      <Stack spacing={2}>
        {notice ? <Alert severity="success">{notice}</Alert> : null}
        {application.status === 'OWNER_REVIEW' && !isOwnerReviewer ? (
          <Alert severity="info">
            Pengajuan menunggu keputusan Owner Reviewer. Akun Anda hanya dapat melihat.
          </Alert>
        ) : null}
        {isCertified ? (
          <Alert severity="success">
            Disertifikasi
            {application.ownerDecisionComment ? `: "${application.ownerDecisionComment}"` : ''}.
            {application.certificate
              ? ` Sertifikat ${application.certificate.certificateNo}${
                  application.certificate.invoiceNo
                    ? ` / invoice ${application.certificate.invoiceNo}`
                    : ''
                } · net payable ${formatRupiah(application.certificate.netPayable)}.`
              : ''}
          </Alert>
        ) : null}
        {application.status === 'CHANGES_REQUESTED' ? (
          <Alert severity="warning">
            Perubahan diminta
            {application.ownerDecisionComment ? `: "${application.ownerDecisionComment}"` : ''}.
            Menunggu revisi dari kontraktor.
          </Alert>
        ) : null}
        {application.status === 'REJECTED' ? (
          <Alert severity="error">
            Ditolak
            {application.ownerDecisionComment ? `: "${application.ownerDecisionComment}"` : ''}.
          </Alert>
        ) : null}
        {application.status === 'CANCELLED' ? (
          <Alert severity="info">Pengajuan dibatalkan oleh kontraktor.</Alert>
        ) : null}
        {application.ownerDecidedAt ? (
          <Typography variant="body2" color="text.secondary">
            Keputusan owner dicatat pada{' '}
            {new Date(application.ownerDecidedAt).toLocaleString('id-ID')}
            {application.ownerDecisionComment ? ` — "${application.ownerDecisionComment}"` : ''}.
          </Typography>
        ) : null}

        {application.certificate ? (
          <Paper sx={{ p: 2.5 }}>
            <Stack
              direction={{ xs: 'column', sm: 'row' }}
              spacing={1.5}
              sx={{ justifyContent: 'space-between', alignItems: { sm: 'center' } }}
            >
              <Box>
                <Typography variant="h3" component="h2" sx={{ mb: 1 }}>
                  Sertifikat terbit
                </Typography>
                <Stack spacing={0.75} sx={{ minWidth: { sm: 360 } }}>
                  <InfoRow label="Sertifikat" value={application.certificate.certificateNo} />
                  <InfoRow label="Invoice" value={application.certificate.invoiceNo ?? '—'} />
                  <InfoRow label="Tanggal terbit" value={application.certificate.issueDate} />
                  <InfoRow label="Jatuh tempo" value={application.certificate.dueDate ?? '—'} />
                  <InfoRow
                    label="Net payable"
                    value={formatRupiah(application.certificate.netPayable)}
                  />
                </Stack>
              </Box>
              <Button
                component={Link}
                href={`/portal/contracts/${contractId}/certificates/${application.certificate.id}`}
                variant="contained"
                size="small"
              >
                Lihat sertifikat & invoice
              </Button>
            </Stack>
          </Paper>
        ) : null}

        <Paper sx={{ p: 2.5 }}>
          <Typography variant="h3" component="h2" sx={{ mb: 1.5 }}>
            Klaim kumulatif & sertifikasi per item
          </Typography>
          <Typography variant="body2" color="text.secondary" sx={{ mb: 1.5 }}>
            Sertifikasi harus di antara prev certified dan klaim. Bila lebih rendah dari klaim,
            alasan per baris wajib diisi dan akan tercatat pada sertifikat.
          </Typography>
          <TableContainer>
            <Table size="small" aria-label="Sertifikasi per item pengajuan">
              <TableHead>
                <TableRow>
                  <TableCell>Kode</TableCell>
                  <TableCell>Uraian</TableCell>
                  <TableCell>Satuan</TableCell>
                  <TableCell align="right">Prev certified</TableCell>
                  <TableCell align="right">Earned (acuan)</TableCell>
                  <TableCell align="right">Klaim</TableCell>
                  <TableCell align="right">Sertifikasi owner</TableCell>
                  <TableCell>Catatan / alasan penurunan</TableCell>
                </TableRow>
              </TableHead>
              <TableBody>
                {revision.lines.map((line) => {
                  const input = lineInputs[line.sovItemId] ?? initialCertificationInput(line);
                  const errors = lineErrors.get(line.sovItemId) ?? {};
                  const certifiedLine = certifiedByItem.get(line.sovItemId);
                  return (
                    <TableRow key={line.id}>
                      <TableCell sx={{ fontFamily: 'var(--font-mono)' }}>{line.code}</TableCell>
                      <TableCell>{line.description}</TableCell>
                      <TableCell>{line.unit ?? '—'}</TableCell>
                      <TableCell align="right" sx={{ fontFamily: 'var(--font-mono)' }}>
                        {line.measurementMode === 'QUANTITY'
                          ? formatNumber(Number(line.prevCertifiedCumQty ?? '0'))
                          : formatBasisPoints(line.prevCertifiedCumBp ?? 0)}
                        <Typography variant="caption" color="text.secondary" component="div">
                          {formatRupiah(line.prevCertifiedCumValue)}
                        </Typography>
                      </TableCell>
                      <TableCell align="right" sx={{ fontFamily: 'var(--font-mono)' }}>
                        {line.measurementMode === 'QUANTITY'
                          ? formatNumber(Number(line.earnedCumQty ?? '0'))
                          : formatBasisPoints(line.earnedCumBp ?? 0)}
                        <Typography variant="caption" color="text.secondary" component="div">
                          {formatRupiah(line.earnedCumValue)}
                        </Typography>
                      </TableCell>
                      <TableCell align="right" sx={{ fontFamily: 'var(--font-mono)' }}>
                        {line.measurementMode === 'QUANTITY'
                          ? formatNumber(Number(line.claimedCumQty ?? '0'))
                          : formatBasisPoints(line.claimedCumBp ?? 0)}
                        <Typography variant="caption" color="text.secondary" component="div">
                          {formatRupiah(line.claimedCumValue)}
                        </Typography>
                      </TableCell>
                      <TableCell align="right" sx={{ minWidth: 160 }}>
                        {canDecide ? (
                          line.measurementMode === 'QUANTITY' ? (
                            <TextField
                              size="small"
                              label="Qty kumulatif"
                              value={input.quantity}
                              onChange={(event) =>
                                updateLineInput(line.sovItemId, { quantity: event.target.value })
                              }
                              error={errors.quantity !== undefined}
                              helperText={errors.quantity}
                              sx={{ width: 145 }}
                            />
                          ) : (
                            <TextField
                              size="small"
                              label="Kumulatif (%)"
                              value={input.percent}
                              onChange={(event) =>
                                updateLineInput(line.sovItemId, { percent: event.target.value })
                              }
                              error={errors.percent !== undefined}
                              helperText={errors.percent}
                              sx={{ width: 145 }}
                            />
                          )
                        ) : certifiedLine ? (
                          <>
                            <Box component="span" sx={{ fontFamily: 'var(--font-mono)' }}>
                              {line.measurementMode === 'QUANTITY'
                                ? formatNumber(Number(certifiedLine.certifiedCumQty ?? '0'))
                                : formatBasisPoints(certifiedLine.certifiedCumBp ?? 0)}
                            </Box>
                            <Typography variant="caption" color="text.secondary" component="div">
                              {formatRupiah(certifiedLine.certifiedCumValue)}
                            </Typography>
                          </>
                        ) : (
                          '—'
                        )}
                      </TableCell>
                      <TableCell sx={{ minWidth: 220 }}>
                        {canDecide ? (
                          <TextField
                            size="small"
                            label="Catatan (wajib bila < klaim)"
                            value={input.note}
                            onChange={(event) =>
                              updateLineInput(line.sovItemId, { note: event.target.value })
                            }
                            error={errors.note !== undefined}
                            helperText={errors.note}
                            fullWidth
                          />
                        ) : (
                          (certifiedLine?.note ?? '—')
                        )}
                      </TableCell>
                    </TableRow>
                  );
                })}
              </TableBody>
            </Table>
          </TableContainer>
        </Paper>

        {revision.adjustments.length > 0 ? (
          <Paper sx={{ p: 2.5 }}>
            <Typography variant="h3" component="h2" sx={{ mb: 1.5 }}>
              Adjustment pengajuan
            </Typography>
            <TableContainer>
              <Table size="small" aria-label="Adjustment pengajuan owner">
                <TableHead>
                  <TableRow>
                    <TableCell>Kategori</TableCell>
                    <TableCell>Deskripsi</TableCell>
                    <TableCell align="right">Amount</TableCell>
                    <TableCell>Masuk DPP</TableCell>
                    <TableCell>Referensi</TableCell>
                  </TableRow>
                </TableHead>
                <TableBody>
                  {revision.adjustments.map((adjustment) => (
                    <TableRow key={adjustment.id}>
                      <TableCell>{ADJUSTMENT_CATEGORY_LABELS[adjustment.category]}</TableCell>
                      <TableCell>{adjustment.description}</TableCell>
                      <TableCell align="right" sx={{ fontFamily: 'var(--font-mono)' }}>
                        {formatRupiah(adjustment.amount)}
                      </TableCell>
                      <TableCell>
                        {adjustment.affectsInvoiceDpp ? 'Ya' : 'Tidak (post-tax)'}
                      </TableCell>
                      <TableCell sx={{ fontFamily: 'var(--font-mono)', fontSize: '0.75rem' }}>
                        {adjustment.referenceCertificateId
                          ? adjustment.referenceCertificateId.slice(0, 8)
                          : '—'}
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </TableContainer>
          </Paper>
        ) : null}

        {canDecide ? (
          <Paper sx={{ p: 2.5 }}>
            <Typography variant="h3" component="h2" sx={{ mb: 1 }}>
              Keputusan owner
            </Typography>
            <Typography color="text.secondary" sx={{ mb: 2 }}>
              Sertifikasi menerbitkan sertifikat progres & invoice secara atomik, sekaligus mencatat
              pemulihan DP dan retensi di ledger. Minta perubahan atau tolak mewajibkan alasan.
            </Typography>
            {hasInvalidLines ? (
              <Alert severity="warning" sx={{ mb: 2 }}>
                Perbaiki input sertifikasi per item terlebih dahulu (batas prev/klaim dan alasan
                penurunan).
              </Alert>
            ) : null}
            <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1.5}>
              <Button
                variant="contained"
                disabled={hasInvalidLines || decisionMutation.isPending}
                onClick={() => {
                  setDialogError(null);
                  setDialog({ decision: 'CERTIFY', comment: '' });
                }}
              >
                Sertifikasi & terbitkan sertifikat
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

        <Paper sx={{ p: 2.5 }}>
          <Stack
            direction={{ xs: 'column', sm: 'row' }}
            spacing={1}
            sx={{ justifyContent: 'space-between', alignItems: { sm: 'center' }, mb: 1.5 }}
          >
            <Typography variant="h3" component="h2">
              Ringkasan estimasi (server)
            </Typography>
            {preview ? (
              <Typography variant="body2" color="text.secondary">
                Tanggal pajak {preview.taxPointDate} · rule set {preview.taxRuleSet.code}
              </Typography>
            ) : null}
          </Stack>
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
                  {describeApiDetails(previewQuery.error.details).map((detail, index) => (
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
                <Alert severity="warning">Flag stale: {preview.staleFlags.join(', ')}</Alert>
              ) : null}
              <AmountSummary
                items={[
                  { label: 'Nilai pekerjaan periode', value: preview.currentWorkValue },
                  { label: 'Pemulihan DP', value: preview.advanceRecovery },
                  { label: 'Retensi ditahan', value: preview.retentionWithheld },
                  { label: 'Adjustment DPP', value: preview.adjustmentsInDpp },
                  { label: 'Invoice DPP', value: preview.invoiceDpp },
                  { label: 'PPN', value: preview.ppnAmount },
                  { label: 'PPh dipotong', value: preview.pphDeducted },
                  { label: 'Adjustment post-tax', value: preview.adjustmentsPostTax },
                ]}
                netLabel="Net payable (estimasi jika sertifikasi penuh)"
                netPayable={preview.netPayable}
                footnote={`PPN ${formatBasisPoints(
                  preview.taxRuleSet.ppnRateBp,
                )} × DPP ${preview.taxRuleSet.ppnDppFactorNum}/${
                  preview.taxRuleSet.ppnDppFactorDen
                }; PPN ditagihkan ke owner ${formatRupiah(
                  preview.ppnChargedToOwner,
                )}; kapasitas retensi ${formatRupiah(
                  preview.retentionCapAmount,
                )} (sisa ${formatRupiah(
                  preview.remainingRetentionCap,
                )}). Angka final mengikuti sertifikat yang diterbitkan.`}
              />
            </Stack>
          ) : null}
        </Paper>

        {application.revisionHistory.length > 0 ? (
          <Paper sx={{ p: 2.5 }}>
            <Typography variant="h3" component="h2" sx={{ mb: 1.5 }}>
              Riwayat revisi
            </Typography>
            <TableContainer>
              <Table size="small" aria-label="Riwayat revisi pengajuan owner">
                <TableHead>
                  <TableRow>
                    <TableCell align="right">Revisi</TableCell>
                    <TableCell>Dibuat</TableCell>
                    <TableCell>Alasan perubahan</TableCell>
                  </TableRow>
                </TableHead>
                <TableBody>
                  {application.revisionHistory.map((entry) => (
                    <TableRow key={entry.id}>
                      <TableCell align="right">
                        {entry.revisionNo}
                        {entry.id === application.currentRevision?.id ? ' (aktif)' : ''}
                      </TableCell>
                      <TableCell>{new Date(entry.createdAt).toLocaleString('id-ID')}</TableCell>
                      <TableCell>{entry.changeReason ?? '—'}</TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </TableContainer>
          </Paper>
        ) : null}
      </Stack>

      <Dialog
        open={dialog !== null}
        onClose={() => {
          if (!decisionMutation.isPending) {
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
              {DECISION_TITLES[dialog.decision]} — {application.number}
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
                {dialog.decision === 'CERTIFY' ? (
                  <Alert severity="info" variant="outlined">
                    Sertifikat progres dan invoice akan diterbitkan atomik dengan nomor berurutan,
                    pemulihan DP, retensi, dan snapshot pajak. Setelah diterbitkan, sertifikat tidak
                    dapat diubah.
                  </Alert>
                ) : null}
                <Typography variant="body2" color="text.secondary">
                  {dialog.decision === 'CERTIFY'
                    ? 'Komentar opsional. Alasan penurunan per item sudah diisi pada tabel.'
                    : 'Komentar wajib diisi sebagai alasan yang dikirim ke kontraktor.'}
                </Typography>
                <TextField
                  label="Komentar"
                  value={dialog.comment}
                  onChange={(event) => setDialog({ ...dialog, comment: event.target.value })}
                  multiline
                  minRows={3}
                  required={dialog.decision !== 'CERTIFY'}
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
                disabled={decisionMutation.isPending}
              >
                Batal
              </Button>
              <Button
                variant="contained"
                color={dialog.decision === 'REJECT' ? 'error' : 'primary'}
                disabled={
                  decisionMutation.isPending ||
                  (dialog.decision !== 'CERTIFY' && dialog.comment.trim().length === 0)
                }
                onClick={() => {
                  setDialogError(null);
                  decisionMutation.mutate(dialog);
                }}
              >
                {decisionMutation.isPending
                  ? 'Menyimpan…'
                  : DECISION_CONFIRM_LABELS[dialog.decision]}
              </Button>
            </DialogActions>
          </>
        ) : null}
      </Dialog>
    </Box>
  );
}
