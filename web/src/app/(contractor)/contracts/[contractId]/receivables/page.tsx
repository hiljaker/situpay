'use client';

import { useState } from 'react';
import Link from 'next/link';
import { useParams } from 'next/navigation';
import {
  Alert,
  Box,
  Button,
  Chip,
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
import { useArAging, useReceivables, type AgingBucket } from '@/api/hooks/use-ar';
import { useMe } from '@/api/hooks/use-auth';
import { useContract } from '@/api/hooks/use-contracts';
import { ApiClientError, apiUrl } from '@/lib/api';
import { describeApiDetails } from '@/lib/api-details';
import { CERTIFICATE_KIND_LABELS, PAYMENT_STATUS_LABELS } from '@/lib/certificates';
import { formatRupiah } from '@/lib/format';

const BUCKET_LABELS: Record<AgingBucket, string> = {
  CURRENT: 'Current (belum jatuh tempo)',
  D1_30: '1–30 hari',
  D31_60: '31–60 hari',
  D61_90: '61–90 hari',
  D90_PLUS: '> 90 hari',
};

const EXPORT_ROLES = ['CONTRACTOR_ADMIN', 'FINANCE_AR'];

function Metric({ label, value, note }: { label: string; value: string; note: string }) {
  return (
    <Box>
      <Typography variant="body2" color="text.secondary">
        {label}
      </Typography>
      <Typography variant="h6" component="p" sx={{ fontFamily: 'var(--font-mono)' }}>
        {value}
      </Typography>
      <Typography variant="caption" color="text.secondary">
        {note}
      </Typography>
    </Box>
  );
}

export default function ReceivablesPage() {
  const params = useParams<{ contractId: string }>();
  const contractId = Array.isArray(params.contractId)
    ? (params.contractId[0] ?? '')
    : params.contractId;
  const [asOfInput, setAsOfInput] = useState('');
  const [asOf, setAsOf] = useState('');

  const meQuery = useMe();
  const contractQuery = useContract(contractId, { enabled: meQuery.isSuccess });
  const receivablesQuery = useReceivables(contractId, asOf, { enabled: meQuery.isSuccess });
  const agingQuery = useArAging(contractId, asOf, { enabled: meQuery.isSuccess });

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
          Masuk dulu untuk melihat piutang dan aging.
        </Alert>
        <Button component={Link} href="/login" variant="contained">
          Masuk
        </Button>
      </Box>
    );
  }

  if (receivablesQuery.isError || agingQuery.isError) {
    const error = receivablesQuery.error ?? agingQuery.error;
    return (
      <Box sx={{ maxWidth: 640, mx: 'auto', px: 2, py: 6 }}>
        <Alert severity="error">
          {error instanceof ApiClientError ? error.message : 'Laporan piutang tidak dapat dimuat.'}
          {error instanceof ApiClientError ? (
            <Box component="ul" sx={{ m: 0, mt: 0.5, pl: 2.5 }}>
              {describeApiDetails(error.details).map((detail, index) => (
                <li key={`${detail}-${index}`}>{detail}</li>
              ))}
            </Box>
          ) : null}
        </Alert>
        <Button component={Link} href={`/contracts/${contractId}`} sx={{ mt: 2 }}>
          Kembali ke kontrak
        </Button>
      </Box>
    );
  }

  const contract = contractQuery.data;
  const receivables = receivablesQuery.data;
  const aging = agingQuery.data;
  const roles = meQuery.data?.activeOrganization?.roles ?? [];
  const canExport = EXPORT_ROLES.some((role) => roles.includes(role));
  const csvSuffix = asOf.trim().length > 0 ? `&asOf=${encodeURIComponent(asOf.trim())}` : '';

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
        PIUTANG & AGING
      </Typography>
      <Typography variant="h2" component="h1" sx={{ mb: 0.5 }}>
        {contract ? `${contract.number} — ${contract.title}` : 'Register piutang'}
      </Typography>
      <Typography color="text.secondary" sx={{ mb: 2 }}>
        Outstanding = net payable − alokasi aktif pembayaran; due date = tanggal terbit + termin
        pembayaran kebijakan. Aging dihitung per tanggal as-of dan mencakup sertifikat progres serta
        pelepasan retensi yang masih memiliki outstanding.
      </Typography>
      <Stack direction="row" spacing={1} sx={{ mb: 3, flexWrap: 'wrap' }}>
        <Button component={Link} href={`/contracts/${contractId}`} variant="outlined" size="small">
          Kontrak & versi
        </Button>
        <Button
          component={Link}
          href={`/contracts/${contractId}/payments`}
          variant="outlined"
          size="small"
        >
          Pembayaran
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
          href={`/contracts/${contractId}/position`}
          variant="outlined"
          size="small"
        >
          Posisi & underbilling
        </Button>
      </Stack>

      <Stack spacing={2}>
        <Paper sx={{ p: 2.5 }}>
          <Stack
            direction={{ xs: 'column', sm: 'row' }}
            spacing={1.5}
            sx={{ alignItems: { sm: 'flex-end' }, flexWrap: 'wrap' }}
          >
            <TextField
              label="Tanggal as-of"
              value={asOfInput}
              onChange={(event) => setAsOfInput(event.target.value)}
              placeholder="YYYY-MM-DD"
              helperText="Kosongkan untuk hari ini (GMT+7)."
              sx={{ width: 240 }}
            />
            <Button
              variant="contained"
              onClick={() => {
                setAsOf(asOfInput.trim());
              }}
            >
              Terapkan tanggal
            </Button>
            {asOf.length > 0 || asOfInput.length > 0 ? (
              <Button
                variant="text"
                onClick={() => {
                  setAsOfInput('');
                  setAsOf('');
                }}
              >
                Reset ke hari ini
              </Button>
            ) : null}
            {canExport ? (
              <>
                <Button
                  variant="outlined"
                  size="small"
                  component="a"
                  href={apiUrl(
                    `/api/v1/contracts/${contractId}/receivables?format=csv${csvSuffix}`,
                  )}
                >
                  Unduh CSV register
                </Button>
                <Button
                  variant="outlined"
                  size="small"
                  component="a"
                  href={apiUrl(`/api/v1/contracts/${contractId}/ar-aging?format=csv${csvSuffix}`)}
                >
                  Unduh CSV aging
                </Button>
              </>
            ) : null}
          </Stack>
          {!canExport ? (
            <Typography variant="caption" color="text.secondary" sx={{ display: 'block', mt: 1 }}>
              Ekspor CSV hanya tersedia untuk Contractor Admin atau Finance AR.
            </Typography>
          ) : null}
          {receivables ? (
            <Typography variant="body2" color="text.secondary" sx={{ mt: 1.5 }}>
              As of {receivables.asOf} · {receivables.items.length} sertifikat terbit
            </Typography>
          ) : null}
        </Paper>

        {receivables && aging ? (
          <>
            <Paper sx={{ p: 2.5 }}>
              <Typography variant="h3" component="h2" sx={{ mb: 2 }}>
                Ringkasan piutang per {receivables.asOf}
              </Typography>
              <Box
                sx={{
                  display: 'grid',
                  gridTemplateColumns: { xs: '1fr', sm: 'repeat(3, 1fr)' },
                  gap: 2.5,
                }}
              >
                <Metric
                  label="Total net payable"
                  value={formatRupiah(receivables.totals.netPayable)}
                  note="Seluruh sertifikat terbit s.d. tanggal as-of"
                />
                <Metric
                  label="Total terbayar"
                  value={formatRupiah(receivables.totals.paid)}
                  note="Alokasi aktif pembayaran (ACTIVE)"
                />
                <Metric
                  label="Total outstanding"
                  value={formatRupiah(receivables.totals.outstanding)}
                  note="Sisa piutang belum teralokasi"
                />
              </Box>
            </Paper>

            <Paper sx={{ p: 2.5 }}>
              <Typography variant="h3" component="h2" sx={{ mb: 1.5 }}>
                Aging per bucket
              </Typography>
              <Box
                sx={{
                  display: 'grid',
                  gridTemplateColumns: { xs: '1fr 1fr', md: 'repeat(5, 1fr)' },
                  gap: 2,
                }}
              >
                {aging.buckets.map((bucket) => (
                  <Box
                    key={bucket.bucket}
                    sx={{
                      p: 1.5,
                      border: '1px solid',
                      borderColor: bucket.amount > 0 ? 'warning.main' : 'divider',
                      borderRadius: 1,
                    }}
                  >
                    <Typography variant="body2" color="text.secondary">
                      {BUCKET_LABELS[bucket.bucket]}
                    </Typography>
                    <Typography variant="h6" component="p" sx={{ fontFamily: 'var(--font-mono)' }}>
                      {formatRupiah(bucket.amount)}
                    </Typography>
                    <Typography variant="caption" color="text.secondary">
                      {bucket.count} sertifikat
                    </Typography>
                  </Box>
                ))}
              </Box>
            </Paper>

            <Paper sx={{ p: 2.5 }}>
              <Stack
                direction={{ xs: 'column', sm: 'row' }}
                spacing={1}
                sx={{ justifyContent: 'space-between', alignItems: { sm: 'center' }, mb: 1.5 }}
              >
                <Typography variant="h3" component="h2">
                  Register piutang
                </Typography>
                <Typography variant="body2" color="text.secondary">
                  {receivables.items.length} sertifikat
                </Typography>
              </Stack>
              {receivables.items.length === 0 ? (
                <Typography color="text.secondary">
                  Belum ada sertifikat yang terbit sampai tanggal as-of ini.
                </Typography>
              ) : (
                <TableContainer>
                  <Table size="small" aria-label="Register piutang per sertifikat">
                    <TableHead>
                      <TableRow>
                        <TableCell>Sertifikat</TableCell>
                        <TableCell>Jenis</TableCell>
                        <TableCell>Terbit</TableCell>
                        <TableCell>Jatuh tempo</TableCell>
                        <TableCell align="right">Net payable</TableCell>
                        <TableCell align="right">Terbayar</TableCell>
                        <TableCell align="right">Outstanding</TableCell>
                        <TableCell>Status</TableCell>
                        <TableCell align="right">Terlambat</TableCell>
                        <TableCell>Bucket</TableCell>
                      </TableRow>
                    </TableHead>
                    <TableBody>
                      {receivables.items.map((item) => (
                        <TableRow key={item.certificateId}>
                          <TableCell>
                            <Button
                              component={Link}
                              href={`/contracts/${contractId}/certificates/${item.certificateId}`}
                              size="small"
                              sx={{ fontFamily: 'var(--font-mono)', p: 0, minWidth: 0 }}
                            >
                              {item.certificateNo}
                            </Button>
                            <Typography variant="caption" color="text.secondary" component="div">
                              {item.invoiceNo ?? '—'}
                            </Typography>
                          </TableCell>
                          <TableCell>
                            {CERTIFICATE_KIND_LABELS[item.kind]}
                            {item.releaseMilestone ? ` (${item.releaseMilestone})` : ''}
                          </TableCell>
                          <TableCell>{item.issueDate}</TableCell>
                          <TableCell>{item.dueDate}</TableCell>
                          <TableCell align="right" sx={{ fontFamily: 'var(--font-mono)' }}>
                            {formatRupiah(item.netPayable)}
                          </TableCell>
                          <TableCell align="right" sx={{ fontFamily: 'var(--font-mono)' }}>
                            {formatRupiah(item.paidAmount)}
                          </TableCell>
                          <TableCell align="right" sx={{ fontFamily: 'var(--font-mono)' }}>
                            {formatRupiah(item.outstanding)}
                          </TableCell>
                          <TableCell>
                            <Chip
                              size="small"
                              label={PAYMENT_STATUS_LABELS[item.paymentStatus]}
                              color={
                                item.paymentStatus === 'PAID'
                                  ? 'success'
                                  : item.paymentStatus === 'PARTIALLY_PAID'
                                    ? 'warning'
                                    : 'default'
                              }
                            />
                          </TableCell>
                          <TableCell align="right">
                            {item.daysOverdue > 0 ? `${item.daysOverdue} hari` : '—'}
                          </TableCell>
                          <TableCell>
                            {item.outstanding > 0 ? BUCKET_LABELS[item.agingBucket] : '—'}
                          </TableCell>
                        </TableRow>
                      ))}
                    </TableBody>
                  </Table>
                </TableContainer>
              )}
            </Paper>
          </>
        ) : null}
      </Stack>
    </Box>
  );
}
