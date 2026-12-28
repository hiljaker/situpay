'use client';

import { useState } from 'react';
import Link from 'next/link';
import { useParams } from 'next/navigation';
import { useQuery } from '@tanstack/react-query';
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
import { ApiClientError, apiFetch } from '@/lib/api';
import { formatNumber, formatRupiah } from '@/lib/format';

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

interface PositionItem {
  sovItemId: string;
  code: string;
  description: string;
  measurementMode: 'QUANTITY' | 'WEIGHT';
  unit: string | null;
  itemAmount: number;
  earnedProgress: string | number;
  certifiedProgress: string | number;
  progressGap: string | number;
  claimedProgress: string | number | null;
  earnedCumValue: number;
  certifiedCumValue: number;
  claimedCumValue: number;
  unbilledValueSigned: number;
  underbilling: number;
  unbilledDeduction: number;
  overbillingValue: number;
  overbillingProgress: string | number;
}

interface ContractPosition {
  contractId: string;
  asOf: string;
  contractVersionNo: number;
  contractSum: number;
  earnedCum: number;
  certifiedCum: number;
  claimedCum: number;
  paidCum: number;
  retentionHeld: number;
  advanceAmount: number;
  advanceRecovered: number;
  dpRemaining: number;
  arOutstanding: number;
  unbilledWorkTotal: number;
  unbilledDeductionTotal: number;
  netUnbilled: number;
  overbillingTotal: number;
  latestMeasurement: {
    id: string;
    periodLabel: string;
    periodSequence: number;
    revisionNo: number;
    confirmedAt: string | null;
  } | null;
  latestCertificate: {
    id: string;
    certificateNo: string;
    issueDate: string;
    netPayable: number;
  } | null;
  latestApplication: {
    id: string;
    number: string;
    status: string;
    submittedAt: string | null;
  } | null;
  items: PositionItem[];
}

function Metric({ label, value, note }: { label: string; value: string; note?: string }) {
  return (
    <Box>
      <Typography variant="body2" color="text.secondary">
        {label}
      </Typography>
      <Typography variant="h6" component="p" sx={{ fontFamily: 'var(--font-mono)' }}>
        {value}
      </Typography>
      {note ? (
        <Typography variant="caption" color="text.secondary">
          {note}
        </Typography>
      ) : null}
    </Box>
  );
}

function progressValue(value: string | number, mode: 'QUANTITY' | 'WEIGHT'): string {
  return mode === 'QUANTITY' ? formatNumber(Number(value)) : `${formatNumber(Number(value))} bp`;
}

export default function ContractPositionPage() {
  const params = useParams<{ contractId: string }>();
  const contractId = Array.isArray(params.contractId)
    ? (params.contractId[0] ?? '')
    : params.contractId;
  const [asOf, setAsOf] = useState('');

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
  const positionQuery = useQuery({
    queryKey: ['contract-position', contractId, asOf],
    queryFn: () =>
      apiFetch<ContractPosition>(
        `/api/v1/contracts/${contractId}/position${
          asOf.trim().length > 0 ? `?asOf=${encodeURIComponent(asOf.trim())}` : ''
        }`,
      ),
    enabled: meQuery.isSuccess && contractId.length > 0,
    retry: false,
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
          Masuk dulu untuk melihat posisi proyek.
        </Alert>
        <Button component={Link} href="/login" variant="contained">
          Masuk
        </Button>
      </Box>
    );
  }

  const contract = contractQuery.data;
  const position = positionQuery.data;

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
        POSISI PROYEK & UNDERBILLING
      </Typography>
      <Typography variant="h2" component="h1" sx={{ mb: 0.5 }}>
        {contract ? `${contract.number} — ${contract.title}` : 'Posisi proyek'}
      </Typography>
      <Typography color="text.secondary" sx={{ mb: 2 }}>
        Earned dari pengukuran CONFIRMED terbaru; certified dari sertifikat PROGRESS terakhir;
        underbilling per item = max(0, earned − certified) dalam rupiah.
      </Typography>
      <Stack direction="row" spacing={1} sx={{ mb: 3, flexWrap: 'wrap' }}>
        <Button component={Link} href={`/contracts/${contractId}`} variant="outlined" size="small">
          Kontrak & versi
        </Button>
        <Button
          component={Link}
          href={`/contracts/${contractId}/periods`}
          variant="outlined"
          size="small"
        >
          Periode termin
        </Button>
        <Button
          component={Link}
          href={`/contracts/${contractId}/advance-ledger`}
          variant="outlined"
          size="small"
        >
          Ledger DP
        </Button>
        <Button
          component={Link}
          href={`/contracts/${contractId}/certificates`}
          variant="outlined"
          size="small"
        >
          Sertifikat & invoice
        </Button>
      </Stack>

      <Paper sx={{ p: 2.5, mb: 3 }}>
        <Stack
          direction={{ xs: 'column', sm: 'row' }}
          spacing={2}
          sx={{ justifyContent: 'space-between', alignItems: { sm: 'center' } }}
        >
          <Box>
            <Typography variant="h3" component="h2">
              Posisi per tanggal
            </Typography>
            <Typography variant="body2" color="text.secondary">
              {position
                ? `As of ${position.asOf} · versi kontrak v${position.contractVersionNo} · nilai kontrak ${formatRupiah(position.contractSum)}`
                : 'Posisi dihitung dari fakta yang sudah terbit sampai tanggal yang dipilih.'}
            </Typography>
          </Box>
          <TextField
            label="As of (YYYY-MM-DD)"
            value={asOf}
            onChange={(event) => setAsOf(event.target.value)}
            placeholder="hari ini"
            helperText="Kosongkan untuk hari ini (GMT+7)."
            sx={{ width: 240 }}
          />
        </Stack>
      </Paper>

      {positionQuery.isError ? (
        <Alert severity="error" sx={{ mb: 2 }}>
          {positionQuery.error instanceof ApiClientError
            ? positionQuery.error.message
            : 'Posisi proyek tidak dapat dimuat.'}
        </Alert>
      ) : null}

      {position ? (
        <Stack spacing={3}>
          <Paper sx={{ p: 2.5 }}>
            <Stack direction="row" spacing={1} sx={{ alignItems: 'center', mb: 2 }}>
              <Typography variant="h3" component="h2">
                Ringkasan posisi
              </Typography>
              {position.overbillingTotal === 0 ? (
                <Chip size="small" color="success" label="Overbilling invariant: 0" />
              ) : (
                <Chip
                  size="small"
                  color="error"
                  label={`Overbilling: ${formatRupiah(position.overbillingTotal)}`}
                />
              )}
            </Stack>
            <Box
              sx={{
                display: 'grid',
                gridTemplateColumns: { xs: '1fr 1fr', md: 'repeat(4, 1fr)' },
                gap: 2.5,
              }}
            >
              <Metric label="Earned kumulatif" value={formatRupiah(position.earnedCum)} />
              <Metric label="Certified kumulatif" value={formatRupiah(position.certifiedCum)} />
              <Metric label="Claimed kumulatif" value={formatRupiah(position.claimedCum)} />
              <Metric label="Paid kumulatif" value={formatRupiah(position.paidCum)} />
              <Metric
                label="Underbilling pekerjaan"
                value={formatRupiah(position.unbilledWorkTotal)}
              />
              <Metric
                label="Potongan belum tersertifikasi"
                value={formatRupiah(position.unbilledDeductionTotal)}
              />
              <Metric label="Net unbilled" value={formatRupiah(position.netUnbilled)} />
              <Metric label="AR outstanding" value={formatRupiah(position.arOutstanding)} />
              <Metric
                label="DP tersisa"
                value={formatRupiah(position.dpRemaining)}
                note={`Ditetapkan ${formatRupiah(position.advanceAmount)} · dipulihkan ${formatRupiah(position.advanceRecovered)}`}
              />
              <Metric label="Retensi ditahan" value={formatRupiah(position.retentionHeld)} />
              <Metric
                label="Pengukuran acuan"
                value={
                  position.latestMeasurement
                    ? `Revisi ${position.latestMeasurement.revisionNo}`
                    : 'Belum ada'
                }
                note={
                  position.latestMeasurement
                    ? `Periode ${position.latestMeasurement.periodSequence} — ${position.latestMeasurement.periodLabel}`
                    : undefined
                }
              />
              <Metric
                label="Sertifikat terakhir"
                value={position.latestCertificate?.certificateNo ?? 'Belum ada'}
                note={
                  position.latestCertificate
                    ? `${position.latestCertificate.issueDate} · net payable ${formatRupiah(
                        position.latestCertificate.netPayable,
                      )}`
                    : undefined
                }
              />
            </Box>
          </Paper>

          <Paper sx={{ p: 2.5 }}>
            <Stack
              direction={{ xs: 'column', sm: 'row' }}
              spacing={1}
              sx={{ justifyContent: 'space-between', alignItems: { sm: 'center' }, mb: 1.5 }}
            >
              <Typography variant="h3" component="h2">
                Underbilling per item
              </Typography>
              <Typography variant="body2" color="text.secondary">
                {position.items.length} item dengan progress gap atau selisih nilai
              </Typography>
            </Stack>
            {position.items.length === 0 ? (
              <Typography color="text.secondary">
                Tidak ada item dengan progress gap pada tanggal ini.
              </Typography>
            ) : (
              <TableContainer>
                <Table size="small" aria-label="Underbilling per item">
                  <TableHead>
                    <TableRow>
                      <TableCell>Kode</TableCell>
                      <TableCell>Uraian</TableCell>
                      <TableCell align="right">Earned vs certified</TableCell>
                      <TableCell align="right">Gap progres</TableCell>
                      <TableCell align="right">Earned</TableCell>
                      <TableCell align="right">Certified</TableCell>
                      <TableCell align="right">Claimed</TableCell>
                      <TableCell align="right">Unbilled signed</TableCell>
                      <TableCell align="right">Underbilling</TableCell>
                      <TableCell align="right">Deduction</TableCell>
                    </TableRow>
                  </TableHead>
                  <TableBody>
                    {position.items.map((item) => (
                      <TableRow key={item.sovItemId}>
                        <TableCell sx={{ fontFamily: 'var(--font-mono)' }}>{item.code}</TableCell>
                        <TableCell>
                          {item.description}
                          <Typography variant="caption" color="text.secondary" component="div">
                            {item.measurementMode} · {item.unit ?? '—'}
                          </Typography>
                        </TableCell>
                        <TableCell align="right" sx={{ fontFamily: 'var(--font-mono)' }}>
                          {progressValue(item.earnedProgress, item.measurementMode)} /{' '}
                          {progressValue(item.certifiedProgress, item.measurementMode)}
                        </TableCell>
                        <TableCell align="right" sx={{ fontFamily: 'var(--font-mono)' }}>
                          {progressValue(item.progressGap, item.measurementMode)}
                        </TableCell>
                        <TableCell align="right" sx={{ fontFamily: 'var(--font-mono)' }}>
                          {formatRupiah(item.earnedCumValue)}
                        </TableCell>
                        <TableCell align="right" sx={{ fontFamily: 'var(--font-mono)' }}>
                          {formatRupiah(item.certifiedCumValue)}
                        </TableCell>
                        <TableCell align="right" sx={{ fontFamily: 'var(--font-mono)' }}>
                          {item.claimedProgress === null
                            ? '—'
                            : `${progressValue(item.claimedProgress, item.measurementMode)} · ${formatRupiah(item.claimedCumValue)}`}
                        </TableCell>
                        <TableCell align="right" sx={{ fontFamily: 'var(--font-mono)' }}>
                          {formatRupiah(item.unbilledValueSigned)}
                        </TableCell>
                        <TableCell align="right" sx={{ fontFamily: 'var(--font-mono)' }}>
                          {formatRupiah(item.underbilling)}
                        </TableCell>
                        <TableCell align="right" sx={{ fontFamily: 'var(--font-mono)' }}>
                          {formatRupiah(item.unbilledDeduction)}
                        </TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </TableContainer>
            )}
          </Paper>
        </Stack>
      ) : null}
    </Box>
  );
}
