'use client';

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
  Typography,
} from '@mui/material';
import { ApiClientError, apiFetch } from '@/lib/api';
import { formatRupiah } from '@/lib/format';

interface MeResponse {
  user: { id: string; email: string; name: string };
  activeOrganization: { id: string; name: string; type: string; roles: string[] } | null;
}

interface ContractHeader {
  id: string;
  number: string;
  title: string;
}

interface AdvanceLedgerEntry {
  id: string;
  entryType: 'ESTABLISHED' | 'RECOVERED';
  amount: number;
  occurredAt: string;
  certificateId: string | null;
  certificateNo: string | null;
  invoiceNo: string | null;
  certificateIssueDate: string | null;
  runningBalance: number;
  createdByUserId: string | null;
}

interface AdvanceLedger {
  contractId: string;
  advanceAmount: number;
  advanceRecovered: number;
  balance: number;
  entryCount: number;
  entries: AdvanceLedgerEntry[];
}

const ENTRY_TYPE_LABELS: Record<AdvanceLedgerEntry['entryType'], string> = {
  ESTABLISHED: 'DP ditetapkan',
  RECOVERED: 'DP dipulihkan',
};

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

export default function AdvanceLedgerPage() {
  const params = useParams<{ contractId: string }>();
  const contractId = Array.isArray(params.contractId)
    ? (params.contractId[0] ?? '')
    : params.contractId;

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
  const ledgerQuery = useQuery({
    queryKey: ['advance-ledger', contractId],
    queryFn: () => apiFetch<AdvanceLedger>(`/api/v1/contracts/${contractId}/advance-ledger`),
    enabled: meQuery.isSuccess && contractId.length > 0,
    retry: false,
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
          Masuk dulu untuk melihat ledger DP.
        </Alert>
        <Button component={Link} href="/login" variant="contained">
          Masuk
        </Button>
      </Box>
    );
  }

  const contract = contractQuery.data;
  const ledger = ledgerQuery.data;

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
        LEDGER DP — UANG MUKA
      </Typography>
      <Typography variant="h2" component="h1" sx={{ mb: 0.5 }}>
        {contract ? `${contract.number} — ${contract.title}` : 'Ledger DP'}
      </Typography>
      <Typography color="text.secondary" sx={{ mb: 2 }}>
        Saldo DP = Σ ESTABLISHED − Σ RECOVERED dan tidak pernah negatif. Entri hanya dibuat saat
        aktivasi kontrak dan sertifikasi pengajuan; tidak dapat diubah atau dihapus.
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
      </Stack>

      {ledgerQuery.isError ? (
        <Alert severity="error">
          {ledgerQuery.error instanceof ApiClientError
            ? ledgerQuery.error.message
            : 'Ledger DP tidak dapat dimuat.'}
        </Alert>
      ) : null}

      {ledger ? (
        <Stack spacing={3}>
          <Paper sx={{ p: 2.5 }}>
            <Box
              sx={{
                display: 'grid',
                gridTemplateColumns: { xs: '1fr', sm: 'repeat(3, 1fr)' },
                gap: 2.5,
              }}
            >
              <Metric
                label="DP ditetapkan"
                value={formatRupiah(ledger.advanceAmount)}
                note="Σ entri ESTABLISHED (aktivasi kontrak)"
              />
              <Metric
                label="DP terpakai"
                value={formatRupiah(ledger.advanceRecovered)}
                note="Σ entri RECOVERED (sertifikasi)"
              />
              <Metric
                label="Sisa DP"
                value={formatRupiah(ledger.balance)}
                note={`${ledger.entryCount} entri ledger`}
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
                Riwayat ledger
              </Typography>
              <Typography variant="body2" color="text.secondary">
                {ledger.entryCount} entri
              </Typography>
            </Stack>
            {ledger.entries.length === 0 ? (
              <Typography color="text.secondary">
                Belum ada entri DP. Entri ESTABLISHED dibuat saat kontrak diaktivasi bila kebijakan
                memiliki uang muka.
              </Typography>
            ) : (
              <TableContainer>
                <Table size="small" aria-label="Riwayat ledger DP">
                  <TableHead>
                    <TableRow>
                      <TableCell>Tanggal</TableCell>
                      <TableCell>Jenis</TableCell>
                      <TableCell align="right">Nominal</TableCell>
                      <TableCell>Sertifikat / invoice</TableCell>
                      <TableCell align="right">Saldo berjalan</TableCell>
                    </TableRow>
                  </TableHead>
                  <TableBody>
                    {ledger.entries.map((entry) => (
                      <TableRow key={entry.id}>
                        <TableCell>{new Date(entry.occurredAt).toLocaleString('id-ID')}</TableCell>
                        <TableCell>
                          <Chip
                            size="small"
                            label={ENTRY_TYPE_LABELS[entry.entryType]}
                            color={entry.entryType === 'ESTABLISHED' ? 'default' : 'warning'}
                            variant={entry.entryType === 'ESTABLISHED' ? 'outlined' : 'filled'}
                          />
                        </TableCell>
                        <TableCell align="right" sx={{ fontFamily: 'var(--font-mono)' }}>
                          {entry.entryType === 'ESTABLISHED' ? '+' : '−'}
                          {formatRupiah(entry.amount)}
                        </TableCell>
                        <TableCell>
                          {entry.certificateId && entry.certificateNo ? (
                            <>
                              <Button
                                component={Link}
                                href={`/contracts/${contractId}/certificates/${entry.certificateId}`}
                                size="small"
                                sx={{ fontFamily: 'var(--font-mono)', p: 0, minWidth: 0 }}
                              >
                                {entry.certificateNo}
                              </Button>
                              <Typography variant="caption" color="text.secondary" component="div">
                                {entry.invoiceNo ?? '—'}
                                {entry.certificateIssueDate
                                  ? ` · ${entry.certificateIssueDate}`
                                  : ''}
                              </Typography>
                            </>
                          ) : (
                            <Typography variant="body2" color="text.secondary">
                              Aktivasi kontrak
                            </Typography>
                          )}
                        </TableCell>
                        <TableCell align="right" sx={{ fontFamily: 'var(--font-mono)' }}>
                          {formatRupiah(entry.runningBalance)}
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
