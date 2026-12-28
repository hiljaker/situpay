'use client';

import Link from 'next/link';
import { useParams } from 'next/navigation';
import { useState } from 'react';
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
import { useMe } from '@/api/hooks/use-auth';
import { useContract } from '@/api/hooks/use-contracts';
import { useHandoverEvents, type HandoverEventView } from '@/api/hooks/use-handover-events';
import {
  useIssueRetentionRelease,
  useRetentionLedger,
  type RetentionLedgerEntry,
  type RetentionMilestone,
} from '@/api/hooks/use-retention';
import { ApiClientError } from '@/lib/api';
import { describeApiDetails } from '@/lib/api-details';
import { formatBasisPoints, formatRupiah } from '@/lib/format';

const ENTRY_TYPE_LABELS: Record<RetentionLedgerEntry['entryType'], string> = {
  WITHHELD: 'Retensi ditahan',
  RELEASED: 'Retensi dilepas',
};

const MILESTONE_LABELS: Record<RetentionMilestone, string> = {
  PHO: 'PHO — Provisional Hand Over',
  FHO: 'FHO — Final Hand Over',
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

function latestEventByKind(
  events: HandoverEventView[],
  kind: RetentionMilestone,
): HandoverEventView | null {
  const matching = events.filter((event) => event.kind === kind);
  return matching.length > 0 ? (matching[matching.length - 1] ?? null) : null;
}

export default function RetentionLedgerPage() {
  const params = useParams<{ contractId: string }>();
  const contractId = Array.isArray(params.contractId)
    ? (params.contractId[0] ?? '')
    : params.contractId;
  const [notice, setNotice] = useState<{
    message: string;
    certificateId: string;
    certificateNo: string;
  } | null>(null);
  const [error, setError] = useState<{ message: string; details: string[] } | null>(null);

  const meQuery = useMe();
  const contractQuery = useContract(contractId, { enabled: meQuery.isSuccess });
  const ledgerQuery = useRetentionLedger(contractId, { enabled: meQuery.isSuccess });
  const handoversQuery = useHandoverEvents(contractId, { enabled: meQuery.isSuccess });

  const issueRelease = useIssueRetentionRelease(contractId, {
    onSuccess: (certificate) => {
      setError(null);
      setNotice({
        message: `Sertifikat pelepasan retensi ${certificate.certificateNo}${
          certificate.invoiceNo ? ` / invoice ${certificate.invoiceNo}` : ''
        } diterbitkan dengan net payable ${formatRupiah(certificate.netPayable)}.`,
        certificateId: certificate.id,
        certificateNo: certificate.certificateNo,
      });
    },
    onError: (caught) => {
      setNotice(null);
      setError({
        message:
          caught instanceof ApiClientError
            ? caught.message
            : 'Pelepasan retensi tidak dapat diterbitkan.',
        details: describeApiDetails(caught instanceof ApiClientError ? caught.details : undefined),
      });
    },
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
          Masuk dulu untuk melihat ledger retensi.
        </Alert>
        <Button component={Link} href="/login" variant="contained">
          Masuk
        </Button>
      </Box>
    );
  }

  if (ledgerQuery.isError) {
    return (
      <Box sx={{ maxWidth: 640, mx: 'auto', px: 2, py: 6 }}>
        <Alert severity="error">
          {ledgerQuery.error instanceof ApiClientError
            ? ledgerQuery.error.message
            : 'Ledger retensi tidak dapat dimuat.'}
        </Alert>
        <Button component={Link} href={`/contracts/${contractId}`} sx={{ mt: 2 }}>
          Kembali ke kontrak
        </Button>
      </Box>
    );
  }

  const contract = contractQuery.data;
  const ledger = ledgerQuery.data;
  const events = handoversQuery.data ?? [];
  const roles = meQuery.data?.activeOrganization?.roles ?? [];
  const canIssue = roles.includes('FINANCE_AR');

  function requestRelease(milestone: RetentionMilestone) {
    if (
      !window.confirm(
        `Terbitkan sertifikat pelepasan retensi ${milestone}? Sertifikat, invoice, dan entri ledger RELEASED dibuat atomik dan tidak dapat diubah.`,
      )
    ) {
      return;
    }
    setNotice(null);
    setError(null);
    issueRelease.mutate(milestone);
  }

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
        LEDGER RETENSI
      </Typography>
      <Typography variant="h2" component="h1" sx={{ mb: 0.5 }}>
        {contract ? `${contract.number} — ${contract.title}` : 'Ledger retensi'}
      </Typography>
      <Typography color="text.secondary" sx={{ mb: 2 }}>
        Retensi ditahan bersamaan dengan sertifikat progres dan dilepas hanya lewat sertifikat
        pelepasan retensi setelah event PHO/FHO dikonfirmasi owner. Entri ledger append-only.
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
          href={`/contracts/${contractId}/handover-events`}
          variant="outlined"
          size="small"
        >
          PHO/FHO
        </Button>
      </Stack>

      <Stack spacing={2}>
        {notice ? (
          <Alert
            severity="success"
            action={
              <Button
                component={Link}
                href={`/contracts/${contractId}/certificates/${notice.certificateId}`}
                size="small"
                color="inherit"
              >
                Lihat {notice.certificateNo}
              </Button>
            }
          >
            {notice.message}
          </Alert>
        ) : null}
        {error ? (
          <Alert severity="error">
            {error.message}
            {error.details.length > 0 ? (
              <Box component="ul" sx={{ m: 0, mt: 0.5, pl: 2.5 }}>
                {error.details.map((detail, index) => (
                  <li key={`${detail}-${index}`}>{detail}</li>
                ))}
              </Box>
            ) : null}
          </Alert>
        ) : null}

        {ledger ? (
          <>
            <Paper sx={{ p: 2.5 }}>
              <Box
                sx={{
                  display: 'grid',
                  gridTemplateColumns: { xs: '1fr 1fr', md: 'repeat(4, 1fr)' },
                  gap: 2.5,
                }}
              >
                <Metric
                  label="Retensi ditahan"
                  value={formatRupiah(ledger.withheldTotal)}
                  note={`${formatBasisPoints(ledger.retentionRateBp)} dari nilai pekerjaan tersertifikasi`}
                />
                <Metric
                  label="Retensi dilepas"
                  value={formatRupiah(ledger.releasedTotal)}
                  note="Σ entri RELEASED"
                />
                <Metric
                  label="Saldo retensi"
                  value={formatRupiah(ledger.heldBalance)}
                  note={`${ledger.entryCount} entri ledger`}
                />
                <Metric
                  label="Cap kumulatif"
                  value={formatRupiah(ledger.capAmount)}
                  note={`${formatBasisPoints(ledger.capPercentBp)} × high-water ${formatRupiah(
                    ledger.capBasisContractSum,
                  )} · sisa ruang ${formatRupiah(ledger.remainingCap)}`}
                />
              </Box>
            </Paper>

            <Paper sx={{ p: 2.5 }}>
              <Typography variant="h3" component="h2" sx={{ mb: 1 }}>
                Pelepasan retensi PHO/FHO
              </Typography>
              <Typography color="text.secondary" sx={{ mb: 2 }}>
                Release PHO/FHO dihitung dari target kumulatif kebijakan retensi dan saldo yang
                masih ditahan. PPN dikenakan saat release hanya bila basis PPN adalah invoice DPP.
              </Typography>
              {!canIssue ? (
                <Alert severity="info" variant="outlined" sx={{ mb: 2 }}>
                  Hanya Finance AR yang dapat menerbitkan sertifikat pelepasan retensi.
                </Alert>
              ) : null}
              <Box
                sx={{
                  display: 'grid',
                  gridTemplateColumns: { xs: '1fr', md: '1fr 1fr' },
                  gap: 2,
                }}
              >
                {(['PHO', 'FHO'] as RetentionMilestone[]).map((milestone) => {
                  const event = latestEventByKind(events, milestone);
                  const released = ledger.entries.some(
                    (entry) =>
                      entry.entryType === 'RELEASED' && entry.releaseMilestone === milestone,
                  );
                  const isConfirmed = event?.status === 'CONFIRMED';
                  return (
                    <Box
                      key={milestone}
                      sx={{ p: 2, border: '1px solid', borderColor: 'divider', borderRadius: 1 }}
                    >
                      <Stack
                        direction="row"
                        spacing={1}
                        sx={{ alignItems: 'center', justifyContent: 'space-between', mb: 1 }}
                      >
                        <Typography variant="subtitle2">{MILESTONE_LABELS[milestone]}</Typography>
                        <Chip
                          size="small"
                          label={
                            released
                              ? 'Sudah dilepas'
                              : isConfirmed
                                ? 'Siap dilepas'
                                : event
                                  ? event.status === 'REJECTED'
                                    ? 'Ditolak owner'
                                    : 'Menunggu owner'
                                  : 'Belum dicatat'
                          }
                          color={
                            released || isConfirmed
                              ? 'success'
                              : event?.status === 'REJECTED'
                                ? 'error'
                                : 'default'
                          }
                        />
                      </Stack>
                      <Typography variant="body2" color="text.secondary" sx={{ mb: 1.5 }}>
                        {event
                          ? `Event ${event.kind} ${event.eventDate} · ${event.status}`
                          : `Event ${milestone} belum dicatat.`}
                      </Typography>
                      <Button
                        variant="contained"
                        size="small"
                        disabled={!canIssue || released || !isConfirmed || issueRelease.isPending}
                        onClick={() => requestRelease(milestone)}
                      >
                        {issueRelease.isPending
                          ? 'Menerbitkan…'
                          : `Terbitkan pelepasan ${milestone}`}
                      </Button>
                    </Box>
                  );
                })}
              </Box>
            </Paper>

            <Paper sx={{ p: 2.5 }}>
              <Stack
                direction={{ xs: 'column', sm: 'row' }}
                spacing={1}
                sx={{ justifyContent: 'space-between', alignItems: { sm: 'center' }, mb: 1.5 }}
              >
                <Typography variant="h3" component="h2">
                  Riwayat ledger retensi
                </Typography>
                <Typography variant="body2" color="text.secondary">
                  {ledger.entryCount} entri
                </Typography>
              </Stack>
              {ledger.entries.length === 0 ? (
                <Typography color="text.secondary">
                  Belum ada entri retensi. Entri WITHHELD dibuat saat sertifikasi pengajuan.
                </Typography>
              ) : (
                <TableContainer>
                  <Table size="small" aria-label="Riwayat ledger retensi">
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
                          <TableCell>
                            {new Date(entry.occurredAt).toLocaleString('id-ID')}
                          </TableCell>
                          <TableCell>
                            <Chip
                              size="small"
                              label={ENTRY_TYPE_LABELS[entry.entryType]}
                              color={entry.entryType === 'WITHHELD' ? 'default' : 'success'}
                              variant={entry.entryType === 'WITHHELD' ? 'outlined' : 'filled'}
                            />
                          </TableCell>
                          <TableCell align="right" sx={{ fontFamily: 'var(--font-mono)' }}>
                            {entry.entryType === 'WITHHELD' ? '+' : '−'}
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
                                <Typography
                                  variant="caption"
                                  color="text.secondary"
                                  component="div"
                                >
                                  {entry.invoiceNo ?? '—'}
                                  {entry.releaseMilestone
                                    ? ` · pelepasan ${entry.releaseMilestone}`
                                    : ''}
                                  {entry.certificateIssueDate
                                    ? ` · ${entry.certificateIssueDate}`
                                    : ''}
                                </Typography>
                              </>
                            ) : (
                              '—'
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
          </>
        ) : null}
      </Stack>
    </Box>
  );
}
