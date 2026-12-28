'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { useParams } from 'next/navigation';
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
import { ApiClientError, apiFetch, createIdempotencyKey } from '@/lib/api';
import { formatBasisPoints, formatNumber, formatRupiah } from '@/lib/format';
import {
  earnedForQuantity,
  earnedForWeight,
  lineWeightBp,
  quantityInputIsValid,
  type MeasurementView,
} from '@/lib/measurements';
import { bpToPercentInput, percentInputToBp } from '@/lib/policy';

interface MeResponse {
  user: { id: string; email: string; name: string };
  activeOrganization: { id: string; name: string; type: string; roles: string[] } | null;
}

interface ContractVersionResponse {
  versionNo: number;
  contractSum: number;
}

interface LineInput {
  cumQty: string;
  cumPercent: string;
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
        typeof record.field === 'string' ? record.field : null,
        typeof record.reason === 'string' ? record.reason : null,
        typeof record.maxQuantity === 'string' ? `maks ${record.maxQuantity}` : null,
      ].filter((part): part is string => part !== null);
      return parts.length > 0 ? parts.join(' · ') : JSON.stringify(record);
    }
    return String(detail);
  });
}

function inputsFromMeasurement(measurement: MeasurementView): Record<string, LineInput> {
  const result: Record<string, LineInput> = {};
  for (const line of measurement.lines) {
    result[line.sovItemId] = {
      cumQty: line.cumQty ?? '0',
      cumPercent: bpToPercentInput(line.cumPercentBp ?? 0),
    };
  }
  return result;
}

export default function MeasurementGridPage() {
  const params = useParams<{ contractId: string; periodId: string; measurementId: string }>();
  const contractId = Array.isArray(params.contractId)
    ? (params.contractId[0] ?? '')
    : params.contractId;
  const periodId = Array.isArray(params.periodId) ? (params.periodId[0] ?? '') : params.periodId;
  const measurementId = Array.isArray(params.measurementId)
    ? (params.measurementId[0] ?? '')
    : params.measurementId;
  const queryClient = useQueryClient();

  const [inputs, setInputs] = useState<Record<string, LineInput>>({});
  const [note, setNote] = useState('');
  const [loadedKey, setLoadedKey] = useState<string | null>(null);
  const [formError, setFormError] = useState<string | null>(null);
  const [apiError, setApiError] = useState<{ message: string; details: string[] } | null>(null);
  const [successMessage, setSuccessMessage] = useState<string | null>(null);

  const meQuery = useQuery({
    queryKey: ['me'],
    queryFn: () => apiFetch<MeResponse>('/api/v1/auth/me'),
    retry: false,
  });
  const measurementQuery = useQuery({
    queryKey: ['measurement', measurementId],
    queryFn: () => apiFetch<MeasurementView>(`/api/v1/measurements/${measurementId}`),
    enabled: meQuery.isSuccess && measurementId.length > 0,
    retry: false,
  });

  const measurement = measurementQuery.data;
  useEffect(() => {
    if (!measurement) {
      return;
    }
    const key = `${measurement.id}:${measurement.updatedAt}`;
    if (loadedKey === key) {
      return;
    }
    setLoadedKey(key);
    setInputs(inputsFromMeasurement(measurement));
    setNote(measurement.note ?? '');
  }, [measurement, loadedKey]);

  const versionNo = measurement?.contractVersionNo;
  const versionQuery = useQuery({
    queryKey: ['contract-version', contractId, versionNo],
    queryFn: () =>
      apiFetch<ContractVersionResponse>(`/api/v1/contracts/${contractId}/versions/${versionNo}`),
    enabled: versionNo !== undefined && contractId.length > 0,
    retry: false,
  });

  const saveMutation = useMutation({
    mutationFn: () => {
      if (!measurement) {
        throw new ApiClientError(400, 'VALIDATION_ERROR', 'Pengukuran belum dimuat.');
      }
      const lines: Record<string, unknown>[] = [];
      const errors: string[] = [];
      measurement.lines.forEach((line) => {
        const input = inputs[line.sovItemId] ?? { cumQty: '0', cumPercent: '0' };
        if (line.measurementMode === 'QUANTITY') {
          if (!quantityInputIsValid(input.cumQty, line.quantity ?? '0')) {
            errors.push(
              `Baris ${line.code}: kumulatif harus 0..${line.quantity ?? '0'} (maks. 4 desimal)`,
            );
          }
          lines.push({ sovItemId: line.sovItemId, cumQty: input.cumQty.trim() });
        } else {
          const bp = percentInputToBp(input.cumPercent);
          if (bp === null || bp < 0 || bp > 10_000) {
            errors.push(`Baris ${line.code}: kumulatif harus 0–100% (maks. 2 desimal)`);
          } else {
            lines.push({ sovItemId: line.sovItemId, cumPercentBp: bp });
          }
        }
      });
      if (errors.length > 0) {
        setFormError(errors.join(' · '));
        setApiError(null);
        setSuccessMessage(null);
        throw new ApiClientError(400, 'LINE_VALIDATION', errors[0] ?? 'Nilai baris tidak valid.');
      }
      setFormError(null);
      return apiFetch<MeasurementView>(`/api/v1/measurements/${measurementId}/lines`, {
        method: 'PUT',
        body: { lines, note },
      });
    },
    onSuccess: async (saved) => {
      setApiError(null);
      setSuccessMessage(
        `Draft pengukuran tersimpan (total earned ${formatRupiah(saved.totalEarned)}).`,
      );
      queryClient.setQueryData(['measurement', measurementId], saved);
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ['measurement', measurementId] }),
        queryClient.invalidateQueries({ queryKey: ['measurements', periodId] }),
      ]);
    },
    onError: (error) => {
      if (error instanceof ApiClientError && error.code === 'LINE_VALIDATION') {
        return;
      }
      setSuccessMessage(null);
      setApiError({
        message:
          error instanceof ApiClientError
            ? error.message
            : 'Draft pengukuran tidak dapat disimpan.',
        details: describeDetails(error instanceof ApiClientError ? error.details : undefined),
      });
    },
  });

  const confirmMutation = useMutation({
    mutationFn: () =>
      apiFetch<MeasurementView>(`/api/v1/measurements/${measurementId}/confirm`, {
        method: 'POST',
        headers: { 'Idempotency-Key': createIdempotencyKey('confirm-measurement') },
        body: {},
      }),
    onSuccess: async (saved) => {
      setApiError(null);
      setFormError(null);
      setSuccessMessage(
        `Pengukuran revisi ${saved.revisionNo} dikonfirmasi dan menjadi acuan earned periode.`,
      );
      queryClient.setQueryData(['measurement', measurementId], saved);
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ['measurement', measurementId] }),
        queryClient.invalidateQueries({ queryKey: ['measurements', periodId] }),
      ]);
    },
    onError: (error) => {
      setSuccessMessage(null);
      setApiError({
        message:
          error instanceof ApiClientError ? error.message : 'Pengukuran tidak dapat dikonfirmasi.',
        details: describeDetails(error instanceof ApiClientError ? error.details : undefined),
      });
    },
  });

  if (meQuery.isLoading || measurementQuery.isLoading) {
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
          Masuk dulu untuk membuka pengukuran.
        </Alert>
        <Button component={Link} href="/login" variant="contained">
          Masuk
        </Button>
      </Box>
    );
  }

  if (measurementQuery.isError) {
    return (
      <Box sx={{ maxWidth: 640, mx: 'auto', px: 2, py: 6 }}>
        <Alert severity="error">
          {measurementQuery.error instanceof ApiClientError
            ? measurementQuery.error.message
            : 'Pengukuran tidak dapat dimuat.'}
        </Alert>
      </Box>
    );
  }

  if (!measurement) {
    return null;
  }
  const roles = meQuery.data?.activeOrganization?.roles ?? [];
  const canWriteRole = roles.includes('QS_ENGINEER') || roles.includes('PROJECT_MANAGER');
  const isEditable =
    canWriteRole && measurement.status === 'DRAFT' && measurement.periodStatus === 'OPEN';
  const contractSum = versionQuery.data?.contractSum ?? 0;

  let liveTotal = 0n;
  const liveEarned = new Map<string, bigint | null>();
  for (const line of measurement.lines) {
    const input = inputs[line.sovItemId];
    let earned: bigint | null = null;
    if (input) {
      if (line.measurementMode === 'QUANTITY') {
        earned = line.unitRate ? earnedForQuantity(input.cumQty, line.unitRate) : null;
      } else {
        earned = earnedForWeight(line.itemAmount, percentInputToBp(input.cumPercent));
      }
    }
    liveEarned.set(line.sovItemId, earned);
    if (earned !== null) {
      liveTotal += earned;
    }
  }

  function updateInput(sovItemId: string, patch: Partial<LineInput>) {
    setInputs((current) => ({
      ...current,
      [sovItemId]: {
        cumQty: current[sovItemId]?.cumQty ?? '0',
        cumPercent: current[sovItemId]?.cumPercent ?? '0',
        ...patch,
      },
    }));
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
        OPNAME — REVISI {measurement.revisionNo} — {measurement.status}
      </Typography>
      <Typography variant="h2" component="h1" sx={{ mb: 0.5 }}>
        Pengukuran {measurement.periodLabel}
      </Typography>
      <Typography color="text.secondary" sx={{ mb: 2 }}>
        Versi kontrak v{measurement.contractVersionNo} · {measurement.itemCount} item · status
        periode {measurement.periodStatus}. Nilai kumulatif diisi dalam satuan progres item; earned
        dihitung otomatis (half-up per baris).
      </Typography>
      <Stack direction="row" spacing={1} sx={{ mb: 3, flexWrap: 'wrap' }}>
        <Button
          component={Link}
          href={`/contracts/${contractId}/periods/${periodId}`}
          variant="outlined"
          size="small"
        >
          Kembali ke periode
        </Button>
        <Button component={Link} href={`/contracts/${contractId}`} variant="outlined" size="small">
          Kontrak & versi
        </Button>
      </Stack>

      <Stack spacing={2}>
        {measurement.status === 'CONFIRMED' ? (
          <Alert severity="success">
            Pengukuran ini sudah dikonfirmasi dan bersifat immutable. Perubahan angka harus lewat
            revisi baru.
          </Alert>
        ) : null}
        {measurement.status === 'SUPERSEDED' ? (
          <Alert severity="info">Revisi ini sudah digantikan revisi yang lebih baru.</Alert>
        ) : null}
        {measurement.status === 'DRAFT' && measurement.periodStatus === 'CLOSED' ? (
          <Alert severity="info">Periode sudah ditutup; draft pengukuran terkunci.</Alert>
        ) : null}
        {measurement.status === 'DRAFT' && measurement.periodStatus === 'OPEN' && !canWriteRole ? (
          <Alert severity="info" variant="outlined">
            Hanya QS Engineer atau Project Manager yang dapat mengubah draft pengukuran.
          </Alert>
        ) : null}
        {measurement.note && !isEditable ? (
          <Alert severity="info" variant="outlined">
            Catatan: {measurement.note}
          </Alert>
        ) : null}

        <Paper sx={{ p: 2.5 }}>
          <Stack
            direction={{ xs: 'column', sm: 'row' }}
            spacing={1}
            sx={{ justifyContent: 'space-between', alignItems: { sm: 'center' }, mb: 1.5 }}
          >
            <Typography variant="h3" component="h2">
              Grid opname
            </Typography>
            <Typography variant="body2" color="text.secondary">
              Total earned (live):{' '}
              <Box
                component="span"
                sx={{ fontFamily: 'var(--font-mono)', color: 'text.primary', fontWeight: 600 }}
              >
                {formatRupiah(Number(liveTotal))}
              </Box>
            </Typography>
          </Stack>
          <TableContainer>
            <Table size="small" aria-label="Grid opname kumulatif">
              <TableHead>
                <TableRow>
                  <TableCell>Kode</TableCell>
                  <TableCell>Uraian</TableCell>
                  <TableCell>Satuan</TableCell>
                  <TableCell align="right">Kapasitas</TableCell>
                  <TableCell align="right">Bobot item</TableCell>
                  <TableCell align="right">Kumulatif</TableCell>
                  <TableCell align="right">Earned kumulatif</TableCell>
                </TableRow>
              </TableHead>
              <TableBody>
                {measurement.lines.map((line) => {
                  const input = inputs[line.sovItemId] ?? { cumQty: '0', cumPercent: '0' };
                  const earned = liveEarned.get(line.sovItemId) ?? null;
                  return (
                    <TableRow key={line.id}>
                      <TableCell sx={{ fontFamily: 'var(--font-mono)' }}>{line.code}</TableCell>
                      <TableCell>
                        {line.description}
                        {line.category ? (
                          <Typography variant="caption" color="text.secondary" component="div">
                            {line.category}
                          </Typography>
                        ) : null}
                      </TableCell>
                      <TableCell>{line.unit ?? '—'}</TableCell>
                      <TableCell align="right" sx={{ fontFamily: 'var(--font-mono)' }}>
                        {line.measurementMode === 'QUANTITY'
                          ? `${formatNumber(Number(line.quantity ?? '0'))} × ${formatRupiah(
                              Math.round(Number(line.unitRate ?? '0')),
                            )}`
                          : formatRupiah(line.itemAmount)}
                      </TableCell>
                      <TableCell align="right" sx={{ fontFamily: 'var(--font-mono)' }}>
                        {contractSum > 0
                          ? formatBasisPoints(lineWeightBp(line.itemAmount, contractSum))
                          : '—'}
                      </TableCell>
                      <TableCell align="right" sx={{ minWidth: 150 }}>
                        {line.measurementMode === 'QUANTITY' ? (
                          <TextField
                            size="small"
                            label="Qty kumulatif"
                            value={input.cumQty}
                            onChange={(event) =>
                              updateInput(line.sovItemId, { cumQty: event.target.value })
                            }
                            disabled={!isEditable}
                            sx={{ width: 130 }}
                          />
                        ) : (
                          <TextField
                            size="small"
                            label="Kumulatif (%)"
                            value={input.cumPercent}
                            onChange={(event) =>
                              updateInput(line.sovItemId, { cumPercent: event.target.value })
                            }
                            disabled={!isEditable}
                            sx={{ width: 130 }}
                          />
                        )}
                      </TableCell>
                      <TableCell align="right" sx={{ fontFamily: 'var(--font-mono)' }}>
                        {earned === null ? '—' : formatRupiah(Number(earned))}
                      </TableCell>
                    </TableRow>
                  );
                })}
              </TableBody>
            </Table>
          </TableContainer>
          <TextField
            label="Catatan revisi"
            value={note}
            onChange={(event) => {
              setNote(event.target.value);
              setSuccessMessage(null);
            }}
            disabled={!isEditable}
            multiline
            minRows={2}
            helperText="Wajib (min. 10 karakter) bila revisi menurunkan nilai item dibanding revisi CONFIRMED sebelumnya."
            fullWidth
            sx={{ mt: 2 }}
          />
        </Paper>

        {formError ? <Alert severity="error">{formError}</Alert> : null}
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

        {isEditable ||
        (measurement.status === 'DRAFT' &&
          measurement.periodStatus === 'OPEN' &&
          roles.includes('PROJECT_MANAGER')) ? (
          <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1.5}>
            {isEditable ? (
              <Button
                variant="contained"
                onClick={() => saveMutation.mutate()}
                disabled={saveMutation.isPending || confirmMutation.isPending}
              >
                {saveMutation.isPending ? 'Menyimpan…' : 'Simpan draft'}
              </Button>
            ) : null}
            {measurement.status === 'DRAFT' &&
            measurement.periodStatus === 'OPEN' &&
            roles.includes('PROJECT_MANAGER') ? (
              <Button
                variant="outlined"
                onClick={() => {
                  if (
                    !window.confirm(
                      `Konfirmasi pengukuran revisi ${measurement.revisionNo}? Setelah dikonfirmasi, pengukuran menjadi acuan earned dan tidak dapat diubah.`,
                    )
                  ) {
                    return;
                  }
                  setApiError(null);
                  setFormError(null);
                  confirmMutation.mutate();
                }}
                disabled={saveMutation.isPending || confirmMutation.isPending}
              >
                {confirmMutation.isPending ? 'Mengonfirmasi…' : 'Konfirmasi pengukuran'}
              </Button>
            ) : null}
          </Stack>
        ) : null}
      </Stack>
    </Box>
  );
}
