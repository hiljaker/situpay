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
  MenuItem,
  Paper,
  Stack,
  TextField,
  Typography,
} from '@mui/material';
import { ApiClientError, apiFetch, createIdempotencyKey } from '@/lib/api';
import {
  CHANGE_ORDER_STATUS_LABELS,
  computeLivePreview,
  emptyLineForm,
  lineAmountFromForm,
  lineFormToPayload,
  lineToFormState,
  sumLineForms,
  type ChangeOrder,
  type ChangeOrderLineForm,
  type ChangeOrderLinePayload,
  type MeasurementMode,
  type VariationPreview,
} from '@/lib/change-orders';
import { formatBasisPoints, formatRupiah } from '@/lib/format';

interface MeResponse {
  user: { id: string; email: string; name: string };
  activeOrganization: { id: string; name: string; type: string; roles: string[] } | null;
}

interface OrderDraft {
  title: string;
  reason: string;
  effectiveDate: string;
  lines: ChangeOrderLineForm[];
}

const EDITABLE_STATUSES = ['DRAFT', 'CHANGES_REQUESTED'];
const CANCELLABLE_STATUSES = ['DRAFT', 'CHANGES_REQUESTED', 'INTERNAL_REVIEW', 'OWNER_REVIEW'];

function formatApiDetails(details: unknown[] | undefined): string[] {
  if (!details) {
    return [];
  }
  return details.map((detail) => {
    if (typeof detail === 'string') {
      return detail;
    }
    if (detail !== null && typeof detail === 'object') {
      const record = detail as Record<string, unknown>;
      const field = typeof record.field === 'string' ? record.field : null;
      const reason =
        typeof record.reason === 'string'
          ? record.reason
          : typeof record.message === 'string'
            ? record.message
            : null;
      const code = typeof record.code === 'string' ? ` (${record.code})` : '';
      const body = reason ? `${reason}${code}` : JSON.stringify(record);
      return field ? `${field}: ${body}` : body;
    }
    return String(detail);
  });
}

function draftFromOrder(order: ChangeOrder): OrderDraft {
  return {
    title: order.title,
    reason: order.reason,
    effectiveDate: order.effectiveDate ?? '',
    lines: order.lines.map((line) => lineToFormState(line)),
  };
}

function signedRupiah(value: bigint): string {
  return formatRupiah(Number(value));
}

export default function ChangeOrderDetailPage() {
  const params = useParams<{ contractId: string; changeOrderId: string }>();
  const contractId = Array.isArray(params.contractId)
    ? (params.contractId[0] ?? '')
    : params.contractId;
  const changeOrderId = Array.isArray(params.changeOrderId)
    ? (params.changeOrderId[0] ?? '')
    : params.changeOrderId;
  const queryClient = useQueryClient();

  const [draft, setDraft] = useState<OrderDraft | null>(null);
  const [formErrors, setFormErrors] = useState<string[]>([]);
  const [apiError, setApiError] = useState<{ message: string; details: string[] } | null>(null);
  const [successMessage, setSuccessMessage] = useState<string | null>(null);

  const meQuery = useQuery({
    queryKey: ['me'],
    queryFn: () => apiFetch<MeResponse>('/api/v1/auth/me'),
    retry: false,
  });
  const orderQuery = useQuery({
    queryKey: ['change-order', changeOrderId],
    queryFn: () => apiFetch<ChangeOrder>(`/api/v1/change-orders/${changeOrderId}`),
    enabled: meQuery.isSuccess && changeOrderId.length > 0,
    retry: false,
  });
  const previewQuery = useQuery({
    queryKey: ['change-order-preview', changeOrderId],
    queryFn: () => apiFetch<VariationPreview>(`/api/v1/change-orders/${changeOrderId}/preview`),
    enabled: meQuery.isSuccess && changeOrderId.length > 0,
    retry: false,
  });

  const order = orderQuery.data;
  useEffect(() => {
    if (!order) {
      return;
    }
    setDraft(draftFromOrder(order));
  }, [order]);

  const saveMutation = useMutation({
    mutationFn: async () => {
      if (!draft) {
        throw new ApiClientError(400, 'VALIDATION_ERROR', 'Draft addendum belum dimuat.');
      }
      const errors: string[] = [];
      const lines: ChangeOrderLinePayload[] = [];
      if (draft.title.trim().length < 2) {
        errors.push('Judul addendum minimal 2 karakter.');
      }
      if (draft.reason.trim().length === 0) {
        errors.push('Alasan perubahan wajib diisi.');
      }
      draft.lines.forEach((line, index) => {
        const result = lineFormToPayload(line, index);
        if (result.ok) {
          lines.push(result.payload);
        } else {
          errors.push(...result.errors);
        }
      });
      if (errors.length > 0) {
        setFormErrors(errors);
        setApiError(null);
        setSuccessMessage(null);
        throw new ApiClientError(400, 'LINE_VALIDATION', errors[0] ?? 'Data baris tidak valid.');
      }
      setFormErrors([]);
      return apiFetch<ChangeOrder>(`/api/v1/change-orders/${changeOrderId}`, {
        method: 'PATCH',
        body: {
          title: draft.title.trim(),
          reason: draft.reason.trim(),
          effectiveDate: draft.effectiveDate.trim() === '' ? null : draft.effectiveDate.trim(),
          lines,
        },
      });
    },
    onSuccess: async (updated) => {
      setApiError(null);
      setSuccessMessage(
        `Draft addendum tersimpan (revisi ${updated.revisionNo}, ${updated.lines.length} baris).`,
      );
      queryClient.setQueryData(['change-order', changeOrderId], updated);
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ['change-order', changeOrderId] }),
        queryClient.invalidateQueries({ queryKey: ['change-order-preview', changeOrderId] }),
        queryClient.invalidateQueries({ queryKey: ['change-orders', contractId] }),
      ]);
    },
    onError: (error) => {
      if (error instanceof ApiClientError && error.code === 'LINE_VALIDATION') {
        return;
      }
      setSuccessMessage(null);
      setApiError({
        message:
          error instanceof ApiClientError ? error.message : 'Draft addendum tidak dapat disimpan.',
        details: formatApiDetails(error instanceof ApiClientError ? error.details : undefined),
      });
    },
  });

  const submitMutation = useMutation({
    mutationFn: () =>
      apiFetch<{ id: string; revisionNo: number }>(
        `/api/v1/change-orders/${changeOrderId}/submit`,
        {
          method: 'POST',
          headers: { 'Idempotency-Key': createIdempotencyKey('submit-co') },
        },
      ),
    onSuccess: async (approval) => {
      setApiError(null);
      setFormErrors([]);
      setSuccessMessage(
        `Addendum diajukan ke approval internal (siklus ${approval.revisionNo}). Pantau di menu Approval.`,
      );
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ['change-order', changeOrderId] }),
        queryClient.invalidateQueries({ queryKey: ['change-order-preview', changeOrderId] }),
        queryClient.invalidateQueries({ queryKey: ['change-orders', contractId] }),
        queryClient.invalidateQueries({ queryKey: ['approvals', 'pending'] }),
      ]);
    },
    onError: (error) => {
      setSuccessMessage(null);
      setApiError({
        message: error instanceof ApiClientError ? error.message : 'Addendum tidak dapat diajukan.',
        details: formatApiDetails(error instanceof ApiClientError ? error.details : undefined),
      });
    },
  });

  const cancelMutation = useMutation({
    mutationFn: () =>
      apiFetch<ChangeOrder>(`/api/v1/change-orders/${changeOrderId}/cancel`, {
        method: 'POST',
      }),
    onSuccess: async (cancelled) => {
      setApiError(null);
      setFormErrors([]);
      setSuccessMessage(`Addendum ${cancelled.number} dibatalkan.`);
      queryClient.setQueryData(['change-order', changeOrderId], cancelled);
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ['change-order', changeOrderId] }),
        queryClient.invalidateQueries({ queryKey: ['change-order-preview', changeOrderId] }),
        queryClient.invalidateQueries({ queryKey: ['change-orders', contractId] }),
      ]);
    },
    onError: (error) => {
      setSuccessMessage(null);
      setApiError({
        message:
          error instanceof ApiClientError ? error.message : 'Addendum tidak dapat dibatalkan.',
        details: formatApiDetails(error instanceof ApiClientError ? error.details : undefined),
      });
    },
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
          Masuk dulu untuk melihat addendum.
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
      </Box>
    );
  }

  if (!order || !draft) {
    return null;
  }

  const isEditable = EDITABLE_STATUSES.includes(order.status);
  const isCancellable = CANCELLABLE_STATUSES.includes(order.status);
  const localAddendum = sumLineForms(draft.lines);
  const preview = previewQuery.data;
  const live = preview ? computeLivePreview(preview, localAddendum) : null;

  function updateLine(index: number, patch: Partial<ChangeOrderLineForm>) {
    setDraft((current) => {
      if (!current) {
        return current;
      }
      return {
        ...current,
        lines: current.lines.map((line, lineIndex) =>
          lineIndex === index ? { ...line, ...patch } : line,
        ),
      };
    });
    setSuccessMessage(null);
  }

  function addLine() {
    setDraft((current) =>
      current ? { ...current, lines: [...current.lines, emptyLineForm()] } : current,
    );
    setSuccessMessage(null);
  }

  function removeLine(index: number) {
    setDraft((current) =>
      current
        ? { ...current, lines: current.lines.filter((_, lineIndex) => lineIndex !== index) }
        : current,
    );
    setSuccessMessage(null);
  }

  function handleCancel() {
    if (
      !window.confirm(
        `Batalkan addendum ${order?.number ?? ''}? Tindakan ini tidak dapat dibatalkan.`,
      )
    ) {
      return;
    }
    cancelMutation.mutate();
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
        ADDENDUM — {CHANGE_ORDER_STATUS_LABELS[order.status].toUpperCase()}
      </Typography>
      <Typography variant="h2" component="h1" sx={{ mb: 0.5 }}>
        {order.number} — {order.title}
      </Typography>
      <Typography color="text.secondary" sx={{ mb: 2 }}>
        Revisi {order.revisionNo} · efektif {order.effectiveDate ?? 'belum ditentukan'} · dampak
        tersimpan {formatRupiah(order.totalAmount)}
      </Typography>
      <Stack direction="row" spacing={1} sx={{ mb: 3, flexWrap: 'wrap' }}>
        <Button
          component={Link}
          href={`/contracts/${contractId}/change-orders`}
          variant="outlined"
          size="small"
        >
          Daftar addendum
        </Button>
        <Button
          component={Link}
          href={`/contracts/${contractId}/sov`}
          variant="outlined"
          size="small"
        >
          Editor SOV
        </Button>
        <Button component={Link} href={`/contracts/${contractId}`} variant="outlined" size="small">
          Kontrak & versi
        </Button>
      </Stack>

      {order.status === 'INTERNAL_REVIEW' ? (
        <Alert severity="info" sx={{ mb: 3 }}>
          Menunggu approval internal berurutan: Project Manager lalu Finance AR.
        </Alert>
      ) : null}
      {order.status === 'OWNER_REVIEW' ? (
        <Alert severity="info" sx={{ mb: 3 }}>
          Lolos approval internal dan menunggu keputusan Owner Reviewer.
        </Alert>
      ) : null}
      {order.status === 'CHANGES_REQUESTED' ? (
        <Alert severity="warning" sx={{ mb: 3 }}>
          {order.ownerDecisionComment
            ? `Owner meminta perubahan: "${order.ownerDecisionComment}". Perbarui isi addendum lalu simpan; status kembali ke Draft dan nomor revisi bertambah.`
            : 'Approval internal meminta perubahan. Perbarui isi addendum lalu simpan; status kembali ke Draft dan nomor revisi bertambah.'}
        </Alert>
      ) : null}
      {order.status === 'APPROVED' ? (
        <Alert severity="success" sx={{ mb: 3 }}>
          Disetujui owner{order.ownerDecisionComment ? `: "${order.ownerDecisionComment}"` : ''}.
          Kontrak mendapat versi baru dengan item SOV dari addendum ini; versi lama tetap tersimpan.
        </Alert>
      ) : null}
      {order.status === 'REJECTED' ? (
        <Alert severity="error" sx={{ mb: 3 }}>
          Ditolak{order.ownerDecisionComment ? `: "${order.ownerDecisionComment}"` : ''}. Addendum
          tidak dapat diajukan ulang; buat addendum baru bila perlu.
        </Alert>
      ) : null}
      {order.status === 'CANCELLED' ? (
        <Alert severity="info" sx={{ mb: 3 }}>
          Addendum dibatalkan dan tidak dapat diubah.
        </Alert>
      ) : null}
      {order.ownerDecidedAt ? (
        <Typography variant="body2" color="text.secondary" sx={{ mb: 2 }}>
          Keputusan owner dicatat pada {new Date(order.ownerDecidedAt).toLocaleString('id-ID')}
          {order.ownerDecisionComment ? ` — "${order.ownerDecisionComment}"` : ''}.
        </Typography>
      ) : null}

      <Box
        sx={{
          display: 'grid',
          gridTemplateColumns: { xs: '1fr', lg: 'minmax(0, 2fr) minmax(300px, 1fr)' },
          gap: 3,
          alignItems: 'start',
        }}
      >
        <Stack spacing={2}>
          <Paper sx={{ p: 2.5 }}>
            <Stack spacing={2}>
              <TextField
                label="Judul addendum"
                value={draft.title}
                onChange={(event) => {
                  setDraft({ ...draft, title: event.target.value });
                  setSuccessMessage(null);
                }}
                disabled={!isEditable}
                fullWidth
              />
              <TextField
                label="Alasan perubahan"
                value={draft.reason}
                onChange={(event) => {
                  setDraft({ ...draft, reason: event.target.value });
                  setSuccessMessage(null);
                }}
                disabled={!isEditable}
                multiline
                minRows={2}
                fullWidth
              />
              <TextField
                label="Tanggal efektif (opsional)"
                value={draft.effectiveDate}
                onChange={(event) => {
                  setDraft({ ...draft, effectiveDate: event.target.value });
                  setSuccessMessage(null);
                }}
                disabled={!isEditable}
                placeholder="YYYY-MM-DD"
                helperText="Kosongkan bila tanggal efektif belum ditetapkan."
                sx={{ maxWidth: 280 }}
              />
            </Stack>
          </Paper>

          <Paper sx={{ p: 2.5 }}>
            <Stack
              direction="row"
              sx={{ justifyContent: 'space-between', alignItems: 'center', mb: 1.5 }}
            >
              <Typography variant="h3" component="h2">
                Baris addendum ({draft.lines.length})
              </Typography>
              {isEditable ? (
                <Button variant="outlined" size="small" onClick={addLine}>
                  Tambah baris
                </Button>
              ) : null}
            </Stack>
            <Typography variant="body2" color="text.secondary" sx={{ mb: 2 }}>
              Baris tambah memakai amount positif. Baris kurang wajib mode WEIGHT dengan amount
              negatif dan kode baru — tidak mengurangi baris SOV dasar.
            </Typography>

            {draft.lines.length === 0 ? (
              <Typography color="text.secondary">Belum ada baris addendum.</Typography>
            ) : (
              <Stack spacing={2}>
                {draft.lines.map((line, index) => {
                  const amount = lineAmountFromForm(line);
                  return (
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
                        sx={{ justifyContent: 'space-between', alignItems: 'center', mb: 1.5 }}
                      >
                        <Typography
                          sx={{
                            fontFamily: 'var(--font-mono)',
                            fontSize: '0.75rem',
                            letterSpacing: '0.06em',
                            color: 'text.secondary',
                          }}
                        >
                          BARIS {index + 1}
                        </Typography>
                        {isEditable ? (
                          <Button size="small" color="error" onClick={() => removeLine(index)}>
                            Hapus
                          </Button>
                        ) : null}
                      </Stack>
                      <Box
                        sx={{
                          display: 'grid',
                          gridTemplateColumns: { xs: '1fr', sm: '1fr 1fr', md: 'repeat(4, 1fr)' },
                          gap: 1.5,
                        }}
                      >
                        <TextField
                          label="Kode SOV"
                          value={line.sovCode}
                          onChange={(event) => updateLine(index, { sovCode: event.target.value })}
                          disabled={!isEditable}
                          size="small"
                          required
                          fullWidth
                        />
                        <TextField
                          label="Uraian"
                          value={line.description}
                          onChange={(event) =>
                            updateLine(index, { description: event.target.value })
                          }
                          disabled={!isEditable}
                          size="small"
                          required
                          fullWidth
                          sx={{ gridColumn: { md: 'span 2' } }}
                        />
                        <TextField
                          select
                          label="Mode"
                          value={line.measurementMode}
                          onChange={(event) =>
                            updateLine(index, {
                              measurementMode: event.target.value as MeasurementMode,
                            })
                          }
                          disabled={!isEditable}
                          size="small"
                          fullWidth
                        >
                          <MenuItem value="QUANTITY">QUANTITY</MenuItem>
                          <MenuItem value="WEIGHT">WEIGHT</MenuItem>
                        </TextField>
                        <TextField
                          label="Satuan"
                          value={line.unit}
                          onChange={(event) => updateLine(index, { unit: event.target.value })}
                          disabled={!isEditable}
                          size="small"
                          fullWidth
                        />
                        <TextField
                          label="Kategori"
                          value={line.category}
                          onChange={(event) => updateLine(index, { category: event.target.value })}
                          disabled={!isEditable}
                          size="small"
                          fullWidth
                        />
                        {line.measurementMode === 'QUANTITY' ? (
                          <>
                            <TextField
                              label="Quantity"
                              value={line.quantity}
                              onChange={(event) =>
                                updateLine(index, { quantity: event.target.value })
                              }
                              disabled={!isEditable}
                              size="small"
                              helperText="Maks. 4 desimal"
                              fullWidth
                            />
                            <TextField
                              label="Harga satuan"
                              value={line.unitRate}
                              onChange={(event) =>
                                updateLine(index, { unitRate: event.target.value })
                              }
                              disabled={!isEditable}
                              size="small"
                              helperText="Maks. 2 desimal"
                              fullWidth
                            />
                          </>
                        ) : (
                          <TextField
                            label="Amount (boleh negatif)"
                            value={line.amount}
                            onChange={(event) => updateLine(index, { amount: event.target.value })}
                            disabled={!isEditable}
                            size="small"
                            helperText="Rupiah bulat, tidak nol"
                            fullWidth
                            sx={{ gridColumn: { md: 'span 2' } }}
                          />
                        )}
                        <Box sx={{ display: 'flex', alignItems: 'center' }}>
                          <Typography variant="body2" color="text.secondary">
                            Amount:{' '}
                            <Box
                              component="span"
                              sx={{ fontFamily: 'var(--font-mono)', color: 'text.primary' }}
                            >
                              {amount === null ? '—' : formatRupiah(Number(amount))}
                            </Box>
                          </Typography>
                        </Box>
                      </Box>
                    </Box>
                  );
                })}
              </Stack>
            )}
          </Paper>

          <Stack spacing={2}>
            {formErrors.length > 0 ? (
              <Alert severity="error">
                <Box component="ul" sx={{ m: 0, pl: 2.5 }}>
                  {formErrors.map((message, index) => (
                    <li key={`${message}-${index}`}>{message}</li>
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
            {successMessage ? <Alert severity="success">{successMessage}</Alert> : null}
            {isEditable || isCancellable ? (
              <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1.5}>
                {isEditable ? (
                  <Button
                    variant="contained"
                    onClick={() => {
                      setFormErrors([]);
                      setApiError(null);
                      saveMutation.mutate();
                    }}
                    disabled={saveMutation.isPending || cancelMutation.isPending}
                  >
                    {saveMutation.isPending ? 'Menyimpan…' : 'Simpan draft'}
                  </Button>
                ) : null}
                {isCancellable ? (
                  <Button
                    variant="outlined"
                    color="error"
                    onClick={handleCancel}
                    disabled={
                      cancelMutation.isPending || saveMutation.isPending || submitMutation.isPending
                    }
                  >
                    {cancelMutation.isPending ? 'Membatalkan…' : 'Batalkan addendum'}
                  </Button>
                ) : null}
                {isEditable ? (
                  <Button
                    variant="outlined"
                    onClick={() => {
                      if (
                        !window.confirm(
                          `Ajukan addendum ${order.number} ke approval internal (PM lalu Finance)?`,
                        )
                      ) {
                        return;
                      }
                      setFormErrors([]);
                      setApiError(null);
                      submitMutation.mutate();
                    }}
                    disabled={
                      submitMutation.isPending ||
                      saveMutation.isPending ||
                      cancelMutation.isPending ||
                      draft.lines.length === 0
                    }
                  >
                    {submitMutation.isPending ? 'Mengajukan…' : 'Ajukan ke approval'}
                  </Button>
                ) : null}
              </Stack>
            ) : null}
          </Stack>
        </Stack>

        <Paper sx={{ p: 2.5, position: { lg: 'sticky' }, top: { lg: 24 } }}>
          <Typography variant="h3" component="h2" sx={{ mb: 1.5 }}>
            Preview dampak nilai kontrak
          </Typography>
          {previewQuery.isLoading ? (
            <Typography color="text.secondary">Memuat preview…</Typography>
          ) : null}
          {previewQuery.isError ? (
            <Alert severity="error">
              {previewQuery.error instanceof ApiClientError
                ? previewQuery.error.message
                : 'Preview tidak dapat dimuat.'}
            </Alert>
          ) : null}
          {preview && live ? (
            <Stack spacing={1.25}>
              <Stack direction="row" sx={{ justifyContent: 'space-between', gap: 2 }}>
                <Typography variant="body2" color="text.secondary">
                  Nilai kontrak saat ini
                </Typography>
                <Typography variant="body2" sx={{ fontFamily: 'var(--font-mono)' }}>
                  {formatRupiah(preview.currentContractSum)}
                </Typography>
              </Stack>
              <Stack direction="row" sx={{ justifyContent: 'space-between', gap: 2 }}>
                <Typography variant="body2" color="text.secondary">
                  Dampak addendum (baris saat ini)
                </Typography>
                <Typography variant="body2" sx={{ fontFamily: 'var(--font-mono)' }}>
                  {signedRupiah(localAddendum)}
                </Typography>
              </Stack>
              <Stack direction="row" sx={{ justifyContent: 'space-between', gap: 2 }}>
                <Typography variant="body2" color="text.secondary">
                  Nilai kontrak setelah addendum
                </Typography>
                <Typography
                  variant="body2"
                  sx={{ fontFamily: 'var(--font-mono)', fontWeight: 600 }}
                >
                  {signedRupiah(live.proposedContractSum)}
                </Typography>
              </Stack>
              <Box sx={{ borderTop: '1px solid', borderColor: 'divider', my: 0.5 }} />
              <Stack direction="row" sx={{ justifyContent: 'space-between', gap: 2 }}>
                <Typography variant="body2" color="text.secondary">
                  Variasi disetujui sebelumnya
                </Typography>
                <Typography variant="body2" sx={{ fontFamily: 'var(--font-mono)' }}>
                  {formatRupiah(preview.approvedVariationAmount)}
                </Typography>
              </Stack>
              <Stack direction="row" sx={{ justifyContent: 'space-between', gap: 2 }}>
                <Typography variant="body2" color="text.secondary">
                  Variasi kumulatif
                </Typography>
                <Typography variant="body2" sx={{ fontFamily: 'var(--font-mono)' }}>
                  {signedRupiah(live.cumulativeVariationAmount)}
                </Typography>
              </Stack>
              <Stack direction="row" sx={{ justifyContent: 'space-between', gap: 2 }}>
                <Typography variant="body2" color="text.secondary">
                  Rasio variasi
                </Typography>
                <Typography variant="body2" sx={{ fontFamily: 'var(--font-mono)' }}>
                  {formatBasisPoints(Number(live.variationRatioBp))}
                </Typography>
              </Stack>
              <Stack direction="row" sx={{ justifyContent: 'space-between', gap: 2 }}>
                <Typography variant="body2" color="text.secondary">
                  Cap variasi
                </Typography>
                <Typography variant="body2" sx={{ fontFamily: 'var(--font-mono)' }}>
                  {preview.variationCap.capPercentBp === null
                    ? `Tanpa cap · ${preview.variationCap.enforcement}`
                    : `${formatBasisPoints(preview.variationCap.capPercentBp)} · ${preview.variationCap.enforcement}`}
                </Typography>
              </Stack>
              <Box sx={{ pt: 0.5 }}>
                {live.outcome === 'OK' ? (
                  <Chip size="small" color="success" label="Dalam batas cap" />
                ) : null}
                {live.outcome === 'WARN' ? (
                  <Chip size="small" color="warning" label="Melebihi cap — WARN" />
                ) : null}
                {live.outcome === 'BLOCK' ? (
                  <Chip size="small" color="error" label="Melebihi cap — BLOCK" />
                ) : null}
              </Box>
              {live.warning ? (
                <Alert severity={live.outcome === 'BLOCK' ? 'error' : 'warning'}>
                  {live.warning}
                </Alert>
              ) : null}
              <Typography variant="caption" color="text.secondary">
                Rasio = max(0, variasi kumulatif) / nilai kontrak baseline (
                {formatRupiah(preview.baselineContractSum)}), dibandingkan dengan kebijakan versi
                kontrak {preview.contractVersionNo}.
              </Typography>
            </Stack>
          ) : null}
        </Paper>
      </Box>
    </Box>
  );
}
