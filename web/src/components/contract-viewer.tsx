'use client';

import { useMe } from '@/api/hooks/use-auth';
import { useEffect, useState } from 'react';
import Link from 'next/link';
import {
  Alert,
  Box,
  Button,
  Chip,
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
  Typography,
} from '@mui/material';
import { useAdvanceLedger } from '@/api/hooks/use-advance-ledger';
import { useChangeOrders } from '@/api/hooks/use-change-orders';
import { useCloseContract, useContract, useContractVersionSov } from '@/api/hooks/use-contracts';
import { ApiClientError } from '@/lib/api';
import { describeApiDetails } from '@/lib/api-details';
import { CHANGE_ORDER_STATUS_LABELS } from '@/lib/change-orders';
import { formatBasisPoints, formatNumber, formatRupiah } from '@/lib/format';
import {
  PRESET_LABELS,
  PPH_CATEGORY_LABELS,
  PPN_BASIS_LABELS,
  PPN_COLLECTOR_LABELS,
  PROVIDER_CATEGORY_LABELS,
  RECOVERY_METHOD_LABELS,
  VARIATION_ENFORCEMENT_LABELS,
  bpToPercentInput,
  type ContractPolicy,
} from '@/lib/policy';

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

function PolicySnapshot({ policy }: { policy: ContractPolicy }) {
  const dp =
    policy.advance.recoveryMethod === 'FIDIC_THRESHOLD'
      ? `${bpToPercentInput(policy.advance.percentBp)}% · ${RECOVERY_METHOD_LABELS[policy.advance.recoveryMethod]} (ambang ${bpToPercentInput(policy.advance.fidicThresholdBp)}%, laju ${bpToPercentInput(policy.advance.fidicRecoveryRateBp)}%)`
      : `${bpToPercentInput(policy.advance.percentBp)}% · ${RECOVERY_METHOD_LABELS[policy.advance.recoveryMethod]}`;
  const retention =
    policy.retention.percentBp === 0
      ? 'Tanpa retensi'
      : `${bpToPercentInput(policy.retention.percentBp)}% · cap ${bpToPercentInput(policy.retention.capPercentBp)}% · PHO ${bpToPercentInput(policy.retention.phoReleaseBp)}% / FHO ${bpToPercentInput(policy.retention.fhoReleaseBp)}%`;
  const tax = `PPN ${PPN_COLLECTOR_LABELS[policy.tax.ppnCollector]} (${PPN_BASIS_LABELS[policy.tax.ppnBasis]}) · PPh ${PPH_CATEGORY_LABELS[policy.tax.pphCategory]}${policy.tax.pphWithheldByOwner ? ' dipotong owner' : ' tidak dipotong owner'}`;
  const penalty = `${policy.penalty.perMillePerDay}‰/hari${
    policy.penalty.capPercentBp === null
      ? ' · tanpa cap'
      : ` · cap ${bpToPercentInput(policy.penalty.capPercentBp)}%`
  }`;
  const variation = `${
    policy.variationCap.capPercentBp === null
      ? 'Tanpa cap'
      : `cap ${bpToPercentInput(policy.variationCap.capPercentBp)}%`
  } · ${VARIATION_ENFORCEMENT_LABELS[policy.variationCap.enforcement]}`;

  return (
    <Box
      sx={{
        display: 'grid',
        gridTemplateColumns: { xs: '1fr', sm: '1fr 1fr' },
        columnGap: 3,
        rowGap: 0.5,
      }}
    >
      <InfoRow label="Preset" value={PRESET_LABELS[policy.presetCode]} />
      <InfoRow
        label="Kategori penyedia"
        value={policy.providerCategory ? PROVIDER_CATEGORY_LABELS[policy.providerCategory] : '—'}
      />
      <InfoRow label="Uang muka" value={dp} />
      <InfoRow label="Retensi" value={retention} />
      <InfoRow label="Pajak" value={tax} />
      <InfoRow label="Termin pembayaran" value={`${policy.paymentTermsDays} hari`} />
      <InfoRow label="Denda keterlambatan" value={penalty} />
      <InfoRow label="Cap variasi" value={variation} />
      <InfoRow label="Pembulatan" value={policy.rounding} />
    </Box>
  );
}

export function ContractViewer({
  contractId,
  variant,
}: {
  contractId: string;
  variant: 'contractor' | 'owner';
}) {
  const [selectedVersionNo, setSelectedVersionNo] = useState<number | null>(null);
  const [closeDialogOpen, setCloseDialogOpen] = useState(false);
  const [closeError, setCloseError] = useState<{ message: string; details: string[] } | null>(null);
  const [closeNotice, setCloseNotice] = useState<string | null>(null);

  const meQuery = useMe();
  const contractQuery = useContract(contractId, { enabled: meQuery.isSuccess });
  const contract = contractQuery.data;
  useEffect(() => {
    if (contract && selectedVersionNo === null) {
      setSelectedVersionNo(contract.currentVersionNo);
    }
  }, [contract, selectedVersionNo]);

  const versionNo = selectedVersionNo ?? contract?.currentVersionNo ?? 0;
  const sovQuery = useContractVersionSov(contractId, versionNo, {
    enabled: contract !== undefined,
  });
  const ordersQuery = useChangeOrders(contractId, { enabled: meQuery.isSuccess });
  const advanceLedgerQuery = useAdvanceLedger(contractId, {
    enabled: variant === 'contractor' && meQuery.isSuccess,
  });
  const closeContract = useCloseContract(contractId, {
    onSuccess: (updated) => {
      setCloseDialogOpen(false);
      setCloseError(null);
      setCloseNotice(`Kontrak ${updated.number} ditutup (CLOSED).`);
    },
    onError: (error) => {
      setCloseError({
        message: error instanceof ApiClientError ? error.message : 'Kontrak tidak dapat ditutup.',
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
          Masuk dulu untuk melihat kontrak.
        </Alert>
        <Button component={Link} href="/login" variant="contained">
          Masuk
        </Button>
      </Box>
    );
  }

  if (contractQuery.isError) {
    return (
      <Box sx={{ maxWidth: 640, mx: 'auto', px: 2, py: 6 }}>
        <Alert severity="error">
          {contractQuery.error instanceof ApiClientError
            ? contractQuery.error.message
            : 'Kontrak tidak dapat dimuat.'}
        </Alert>
      </Box>
    );
  }

  if (!contract) {
    return null;
  }

  const selectedVersion =
    contract.versions.find((version) => version.versionNo === versionNo) ??
    contract.versions[contract.versions.length - 1];
  const orders = ordersQuery.data ?? [];
  const roles = meQuery.data?.activeOrganization?.roles ?? [];
  const canClose =
    variant === 'contractor' && contract.status === 'ACTIVE' && roles.includes('CONTRACTOR_ADMIN');
  const findSourceOrder = (orderId: string | null) =>
    orderId === null ? null : (orders.find((order) => order.id === orderId) ?? null);
  const selectedSourceOrder = selectedVersion
    ? findSourceOrder(selectedVersion.sourceChangeOrderId)
    : null;
  const addendumBasePath =
    variant === 'owner'
      ? `/portal/contracts/${contractId}/change-orders`
      : `/contracts/${contractId}/change-orders`;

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
        {variant === 'owner' ? 'PORTAL OWNER — KONTRAK' : 'KONTRAK & RIWAYAT VERSI'}
      </Typography>
      <Typography variant="h2" component="h1" sx={{ mb: 0.5 }}>
        {contract.number} — {contract.title}
      </Typography>
      <Typography color="text.secondary" sx={{ mb: 2 }}>
        Proyek {contract.project.code} · {contract.project.name}
        {contract.project.ownerOrg ? ` · owner ${contract.project.ownerOrg.name}` : ''}
      </Typography>
      {closeNotice ? (
        <Alert severity="success" sx={{ mb: 2 }}>
          {closeNotice}
        </Alert>
      ) : null}

      <Stack direction="row" spacing={1} sx={{ mb: 3, flexWrap: 'wrap' }}>
        {variant === 'owner' ? (
          <>
            <Button component={Link} href="/portal" variant="outlined" size="small">
              Kembali ke portal
            </Button>
            <Button
              component={Link}
              href={`/portal/contracts/${contractId}/payment-applications`}
              variant="outlined"
              size="small"
            >
              Pengajuan
            </Button>
            <Button
              component={Link}
              href={`/portal/contracts/${contractId}/change-orders`}
              variant="outlined"
              size="small"
            >
              Addendum
            </Button>
            <Button
              component={Link}
              href={`/portal/contracts/${contractId}/certificates`}
              variant="outlined"
              size="small"
            >
              Sertifikat
            </Button>
            <Button
              component={Link}
              href={`/portal/contracts/${contractId}/handover-events`}
              variant="outlined"
              size="small"
            >
              PHO/FHO
            </Button>
          </>
        ) : contract.status === 'DRAFT' ? (
          <>
            <Button
              component={Link}
              href={`/contracts/${contractId}/sov`}
              variant="outlined"
              size="small"
            >
              Editor SOV
            </Button>
            <Button
              component={Link}
              href={`/contracts/${contractId}/sov/import`}
              variant="outlined"
              size="small"
            >
              Impor SOV
            </Button>
            <Button
              component={Link}
              href={`/contracts/${contractId}/policy`}
              variant="outlined"
              size="small"
            >
              Kebijakan kontrak
            </Button>
          </>
        ) : (
          <Button
            component={Link}
            href={`/contracts/${contractId}/policy`}
            variant="outlined"
            size="small"
          >
            Kebijakan kontrak
          </Button>
        )}
        {variant === 'contractor' ? (
          <>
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
              href={`/contracts/${contractId}/position`}
              variant="outlined"
              size="small"
            >
              Posisi & underbilling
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
              href={`/contracts/${contractId}/retention-ledger`}
              variant="outlined"
              size="small"
            >
              Ledger retensi
            </Button>
            <Button
              component={Link}
              href={`/contracts/${contractId}/payment-applications`}
              variant="outlined"
              size="small"
            >
              Pengajuan
            </Button>
            <Button
              component={Link}
              href={`/contracts/${contractId}/change-orders`}
              variant="outlined"
              size="small"
            >
              Addendum
            </Button>
            <Button
              component={Link}
              href={`/contracts/${contractId}/certificates`}
              variant="outlined"
              size="small"
            >
              Sertifikat
            </Button>
            <Button
              component={Link}
              href={`/contracts/${contractId}/handover-events`}
              variant="outlined"
              size="small"
            >
              PHO/FHO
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
              href={`/contracts/${contractId}/receivables`}
              variant="outlined"
              size="small"
            >
              Piutang & aging
            </Button>
            {canClose ? (
              <Button
                variant="outlined"
                color="error"
                size="small"
                onClick={() => {
                  setCloseError(null);
                  setCloseDialogOpen(true);
                }}
              >
                Tutup kontrak
              </Button>
            ) : null}
          </>
        ) : null}
      </Stack>

      <Box
        sx={{
          display: 'grid',
          gridTemplateColumns: { xs: '1fr', md: '1fr 1fr' },
          gap: 2,
          mb: 3,
        }}
      >
        <Paper sx={{ p: 2.5 }}>
          <Stack direction="row" spacing={1} sx={{ alignItems: 'center', mb: 1.5 }}>
            <Typography variant="h3" component="h2">
              Ringkasan kontrak
            </Typography>
            <Chip size="small" label={contract.status} />
          </Stack>
          <Stack spacing={0.75}>
            <InfoRow
              label="Nilai kontrak baseline"
              value={formatRupiah(contract.baselineContractSum)}
            />
            {variant === 'contractor' && contract.status !== 'DRAFT' && advanceLedgerQuery.data ? (
              <InfoRow
                label="DP (sisa / ditetapkan)"
                value={`${formatRupiah(advanceLedgerQuery.data.balance)} / ${formatRupiah(
                  advanceLedgerQuery.data.advanceAmount,
                )}`}
              />
            ) : null}
            <InfoRow
              label="Versi aktif"
              value={`v${contract.currentVersionNo}${
                contract.versions.find((version) => version.versionNo === contract.currentVersionNo)
                  ?.contractSum !== undefined
                  ? ` · ${formatRupiah(
                      contract.versions.find(
                        (version) => version.versionNo === contract.currentVersionNo,
                      )?.contractSum ?? contract.baselineContractSum,
                    )}`
                  : ''
              }`}
            />
            <InfoRow
              label="Jadwal"
              value={`${contract.startDate} s.d. ${contract.plannedCompletionDate}`}
            />
            <InfoRow label="Masa pemeliharaan" value={`${contract.defectLiabilityMonths} bulan`} />
            <InfoRow
              label="Aktivasi"
              value={
                contract.activatedAt
                  ? new Date(contract.activatedAt).toLocaleString('id-ID')
                  : 'Belum aktif'
              }
            />
            {contract.closedAt ? (
              <InfoRow
                label="Penutupan"
                value={new Date(contract.closedAt).toLocaleString('id-ID')}
              />
            ) : null}
          </Stack>
        </Paper>
        <Paper sx={{ p: 2.5 }}>
          <Typography variant="h3" component="h2" sx={{ mb: 1.5 }}>
            Riwayat versi
          </Typography>
          <Stack direction="row" spacing={1} sx={{ flexWrap: 'wrap' }}>
            {contract.versions.map((version) => {
              const isSelected = version.versionNo === versionNo;
              const isCurrent = version.versionNo === contract.currentVersionNo;
              return (
                <Button
                  key={version.versionNo}
                  variant={isSelected ? 'contained' : 'outlined'}
                  size="small"
                  onClick={() => setSelectedVersionNo(version.versionNo)}
                  sx={{ textAlign: 'left' }}
                >
                  v{version.versionNo}
                  {isCurrent ? ' (aktif)' : ''} · {formatRupiah(version.contractSum)}
                </Button>
              );
            })}
          </Stack>
          <Typography variant="body2" color="text.secondary" sx={{ mt: 1.5 }}>
            Versi baru dibuat saat addendum disetujui owner; versi lama tidak berubah dan tetap
            merujuk item SOV serta kebijakan saat versi itu terbit.
          </Typography>
        </Paper>
      </Box>

      {selectedVersion ? (
        <>
          <Paper sx={{ p: 2.5, mb: 3 }}>
            <Stack
              direction={{ xs: 'column', sm: 'row' }}
              spacing={1.5}
              sx={{ justifyContent: 'space-between', alignItems: { sm: 'center' }, mb: 1.5 }}
            >
              <Typography variant="h3" component="h2">
                Versi {selectedVersion.versionNo} — {formatRupiah(selectedVersion.contractSum)}
              </Typography>
              {selectedVersion.versionNo === contract.currentVersionNo ? (
                <Chip size="small" color="success" label="Versi aktif" />
              ) : (
                <Chip size="small" label="Versi historis" />
              )}
            </Stack>
            <Stack direction={{ xs: 'column', md: 'row' }} spacing={2} sx={{ mb: 2 }}>
              <Typography variant="body2" color="text.secondary">
                Efektif {selectedVersion.effectiveDate}
                {selectedVersion.approvedAt
                  ? ` · disetujui ${new Date(selectedVersion.approvedAt).toLocaleString('id-ID')}`
                  : ' · belum disetujui'}
              </Typography>
              {selectedVersion.sourceChangeOrderId ? (
                <Typography variant="body2" color="text.secondary">
                  Sumber:{' '}
                  {selectedSourceOrder ? (
                    <Link href={`${addendumBasePath}/${selectedSourceOrder.id}`}>
                      {selectedSourceOrder.number}
                    </Link>
                  ) : (
                    selectedVersion.sourceChangeOrderId
                  )}
                </Typography>
              ) : (
                <Typography variant="body2" color="text.secondary">
                  Sumber: baseline kontrak
                </Typography>
              )}
            </Stack>
            <Typography variant="subtitle2" sx={{ mb: 1 }}>
              Snapshot kebijakan
            </Typography>
            <PolicySnapshot policy={selectedVersion.policy} />
          </Paper>

          <Paper sx={{ p: 2.5, mb: 3 }}>
            <Stack
              direction={{ xs: 'column', sm: 'row' }}
              spacing={1}
              sx={{ justifyContent: 'space-between', alignItems: { sm: 'center' }, mb: 1.5 }}
            >
              <Typography variant="h3" component="h2">
                SOV versi {selectedVersion.versionNo}
              </Typography>
              {sovQuery.data ? (
                <Typography variant="body2" color="text.secondary">
                  {sovQuery.data.itemCount} item · total {formatRupiah(sovQuery.data.totalAmount)}
                </Typography>
              ) : null}
            </Stack>
            {sovQuery.isLoading ? (
              <Typography color="text.secondary">Memuat SOV…</Typography>
            ) : null}
            {sovQuery.isError ? (
              <Alert severity="error">
                {sovQuery.error instanceof ApiClientError
                  ? sovQuery.error.message
                  : 'SOV versi ini tidak dapat dimuat.'}
              </Alert>
            ) : null}
            {sovQuery.data ? (
              <TableContainer
                tabIndex={0}
                role="region"
                aria-label={`Tabel SOV versi ${selectedVersion.versionNo}`}
              >
                <Table size="small" aria-label={`SOV versi ${selectedVersion.versionNo}`}>
                  <TableHead>
                    <TableRow>
                      <TableCell>Kode</TableCell>
                      <TableCell>Uraian</TableCell>
                      <TableCell>Mode</TableCell>
                      <TableCell>Satuan</TableCell>
                      <TableCell align="right">Qty / Harga</TableCell>
                      <TableCell align="right">Amount</TableCell>
                      <TableCell align="right">Bobot</TableCell>
                      <TableCell>Masuk versi</TableCell>
                    </TableRow>
                  </TableHead>
                  <TableBody>
                    {sovQuery.data.items.map((item) => {
                      const lineSourceOrder = findSourceOrder(item.sourceChangeOrderId);
                      return (
                        <TableRow key={item.id}>
                          <TableCell sx={{ fontFamily: 'var(--font-mono)' }}>{item.code}</TableCell>
                          <TableCell>
                            {item.description}
                            {item.category ? (
                              <Typography variant="caption" color="text.secondary" component="div">
                                {item.category}
                              </Typography>
                            ) : null}
                          </TableCell>
                          <TableCell>{item.measurementMode}</TableCell>
                          <TableCell>{item.unit ?? '—'}</TableCell>
                          <TableCell align="right" sx={{ fontFamily: 'var(--font-mono)' }}>
                            {item.measurementMode === 'QUANTITY' &&
                            item.quantity !== null &&
                            item.unitRate !== null
                              ? `${formatNumber(Number(item.quantity))} × ${formatRupiah(
                                  Number.isInteger(Number(item.unitRate))
                                    ? Number(item.unitRate)
                                    : Math.round(Number(item.unitRate)),
                                )}`
                              : '—'}
                          </TableCell>
                          <TableCell align="right" sx={{ fontFamily: 'var(--font-mono)' }}>
                            {formatRupiah(item.amount)}
                          </TableCell>
                          <TableCell align="right" sx={{ fontFamily: 'var(--font-mono)' }}>
                            {formatBasisPoints(item.weightBp)}
                          </TableCell>
                          <TableCell>
                            {item.addedInVersionNo === 0 ? (
                              'v0 (baseline)'
                            ) : (
                              <>
                                v{item.addedInVersionNo}
                                {lineSourceOrder ? ` · ${lineSourceOrder.number}` : ''}
                              </>
                            )}
                          </TableCell>
                        </TableRow>
                      );
                    })}
                  </TableBody>
                </Table>
              </TableContainer>
            ) : null}
          </Paper>
        </>
      ) : null}

      <Paper sx={{ p: 2.5 }}>
        <Typography variant="h3" component="h2" sx={{ mb: 1.5 }}>
          Riwayat addendum
        </Typography>
        {ordersQuery.isError ? (
          <Alert severity="error">
            {ordersQuery.error instanceof ApiClientError
              ? ordersQuery.error.message
              : 'Riwayat addendum tidak dapat dimuat.'}
          </Alert>
        ) : null}
        {ordersQuery.isSuccess && orders.length === 0 ? (
          <Typography color="text.secondary">Belum ada addendum.</Typography>
        ) : null}
        {orders.length > 0 ? (
          <TableContainer>
            <Table size="small" aria-label="Riwayat addendum kontrak">
              <TableHead>
                <TableRow>
                  <TableCell>Nomor</TableCell>
                  <TableCell>Judul</TableCell>
                  <TableCell>Status</TableCell>
                  <TableCell align="right">Revisi</TableCell>
                  <TableCell align="right">Dampak nilai</TableCell>
                  <TableCell>Efektif</TableCell>
                  <TableCell align="right">Aksi</TableCell>
                </TableRow>
              </TableHead>
              <TableBody>
                {orders.map((order) => (
                  <TableRow key={order.id}>
                    <TableCell sx={{ fontFamily: 'var(--font-mono)' }}>{order.number}</TableCell>
                    <TableCell>{order.title}</TableCell>
                    <TableCell>{CHANGE_ORDER_STATUS_LABELS[order.status]}</TableCell>
                    <TableCell align="right">{order.revisionNo}</TableCell>
                    <TableCell align="right" sx={{ fontFamily: 'var(--font-mono)' }}>
                      {formatRupiah(order.totalAmount)}
                    </TableCell>
                    <TableCell>{order.effectiveDate ?? '—'}</TableCell>
                    <TableCell align="right">
                      <Button
                        component={Link}
                        href={`${addendumBasePath}/${order.id}`}
                        size="small"
                      >
                        Lihat
                      </Button>
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </TableContainer>
        ) : null}
      </Paper>
      <Dialog
        open={closeDialogOpen}
        onClose={() => {
          if (!closeContract.isPending) {
            setCloseDialogOpen(false);
            setCloseError(null);
          }
        }}
        maxWidth="sm"
        fullWidth
      >
        <DialogTitle>Tutup kontrak {contract.number}</DialogTitle>
        <DialogContent dividers>
          <Stack spacing={2} sx={{ pt: 1 }}>
            {closeError ? (
              <Alert severity="error">
                {closeError.message}
                {closeError.details.length > 0 ? (
                  <Box component="ul" sx={{ m: 0, mt: 0.5, pl: 2.5 }}>
                    {closeError.details.map((detail, index) => (
                      <li key={`${detail}-${index}`}>{detail}</li>
                    ))}
                  </Box>
                ) : null}
              </Alert>
            ) : null}
            <Alert severity="warning">
              Penutupan kontrak bersifat final: status kontrak menjadi CLOSED. Setelah ditutup,
              periode dan pengajuan pembayaran baru ditolak; piutang yang masih outstanding tetap
              dapat dibaca pada laporan aging.
            </Alert>
            <Box>
              <Typography variant="subtitle2" sx={{ mb: 0.5 }}>
                Prasyarat penutupan (CT-19)
              </Typography>
              <Box component="ul" sx={{ m: 0, pl: 2.5 }}>
                <li>Event FHO sudah dikonfirmasi owner.</li>
                <li>Semua periode termin berstatus CLOSED.</li>
                <li>Tidak ada pengajuan pembayaran yang masih berjalan.</li>
                <li>Saldo retensi sudah 0 (retensi sudah dilepas seluruhnya).</li>
              </Box>
            </Box>
          </Stack>
        </DialogContent>
        <DialogActions>
          <Button
            onClick={() => {
              setCloseDialogOpen(false);
              setCloseError(null);
            }}
            disabled={closeContract.isPending}
          >
            Batal
          </Button>
          <Button
            variant="contained"
            color="error"
            disabled={closeContract.isPending}
            onClick={() => {
              setCloseError(null);
              closeContract.mutate();
            }}
          >
            {closeContract.isPending ? 'Menutup…' : 'Tutup kontrak'}
          </Button>
        </DialogActions>
      </Dialog>
    </Box>
  );
}
