'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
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
import { CHANGE_ORDER_STATUS_LABELS, type ChangeOrder } from '@/lib/change-orders';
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

interface MeResponse {
  user: { id: string; email: string; name: string };
  activeOrganization: { id: string; name: string; type: string; roles: string[] } | null;
}

interface ContractVersionResponse {
  id: string;
  versionNo: number;
  contractSum: number;
  policy: ContractPolicy;
  sourceChangeOrderId: string | null;
  effectiveDate: string;
  approvedAt: string | null;
  createdAt: string;
}

interface ContractResponse {
  id: string;
  projectId: string;
  number: string;
  title: string;
  status: string;
  baselineContractSum: number;
  currentVersionNo: number;
  currentVersionId: string | null;
  startDate: string;
  plannedCompletionDate: string;
  defectLiabilityMonths: number;
  activatedAt: string | null;
  closedAt: string | null;
  project: {
    id: string;
    code: string;
    name: string;
    ownerOrg: { id: string; name: string } | null;
  };
  versions: ContractVersionResponse[];
}

interface VersionSovItem {
  id: string;
  code: string;
  description: string;
  category: string | null;
  measurementMode: 'QUANTITY' | 'WEIGHT';
  unit: string | null;
  quantity: string | null;
  unitRate: string | null;
  amount: number;
  weightBp: number;
  addedInVersionNo: number;
  sourceChangeOrderId: string | null;
  sortOrder: number;
}

interface AdvanceLedgerSummary {
  contractId: string;
  advanceAmount: number;
  advanceRecovered: number;
  balance: number;
}

interface VersionSovResponse {
  contractId: string;
  versionNo: number;
  contractSum: number;
  totalAmount: number;
  itemCount: number;
  items: VersionSovItem[];
}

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

  const meQuery = useQuery({
    queryKey: ['me'],
    queryFn: () => apiFetch<MeResponse>('/api/v1/auth/me'),
    retry: false,
  });
  const contractQuery = useQuery({
    queryKey: ['contract', contractId],
    queryFn: () => apiFetch<ContractResponse>(`/api/v1/contracts/${contractId}`),
    enabled: contractId.length > 0 && meQuery.isSuccess,
    retry: false,
  });
  const contract = contractQuery.data;
  useEffect(() => {
    if (contract && selectedVersionNo === null) {
      setSelectedVersionNo(contract.currentVersionNo);
    }
  }, [contract, selectedVersionNo]);

  const versionNo = selectedVersionNo ?? contract?.currentVersionNo ?? 0;
  const sovQuery = useQuery({
    queryKey: ['contract-version-sov', contractId, versionNo],
    queryFn: () =>
      apiFetch<VersionSovResponse>(`/api/v1/contracts/${contractId}/versions/${versionNo}/sov`),
    enabled: contract !== undefined,
    retry: false,
  });
  const ordersQuery = useQuery({
    queryKey: ['change-orders', contractId],
    queryFn: () => apiFetch<ChangeOrder[]>(`/api/v1/contracts/${contractId}/change-orders`),
    enabled: meQuery.isSuccess && contractId.length > 0,
    retry: false,
  });
  const advanceLedgerQuery = useQuery({
    queryKey: ['advance-ledger', contractId],
    queryFn: () => apiFetch<AdvanceLedgerSummary>(`/api/v1/contracts/${contractId}/advance-ledger`),
    enabled: variant === 'contractor' && meQuery.isSuccess && contractId.length > 0,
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
              <TableContainer>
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
    </Box>
  );
}
