'use client';

import { useMe } from '@/api/hooks/use-auth';
import Link from 'next/link';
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
import { useCertificate } from '@/api/hooks/use-certificates';
import { useContract } from '@/api/hooks/use-contracts';
import { ApiClientError } from '@/lib/api';
import {
  CERTIFICATE_KIND_LABELS,
  PAYMENT_STATUS_LABELS,
  documentStatusLabel,
  type CertificateAdjustment,
} from '@/lib/certificates';
import { formatBasisPoints, formatNumber, formatRupiah } from '@/lib/format';
import { AmountSummary } from './amount-summary';

const ADJUSTMENT_CATEGORY_LABELS: Record<CertificateAdjustment['category'], string> = {
  CORRECTION: 'Koreksi',
  PENALTY: 'Denda',
  OTHER: 'Lainnya',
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

export function CertificateDetail({
  contractId,
  certificateId,
  variant,
}: {
  contractId: string;
  certificateId: string;
  variant: 'contractor' | 'owner';
}) {
  const basePath =
    variant === 'owner' ? `/portal/contracts/${contractId}` : `/contracts/${contractId}`;
  const meQuery = useMe();
  const contractQuery = useContract(contractId, { enabled: meQuery.isSuccess });
  const certificateQuery = useCertificate(certificateId, { enabled: meQuery.isSuccess });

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
          Masuk dulu untuk melihat sertifikat dan invoice.
        </Alert>
        <Button component={Link} href="/login" variant="contained">
          Masuk
        </Button>
      </Box>
    );
  }

  if (certificateQuery.isError) {
    return (
      <Box sx={{ maxWidth: 640, mx: 'auto', px: 2, py: 6 }}>
        <Alert severity="error">
          {certificateQuery.error instanceof ApiClientError
            ? certificateQuery.error.message
            : 'Sertifikat tidak dapat dimuat.'}
        </Alert>
        <Button component={Link} href={`${basePath}/certificates`} sx={{ mt: 2 }}>
          Kembali ke daftar sertifikat
        </Button>
      </Box>
    );
  }

  const certificate = certificateQuery.data;
  if (!certificate) {
    return null;
  }
  const contract = contractQuery.data;
  const taxParts = [
    certificate.taxRuleSet ? `Rule set ${certificate.taxRuleSet.code}` : null,
    certificate.ppnRateBp !== null ? `PPN ${formatBasisPoints(certificate.ppnRateBp)}` : null,
    certificate.pphRateBp !== null
      ? `PPh ${formatBasisPoints(certificate.pphRateBp)}${
          certificate.pphCategory ? ` (${certificate.pphCategory})` : ''
        }`
      : null,
  ].filter((part): part is string => part !== null);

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
        {variant === 'owner' ? 'PORTAL OWNER — ' : ''}
        {CERTIFICATE_KIND_LABELS[certificate.kind].toUpperCase()}
      </Typography>
      <Typography variant="h2" component="h1" sx={{ mb: 0.5 }}>
        {certificate.certificateNo}
        {certificate.invoiceNo ? ` — ${certificate.invoiceNo}` : ''}
      </Typography>
      <Typography color="text.secondary" sx={{ mb: 2 }}>
        {contract ? `Kontrak ${contract.number} — ${contract.title} · ` : ''}
        Terbit {certificate.issueDate}
        {certificate.dueDate ? ` · jatuh tempo ${certificate.dueDate}` : ''}
        {certificate.contractVersionNo !== null
          ? ` · versi kontrak v${certificate.contractVersionNo}`
          : ''}
      </Typography>
      <Stack direction="row" spacing={1} sx={{ mb: 3, flexWrap: 'wrap' }}>
        <Button component={Link} href={`${basePath}/certificates`} variant="outlined" size="small">
          Daftar sertifikat
        </Button>
        <Button component={Link} href={basePath} variant="outlined" size="small">
          Kontrak & versi
        </Button>
        {variant === 'contractor' ? (
          <>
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
              href={`/contracts/${contractId}/retention-ledger`}
              variant="outlined"
              size="small"
            >
              Ledger retensi
            </Button>
          </>
        ) : null}
        {certificate.applicationId ? (
          <Button
            component={Link}
            href={`${basePath}/payment-applications/${certificate.applicationId}`}
            variant="outlined"
            size="small"
          >
            Pengajuan sumber
          </Button>
        ) : null}
      </Stack>

      <Stack spacing={2}>
        <Box
          sx={{
            display: 'grid',
            gridTemplateColumns: { xs: '1fr', md: '1fr 1fr' },
            gap: 2,
          }}
        >
          <Paper sx={{ p: 2.5 }}>
            <Stack direction="row" spacing={1} sx={{ alignItems: 'center', mb: 1.5 }}>
              <Typography variant="h3" component="h2">
                Status pembayaran
              </Typography>
              <Chip
                size="small"
                label={PAYMENT_STATUS_LABELS[certificate.paymentStatus]}
                color={
                  certificate.paymentStatus === 'PAID'
                    ? 'success'
                    : certificate.paymentStatus === 'PARTIALLY_PAID'
                      ? 'warning'
                      : 'default'
                }
              />
            </Stack>
            <Stack spacing={0.75}>
              <InfoRow label="Invoice" value={certificate.invoiceNo ?? '—'} />
              {certificate.kind === 'RETENTION_RELEASE' ? (
                <InfoRow
                  label="Pelepasan retensi"
                  value={`${certificate.releaseMilestone ?? '—'} · ${
                    certificate.releaseAmount !== null
                      ? formatRupiah(certificate.releaseAmount)
                      : '—'
                  }`}
                />
              ) : null}
              <InfoRow
                label="Nilai sertifikat (net payable)"
                value={formatRupiah(certificate.netPayable)}
              />
              <InfoRow label="Sudah dibayar" value={formatRupiah(certificate.paidAmount)} />
              <InfoRow label="Sisa tagih" value={formatRupiah(certificate.outstanding)} />
              <InfoRow
                label="Versi kontrak"
                value={
                  certificate.contractVersionNo !== null ? `v${certificate.contractVersionNo}` : '—'
                }
              />
              <InfoRow label="Jatuh tempo" value={certificate.dueDate ?? '—'} />
            </Stack>
          </Paper>
          <Paper sx={{ p: 2.5 }}>
            <Typography variant="h3" component="h2" sx={{ mb: 1.5 }}>
              Pajak & ledger
            </Typography>
            <Stack spacing={0.75}>
              <InfoRow label="Rule set pajak" value={certificate.taxRuleSet?.code ?? '—'} />
              <InfoRow
                label="PPN"
                value={
                  certificate.ppnRateBp !== null
                    ? `${formatBasisPoints(certificate.ppnRateBp)}${
                        certificate.ppnDppFactorNum !== null && certificate.ppnDppFactorDen !== null
                          ? ` × DPP ${certificate.ppnDppFactorNum}/${certificate.ppnDppFactorDen}`
                          : ''
                      }`
                    : '—'
                }
              />
              <InfoRow
                label="PPN ditagihkan ke owner"
                value={formatRupiah(certificate.ppnChargedToOwner)}
              />
              <InfoRow label="PPh dipotong" value={formatRupiah(certificate.pphDeducted)} />
              <InfoRow label="Pemulihan DP" value={formatRupiah(certificate.advanceRecovery)} />
              <InfoRow
                label="Retensi ditahan"
                value={formatRupiah(certificate.retentionWithheld)}
              />
              {certificate.retentionCapAmount !== null ? (
                <InfoRow
                  label="Kapasitas retensi"
                  value={formatRupiah(certificate.retentionCapAmount)}
                />
              ) : null}
              {certificate.previousCertificateId ? (
                <InfoRow
                  label="Sertifikat sebelumnya"
                  value={certificate.previousCertificateId.slice(0, 8)}
                />
              ) : null}
            </Stack>
          </Paper>
        </Box>

        <Paper sx={{ p: 2.5 }}>
          <Stack
            direction={{ xs: 'column', sm: 'row' }}
            spacing={1}
            sx={{ justifyContent: 'space-between', alignItems: { sm: 'center' }, mb: 1.5 }}
          >
            <Typography variant="h3" component="h2">
              Ringkasan perhitungan
            </Typography>
            <Typography variant="body2" color="text.secondary">
              {taxParts.join(' · ') || 'Tanpa snapshot pajak'}
            </Typography>
          </Stack>
          <AmountSummary
            items={
              certificate.kind === 'RETENTION_RELEASE'
                ? [
                    {
                      label: 'Nilai pelepasan retensi',
                      value: certificate.releaseAmount ?? certificate.invoiceDpp,
                    },
                    { label: 'Invoice DPP', value: certificate.invoiceDpp },
                    { label: 'PPN', value: certificate.ppnAmount },
                    { label: 'PPh dipotong', value: certificate.pphDeducted },
                  ]
                : [
                    { label: 'Nilai pekerjaan periode', value: certificate.currentWorkValue },
                    { label: 'Pemulihan DP', value: certificate.advanceRecovery },
                    { label: 'Retensi ditahan', value: certificate.retentionWithheld },
                    { label: 'Adjustment DPP', value: certificate.adjustmentsInDpp },
                    { label: 'Invoice DPP', value: certificate.invoiceDpp },
                    { label: 'PPN', value: certificate.ppnAmount },
                    { label: 'PPh dipotong', value: certificate.pphDeducted },
                    { label: 'Adjustment post-tax', value: certificate.adjustmentsPostTax },
                  ]
            }
            netPayable={certificate.netPayable}
            footnote={`PPN ditagihkan ke owner ${formatRupiah(
              certificate.ppnChargedToOwner,
            )}; PPh dipotong ${formatRupiah(
              certificate.pphDeducted,
            )}. Angka adalah snapshot final sertifikat dari server.`}
          />
        </Paper>

        <Paper sx={{ p: 2.5 }}>
          <Typography variant="h3" component="h2" sx={{ mb: 1.5 }}>
            Baris sertifikat ({certificate.lines.length})
          </Typography>
          {certificate.lines.length === 0 ? (
            <Typography color="text.secondary">
              {certificate.kind === 'RETENTION_RELEASE'
                ? 'Sertifikat pelepasan retensi tidak memiliki baris item SOV; nilai dilepas berasal dari ledger retensi.'
                : 'Tidak ada baris pada sertifikat ini.'}
            </Typography>
          ) : (
            <TableContainer>
              <Table size="small" aria-label="Baris sertifikat">
                <TableHead>
                  <TableRow>
                    <TableCell>Kode</TableCell>
                    <TableCell>Uraian</TableCell>
                    <TableCell>Satuan</TableCell>
                    <TableCell align="right">Prev certified</TableCell>
                    <TableCell align="right">Sertifikasi kumulatif</TableCell>
                    <TableCell align="right">Nilai kumulatif</TableCell>
                    <TableCell align="right">Nilai periode</TableCell>
                    <TableCell>Catatan</TableCell>
                  </TableRow>
                </TableHead>
                <TableBody>
                  {certificate.lines.map((line) => (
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
                        {line.measurementMode === 'QUANTITY'
                          ? formatNumber(Number(line.certifiedCumQty ?? '0'))
                          : formatBasisPoints(line.certifiedCumBp ?? 0)}
                      </TableCell>
                      <TableCell align="right" sx={{ fontFamily: 'var(--font-mono)' }}>
                        {formatRupiah(line.certifiedCumValue)}
                      </TableCell>
                      <TableCell align="right" sx={{ fontFamily: 'var(--font-mono)' }}>
                        {formatRupiah(line.currentValue)}
                      </TableCell>
                      <TableCell>{line.note ?? '—'}</TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </TableContainer>
          )}
        </Paper>

        <Paper sx={{ p: 2.5 }}>
          <Typography variant="h3" component="h2" sx={{ mb: 1.5 }}>
            Adjustment
          </Typography>
          {certificate.adjustments.length === 0 ? (
            <Typography color="text.secondary">
              Tidak ada adjustment pada sertifikat ini.
            </Typography>
          ) : (
            <TableContainer>
              <Table size="small" aria-label="Adjustment sertifikat">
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
                  {certificate.adjustments.map((adjustment, index) => (
                    <TableRow key={`${adjustment.category}-${index}`}>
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
          )}
        </Paper>

        <Paper sx={{ p: 2.5 }}>
          <Typography variant="h3" component="h2" sx={{ mb: 1.5 }}>
            Dokumen
          </Typography>
          {certificate.documents.length === 0 ? (
            <Typography color="text.secondary">
              Dokumen PDF sertifikat & invoice belum dibuat untuk sertifikat ini. Status dokumen
              (PENDING / READY / FAILED) akan muncul di sini setelah modul dokumen dan job render
              tersedia.
            </Typography>
          ) : (
            <TableContainer>
              <Table size="small" aria-label="Dokumen sertifikat">
                <TableHead>
                  <TableRow>
                    <TableCell>Jenis</TableCell>
                    <TableCell>Berkas</TableCell>
                    <TableCell>Status</TableCell>
                    <TableCell align="right">Aksi</TableCell>
                  </TableRow>
                </TableHead>
                <TableBody>
                  {certificate.documents.map((document) => (
                    <TableRow key={document.id}>
                      <TableCell>{document.type}</TableCell>
                      <TableCell>{document.fileName ?? '—'}</TableCell>
                      <TableCell>
                        <Chip
                          size="small"
                          label={documentStatusLabel(document.status)}
                          color={
                            document.status === 'READY'
                              ? 'success'
                              : document.status === 'FAILED'
                                ? 'error'
                                : 'warning'
                          }
                        />
                      </TableCell>
                      <TableCell align="right">
                        {document.url ? (
                          <Button href={document.url} size="small" target="_blank" rel="noreferrer">
                            Unduh
                          </Button>
                        ) : (
                          '—'
                        )}
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </TableContainer>
          )}
        </Paper>
      </Stack>
    </Box>
  );
}
