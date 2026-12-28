'use client';

import { useState, type FormEvent } from 'react';
import Link from 'next/link';
import { useParams } from 'next/navigation';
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
import { useMe } from '@/api/hooks/use-auth';
import { useCertificates } from '@/api/hooks/use-certificates';
import { useContract } from '@/api/hooks/use-contracts';
import {
  useAllocatePayment,
  useCreatePayment,
  usePayments,
  useReverseAllocation,
  useVoidPayment,
  type PaymentAllocationView,
  type PaymentMethod,
  type PaymentView,
} from '@/api/hooks/use-payments';
import { ApiClientError } from '@/lib/api';
import { describeApiDetails } from '@/lib/api-details';
import { CERTIFICATE_KIND_LABELS } from '@/lib/certificates';
import { formatRupiah } from '@/lib/format';

const METHOD_LABELS: Record<PaymentMethod, string> = {
  BANK_TRANSFER: 'Transfer bank',
  CHEQUE: 'Cek',
  CASH: 'Tunai',
  OTHER: 'Lainnya',
};

const METHOD_OPTIONS: PaymentMethod[] = ['BANK_TRANSFER', 'CHEQUE', 'CASH', 'OTHER'];

interface Feedback {
  severity: 'success' | 'error';
  message: string;
  details?: string[];
}

interface AllocateDialogState {
  payment: PaymentView;
  amounts: Record<string, string>;
}

interface ReverseDialogState {
  payment: PaymentView;
  allocation: PaymentAllocationView;
  reason: string;
}

function ErrorDetails({ details }: { details?: string[] }) {
  if (!details || details.length === 0) {
    return null;
  }
  return (
    <Box component="ul" sx={{ m: 0, mt: 0.5, pl: 2.5 }}>
      {details.map((detail, index) => (
        <li key={`${detail}-${index}`}>{detail}</li>
      ))}
    </Box>
  );
}

export default function PaymentsPage() {
  const params = useParams<{ contractId: string }>();
  const contractId = Array.isArray(params.contractId)
    ? (params.contractId[0] ?? '')
    : params.contractId;

  const [amount, setAmount] = useState('');
  const [paidAt, setPaidAt] = useState('');
  const [reference, setReference] = useState('');
  const [method, setMethod] = useState<PaymentMethod>('BANK_TRANSFER');
  const [note, setNote] = useState('');
  const [feedback, setFeedback] = useState<Feedback | null>(null);
  const [allocateDialog, setAllocateDialog] = useState<AllocateDialogState | null>(null);
  const [allocateError, setAllocateError] = useState<{ message: string; details: string[] } | null>(
    null,
  );
  const [reverseDialog, setReverseDialog] = useState<ReverseDialogState | null>(null);
  const [reverseError, setReverseError] = useState<{ message: string; details: string[] } | null>(
    null,
  );

  const meQuery = useMe();
  const contractQuery = useContract(contractId, { enabled: meQuery.isSuccess });
  const paymentsQuery = usePayments(contractId, { enabled: meQuery.isSuccess });
  const certificatesQuery = useCertificates(contractId, { enabled: meQuery.isSuccess });

  const createPayment = useCreatePayment(contractId, {
    onSuccess: (payment) => {
      setAmount('');
      setPaidAt('');
      setReference('');
      setMethod('BANK_TRANSFER');
      setNote('');
      setFeedback({
        severity: 'success',
        message: `Pembayaran ${payment.reference} sebesar ${formatRupiah(
          payment.amount,
        )} tercatat dengan unallocated credit ${formatRupiah(payment.unallocatedCredit)}.`,
      });
    },
    onError: (error) => {
      setFeedback({
        severity: 'error',
        message:
          error instanceof ApiClientError ? error.message : 'Pembayaran tidak dapat dicatat.',
        details: describeApiDetails(error instanceof ApiClientError ? error.details : undefined),
      });
    },
  });

  const allocatePayment = useAllocatePayment(contractId, {
    onSuccess: (payment) => {
      setAllocateDialog(null);
      setAllocateError(null);
      setFeedback({
        severity: 'success',
        message: `Alokasi tersimpan. Terpakai ${formatRupiah(
          payment.allocatedAmount,
        )}, unallocated credit ${formatRupiah(payment.unallocatedCredit)}.`,
      });
    },
    onError: (error) => {
      setAllocateError({
        message: error instanceof ApiClientError ? error.message : 'Alokasi tidak dapat disimpan.',
        details: describeApiDetails(error instanceof ApiClientError ? error.details : undefined),
      });
    },
  });

  const reverseAllocation = useReverseAllocation(contractId, {
    onSuccess: (payment) => {
      setReverseDialog(null);
      setReverseError(null);
      setFeedback({
        severity: 'success',
        message: `Alokasi di-reverse dengan entri baru (riwayat tetap tersimpan). Unallocated credit sekarang ${formatRupiah(
          payment.unallocatedCredit,
        )}.`,
      });
    },
    onError: (error) => {
      setReverseError({
        message: error instanceof ApiClientError ? error.message : 'Reversal tidak dapat disimpan.',
        details: describeApiDetails(error instanceof ApiClientError ? error.details : undefined),
      });
    },
  });

  const voidPayment = useVoidPayment(contractId, {
    onSuccess: (payment) => {
      setFeedback({
        severity: 'success',
        message: `Pembayaran ${payment.reference} di-void; baris pembayaran dan riwayat alokasi tetap tersimpan.`,
      });
    },
    onError: (error) => {
      setFeedback({
        severity: 'error',
        message:
          error instanceof ApiClientError ? error.message : 'Pembayaran tidak dapat di-void.',
        details: describeApiDetails(error instanceof ApiClientError ? error.details : undefined),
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
          Masuk dulu untuk melihat pembayaran.
        </Alert>
        <Button component={Link} href="/login" variant="contained">
          Masuk
        </Button>
      </Box>
    );
  }

  if (paymentsQuery.isError) {
    return (
      <Box sx={{ maxWidth: 640, mx: 'auto', px: 2, py: 6 }}>
        <Alert severity="error">
          {paymentsQuery.error instanceof ApiClientError
            ? paymentsQuery.error.message
            : 'Pembayaran tidak dapat dimuat.'}
        </Alert>
        <Button component={Link} href={`/contracts/${contractId}`} sx={{ mt: 2 }}>
          Kembali ke kontrak
        </Button>
      </Box>
    );
  }

  const contract = contractQuery.data;
  const payments = paymentsQuery.data ?? [];
  const certificates = certificatesQuery.data ?? [];
  const roles = meQuery.data?.activeOrganization?.roles ?? [];
  const canWrite = roles.includes('FINANCE_AR');

  function handleCreate(event: FormEvent) {
    event.preventDefault();
    setFeedback(null);
    const amountText = amount.trim();
    if (
      !/^\d+$/.test(amountText) ||
      !Number.isSafeInteger(Number(amountText)) ||
      Number(amountText) <= 0
    ) {
      setFeedback({
        severity: 'error',
        message: 'Amount harus bilangan bulat rupiah lebih dari 0.',
      });
      return;
    }
    if (!/^\d{4}-\d{2}-\d{2}$/.test(paidAt.trim())) {
      setFeedback({ severity: 'error', message: 'Tanggal bayar harus YYYY-MM-DD.' });
      return;
    }
    if (reference.trim().length === 0) {
      setFeedback({ severity: 'error', message: 'Referensi pembayaran wajib diisi.' });
      return;
    }
    createPayment.mutate({
      amount: Number(amountText),
      paidAt: paidAt.trim(),
      reference: reference.trim(),
      method,
      ...(note.trim().length > 0 ? { note: note.trim() } : {}),
    });
  }

  function openAllocate(payment: PaymentView) {
    setAllocateError(null);
    setAllocateDialog({ payment, amounts: {} });
  }

  function submitAllocate() {
    if (!allocateDialog) {
      return;
    }
    setAllocateError(null);
    const entries: { certificateId: string; amount: number }[] = [];
    for (const [certificateId, value] of Object.entries(allocateDialog.amounts)) {
      const trimmed = value.trim();
      if (trimmed.length === 0) {
        continue;
      }
      if (
        !/^\d+$/.test(trimmed) ||
        !Number.isSafeInteger(Number(trimmed)) ||
        Number(trimmed) <= 0
      ) {
        setAllocateError({
          message: 'Nominal alokasi harus bilangan bulat rupiah lebih dari 0.',
          details: [],
        });
        return;
      }
      entries.push({ certificateId, amount: Number(trimmed) });
    }
    if (entries.length === 0) {
      setAllocateError({ message: 'Isi minimal satu nominal alokasi.', details: [] });
      return;
    }
    const totalRequested = entries.reduce((sum, entry) => sum + entry.amount, 0);
    if (totalRequested > allocateDialog.payment.unallocatedCredit) {
      setAllocateError({
        message: `Total alokasi ${formatRupiah(totalRequested)} melebihi unallocated credit ${formatRupiah(
          allocateDialog.payment.unallocatedCredit,
        )}.`,
        details: [],
      });
      return;
    }
    allocatePayment.mutate({ paymentId: allocateDialog.payment.id, allocations: entries });
  }

  function submitReverse() {
    if (!reverseDialog || reverseDialog.reason.trim().length === 0) {
      return;
    }
    setReverseError(null);
    reverseAllocation.mutate({
      allocationId: reverseDialog.allocation.id,
      reason: reverseDialog.reason.trim(),
    });
  }

  const allocateEligibleCertificates = certificates.filter(
    (certificate) => certificate.outstanding > 0,
  );
  const allocateTotal = allocateDialog
    ? Object.values(allocateDialog.amounts).reduce((sum, value) => {
        const parsed = Number(value.trim());
        return /^\d+$/.test(value.trim()) && Number.isSafeInteger(parsed) ? sum + parsed : sum;
      }, 0)
    : 0;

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
        PEMBAYARAN & ALOKASI
      </Typography>
      <Typography variant="h2" component="h1" sx={{ mb: 0.5 }}>
        {contract ? `${contract.number} — ${contract.title}` : 'Pembayaran'}
      </Typography>
      <Typography color="text.secondary" sx={{ mb: 2 }}>
        Catat pembayaran owner yang diterima, alokasikan parsial ke satu atau beberapa sertifikat,
        dan reverse alokasi dengan baris baru beralasan. Void hanya untuk pembayaran tanpa alokasi
        aktif.
      </Typography>
      <Stack direction="row" spacing={1} sx={{ mb: 3, flexWrap: 'wrap' }}>
        <Button component={Link} href={`/contracts/${contractId}`} variant="outlined" size="small">
          Kontrak & versi
        </Button>
        <Button
          component={Link}
          href={`/contracts/${contractId}/position`}
          variant="outlined"
          size="small"
        >
          Posisi & underbilling
        </Button>
        <Button
          component={Link}
          href={`/contracts/${contractId}/certificates`}
          variant="outlined"
          size="small"
        >
          Sertifikat & invoice
        </Button>
        <Button
          component={Link}
          href={`/contracts/${contractId}/receivables`}
          variant="outlined"
          size="small"
        >
          Piutang & aging
        </Button>
      </Stack>

      <Stack spacing={2}>
        {feedback ? (
          <Alert severity={feedback.severity}>
            {feedback.message}
            <ErrorDetails details={feedback.details} />
          </Alert>
        ) : null}

        {!canWrite ? (
          <Alert severity="info" variant="outlined">
            Hanya Finance AR yang dapat mencatat pembayaran, alokasi, reversal, dan void.
          </Alert>
        ) : (
          <Paper sx={{ p: 2.5 }}>
            <Typography variant="h3" component="h2" sx={{ mb: 1.5 }}>
              Catat pembayaran
            </Typography>
            <Box component="form" onSubmit={handleCreate} noValidate>
              <Box
                sx={{
                  display: 'grid',
                  gridTemplateColumns: { xs: '1fr', md: '1fr 1fr 1.4fr 1fr' },
                  gap: 2,
                  mb: 2,
                }}
              >
                <TextField
                  label="Amount (Rp)"
                  value={amount}
                  onChange={(event) => setAmount(event.target.value)}
                  placeholder="mis. 250000000"
                  required
                  fullWidth
                />
                <TextField
                  label="Tanggal bayar"
                  value={paidAt}
                  onChange={(event) => setPaidAt(event.target.value)}
                  placeholder="YYYY-MM-DD"
                  required
                  fullWidth
                />
                <TextField
                  label="Referensi bank / bukti"
                  value={reference}
                  onChange={(event) => setReference(event.target.value)}
                  required
                  fullWidth
                />
                <TextField
                  select
                  label="Metode"
                  value={method}
                  onChange={(event) => setMethod(event.target.value as PaymentMethod)}
                  fullWidth
                >
                  {METHOD_OPTIONS.map((option) => (
                    <MenuItem key={option} value={option}>
                      {METHOD_LABELS[option]}
                    </MenuItem>
                  ))}
                </TextField>
              </Box>
              <TextField
                label="Catatan (opsional)"
                value={note}
                onChange={(event) => setNote(event.target.value)}
                fullWidth
              />
              <Box sx={{ mt: 2 }}>
                <Button type="submit" variant="contained" disabled={createPayment.isPending}>
                  {createPayment.isPending ? 'Menyimpan…' : 'Catat pembayaran'}
                </Button>
              </Box>
            </Box>
          </Paper>
        )}

        <Paper sx={{ p: 2.5 }}>
          <Stack
            direction={{ xs: 'column', sm: 'row' }}
            spacing={1}
            sx={{ justifyContent: 'space-between', alignItems: { sm: 'center' }, mb: 1.5 }}
          >
            <Typography variant="h3" component="h2">
              Daftar pembayaran
            </Typography>
            <Typography variant="body2" color="text.secondary">
              {payments.length} pembayaran
            </Typography>
          </Stack>
          {paymentsQuery.isLoading ? (
            <Typography color="text.secondary">Memuat pembayaran…</Typography>
          ) : null}
          {paymentsQuery.isSuccess && payments.length === 0 ? (
            <Typography color="text.secondary">Belum ada pembayaran tercatat.</Typography>
          ) : null}
          <Stack spacing={2}>
            {payments.map((payment) => {
              const reversedIds = new Set(
                payment.allocations
                  .map((allocation) => allocation.reversesAllocationId)
                  .filter((id): id is string => id !== null),
              );
              return (
                <Box
                  key={payment.id}
                  sx={{ p: 2, border: '1px solid', borderColor: 'divider', borderRadius: 1 }}
                >
                  <Stack
                    direction={{ xs: 'column', sm: 'row' }}
                    spacing={1.5}
                    sx={{ justifyContent: 'space-between', alignItems: { sm: 'center' } }}
                  >
                    <Box>
                      <Stack direction="row" spacing={1} sx={{ alignItems: 'center' }}>
                        <Typography variant="h4" component="h3">
                          {payment.reference}
                        </Typography>
                        <Chip
                          size="small"
                          label={payment.status === 'ACTIVE' ? 'Aktif' : 'Void'}
                          color={payment.status === 'ACTIVE' ? 'success' : 'default'}
                        />
                      </Stack>
                      <Typography variant="body2" color="text.secondary">
                        {METHOD_LABELS[payment.method]} · {payment.paidAt} · dicatat{' '}
                        {new Date(payment.createdAt).toLocaleString('id-ID')}
                        {payment.note ? ` · ${payment.note}` : ''}
                      </Typography>
                    </Box>
                    <Box sx={{ textAlign: { sm: 'right' } }}>
                      <Typography
                        variant="h5"
                        component="p"
                        sx={{ fontFamily: 'var(--font-mono)' }}
                      >
                        {formatRupiah(payment.amount)}
                      </Typography>
                      <Typography variant="body2" color="text.secondary">
                        Terpakai {formatRupiah(payment.allocatedAmount)} · unallocated{' '}
                        {formatRupiah(payment.unallocatedCredit)}
                      </Typography>
                    </Box>
                  </Stack>
                  {canWrite && payment.status === 'ACTIVE' ? (
                    <Stack direction="row" spacing={1} sx={{ mt: 1.5, flexWrap: 'wrap' }}>
                      <Button
                        variant="contained"
                        size="small"
                        disabled={payment.unallocatedCredit <= 0 || allocatePayment.isPending}
                        onClick={() => openAllocate(payment)}
                      >
                        Alokasikan
                      </Button>
                      <Button
                        variant="outlined"
                        color="error"
                        size="small"
                        disabled={payment.allocatedAmount > 0 || voidPayment.isPending}
                        onClick={() => {
                          if (
                            !window.confirm(
                              `Void pembayaran ${payment.reference}? Pembayaran tidak dihapus dan riwayat alokasi tetap tersimpan.`,
                            )
                          ) {
                            return;
                          }
                          setFeedback(null);
                          voidPayment.mutate(payment.id);
                        }}
                      >
                        {voidPayment.isPending ? 'Memproses…' : 'Void'}
                      </Button>
                    </Stack>
                  ) : null}
                  {payment.allocations.length > 0 ? (
                    <TableContainer sx={{ mt: 1.5 }}>
                      <Table size="small" aria-label={`Alokasi pembayaran ${payment.reference}`}>
                        <TableHead>
                          <TableRow>
                            <TableCell>Tanggal</TableCell>
                            <TableCell>Jenis</TableCell>
                            <TableCell>Sertifikat</TableCell>
                            <TableCell align="right">Nominal</TableCell>
                            <TableCell>Alasan reversal</TableCell>
                            {canWrite ? <TableCell align="right">Aksi</TableCell> : null}
                          </TableRow>
                        </TableHead>
                        <TableBody>
                          {payment.allocations.map((allocation) => {
                            const canReverse =
                              canWrite &&
                              payment.status === 'ACTIVE' &&
                              allocation.direction === 'ALLOCATE' &&
                              !reversedIds.has(allocation.id);
                            return (
                              <TableRow key={allocation.id}>
                                <TableCell>
                                  {new Date(allocation.allocatedAt).toLocaleString('id-ID')}
                                </TableCell>
                                <TableCell>
                                  <Chip
                                    size="small"
                                    label={
                                      allocation.direction === 'ALLOCATE' ? 'Alokasi' : 'Reversal'
                                    }
                                    color={
                                      allocation.direction === 'ALLOCATE' ? 'default' : 'warning'
                                    }
                                    variant={
                                      allocation.direction === 'ALLOCATE' ? 'outlined' : 'filled'
                                    }
                                  />
                                </TableCell>
                                <TableCell>
                                  <Button
                                    component={Link}
                                    href={`/contracts/${contractId}/certificates/${allocation.certificateId}`}
                                    size="small"
                                    sx={{ fontFamily: 'var(--font-mono)', p: 0, minWidth: 0 }}
                                  >
                                    {allocation.certificateNo}
                                  </Button>
                                  <Typography
                                    variant="caption"
                                    color="text.secondary"
                                    component="div"
                                  >
                                    {allocation.invoiceNo ?? '—'}
                                  </Typography>
                                </TableCell>
                                <TableCell align="right" sx={{ fontFamily: 'var(--font-mono)' }}>
                                  {allocation.direction === 'ALLOCATE' ? '+' : '−'}
                                  {formatRupiah(allocation.amount)}
                                </TableCell>
                                <TableCell>{allocation.reversalReason ?? '—'}</TableCell>
                                {canWrite ? (
                                  <TableCell align="right">
                                    {canReverse ? (
                                      <Button
                                        size="small"
                                        color="warning"
                                        onClick={() => {
                                          setReverseError(null);
                                          setReverseDialog({
                                            payment,
                                            allocation,
                                            reason: '',
                                          });
                                        }}
                                      >
                                        Reverse
                                      </Button>
                                    ) : (
                                      '—'
                                    )}
                                  </TableCell>
                                ) : null}
                              </TableRow>
                            );
                          })}
                        </TableBody>
                      </Table>
                    </TableContainer>
                  ) : null}
                </Box>
              );
            })}
          </Stack>
        </Paper>
      </Stack>

      <Dialog
        open={allocateDialog !== null}
        onClose={() => {
          if (!allocatePayment.isPending) {
            setAllocateDialog(null);
            setAllocateError(null);
          }
        }}
        maxWidth="md"
        fullWidth
      >
        {allocateDialog ? (
          <>
            <DialogTitle>Alokasikan pembayaran {allocateDialog.payment.reference}</DialogTitle>
            <DialogContent dividers>
              <Stack spacing={2} sx={{ pt: 1 }}>
                {allocateError ? (
                  <Alert severity="error">
                    {allocateError.message}
                    <ErrorDetails details={allocateError.details} />
                  </Alert>
                ) : null}
                <Typography variant="body2" color="text.secondary">
                  Unallocated credit tersedia{' '}
                  <strong>{formatRupiah(allocateDialog.payment.unallocatedCredit)}</strong>. Isi
                  nominal parsial pada satu atau beberapa sertifikat dengan outstanding &gt; 0.
                </Typography>
                {allocateEligibleCertificates.length === 0 ? (
                  <Typography color="text.secondary">
                    Tidak ada sertifikat dengan outstanding. Terbitkan sertifikat atau reverse
                    alokasi terlebih dahulu.
                  </Typography>
                ) : (
                  <TableContainer>
                    <Table size="small" aria-label="Sertifikat dengan outstanding">
                      <TableHead>
                        <TableRow>
                          <TableCell>Sertifikat</TableCell>
                          <TableCell>Jenis</TableCell>
                          <TableCell align="right">Net payable</TableCell>
                          <TableCell align="right">Outstanding</TableCell>
                          <TableCell align="right">Alokasi (Rp)</TableCell>
                        </TableRow>
                      </TableHead>
                      <TableBody>
                        {allocateEligibleCertificates.map((certificate) => (
                          <TableRow key={certificate.id}>
                            <TableCell>
                              <Typography
                                variant="body2"
                                sx={{ fontFamily: 'var(--font-mono)', fontWeight: 500 }}
                              >
                                {certificate.certificateNo}
                              </Typography>
                              <Typography variant="caption" color="text.secondary">
                                {certificate.invoiceNo ?? '—'}
                              </Typography>
                            </TableCell>
                            <TableCell>{CERTIFICATE_KIND_LABELS[certificate.kind]}</TableCell>
                            <TableCell align="right" sx={{ fontFamily: 'var(--font-mono)' }}>
                              {formatRupiah(certificate.netPayable)}
                            </TableCell>
                            <TableCell align="right" sx={{ fontFamily: 'var(--font-mono)' }}>
                              {formatRupiah(certificate.outstanding)}
                            </TableCell>
                            <TableCell align="right">
                              <TextField
                                size="small"
                                label="Nominal"
                                value={allocateDialog.amounts[certificate.id] ?? ''}
                                onChange={(event) =>
                                  setAllocateDialog({
                                    ...allocateDialog,
                                    amounts: {
                                      ...allocateDialog.amounts,
                                      [certificate.id]: event.target.value,
                                    },
                                  })
                                }
                                sx={{ width: 150 }}
                              />
                            </TableCell>
                          </TableRow>
                        ))}
                      </TableBody>
                    </Table>
                  </TableContainer>
                )}
                <Typography variant="body2" sx={{ fontFamily: 'var(--font-mono)' }}>
                  Total diminta: {formatRupiah(allocateTotal)}
                </Typography>
              </Stack>
            </DialogContent>
            <DialogActions>
              <Button
                onClick={() => {
                  setAllocateDialog(null);
                  setAllocateError(null);
                }}
                disabled={allocatePayment.isPending}
              >
                Batal
              </Button>
              <Button
                variant="contained"
                disabled={
                  allocatePayment.isPending ||
                  allocateEligibleCertificates.length === 0 ||
                  allocateTotal <= 0
                }
                onClick={submitAllocate}
              >
                {allocatePayment.isPending ? 'Menyimpan…' : 'Simpan alokasi'}
              </Button>
            </DialogActions>
          </>
        ) : null}
      </Dialog>

      <Dialog
        open={reverseDialog !== null}
        onClose={() => {
          if (!reverseAllocation.isPending) {
            setReverseDialog(null);
            setReverseError(null);
          }
        }}
        maxWidth="sm"
        fullWidth
      >
        {reverseDialog ? (
          <>
            <DialogTitle>Reverse alokasi ke {reverseDialog.allocation.certificateNo}</DialogTitle>
            <DialogContent dividers>
              <Stack spacing={2} sx={{ pt: 1 }}>
                {reverseError ? (
                  <Alert severity="error">
                    {reverseError.message}
                    <ErrorDetails details={reverseError.details} />
                  </Alert>
                ) : null}
                <Alert severity="info" variant="outlined">
                  Reversal membuat baris baru REVERSE sebesar{' '}
                  {formatRupiah(reverseDialog.allocation.amount)}; alokasi asal tidak dihapus dan
                  satu alokasi hanya dapat di-reverse sekali.
                </Alert>
                <TextField
                  label="Alasan reversal"
                  value={reverseDialog.reason}
                  onChange={(event) =>
                    setReverseDialog({ ...reverseDialog, reason: event.target.value })
                  }
                  multiline
                  minRows={3}
                  required
                  fullWidth
                />
              </Stack>
            </DialogContent>
            <DialogActions>
              <Button
                onClick={() => {
                  setReverseDialog(null);
                  setReverseError(null);
                }}
                disabled={reverseAllocation.isPending}
              >
                Batal
              </Button>
              <Button
                variant="contained"
                color="warning"
                disabled={reverseAllocation.isPending || reverseDialog.reason.trim().length === 0}
                onClick={submitReverse}
              >
                {reverseAllocation.isPending ? 'Menyimpan…' : 'Reverse alokasi'}
              </Button>
            </DialogActions>
          </>
        ) : null}
      </Dialog>
    </Box>
  );
}
