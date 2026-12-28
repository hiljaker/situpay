'use client';

import type { ReactNode } from 'react';
import {
  Alert,
  Box,
  FormControlLabel,
  MenuItem,
  Stack,
  Switch,
  Table,
  TableBody,
  TableCell,
  TableContainer,
  TableHead,
  TableRow,
  TextField,
  Typography,
} from '@mui/material';
import { formatBasisPoints, formatRupiah } from '@/lib/format';
import {
  ADVANCE_RECOVERY_METHODS,
  PPH_CATEGORIES,
  PPN_BASES,
  PPN_COLLECTORS,
  PRESET_LABELS,
  PROVIDER_CATEGORIES,
  PROVIDER_CATEGORY_LABELS,
  PPH_CATEGORY_LABELS,
  PPN_BASIS_LABELS,
  PPN_COLLECTOR_LABELS,
  RECOVERY_METHOD_LABELS,
  VARIATION_ENFORCEMENTS,
  VARIATION_ENFORCEMENT_LABELS,
  findGovernmentBand,
  formatBandLimit,
  formatBandRange,
  percentInputToBp,
  type GovernmentLimits,
  type PolicyFormState,
  type ProviderCategory,
} from '@/lib/policy';

interface PolicyFormFieldsProps {
  value: PolicyFormState;
  onChange: (next: PolicyFormState) => void;
  isGovernment: boolean;
  disabled?: boolean;
}

function Section({
  title,
  description,
  children,
}: {
  title: string;
  description?: string;
  children: ReactNode;
}) {
  return (
    <Box component="section" sx={{ pt: 2.5, borderTop: '1px solid', borderColor: 'divider' }}>
      <Typography variant="h3" component="h2" sx={{ mb: description ? 0.5 : 1.5 }}>
        {title}
      </Typography>
      {description ? (
        <Typography variant="body2" color="text.secondary" sx={{ mb: 1.5 }}>
          {description}
        </Typography>
      ) : null}
      {children}
    </Box>
  );
}

const gridSx = {
  display: 'grid',
  gridTemplateColumns: { xs: '1fr', sm: '1fr 1fr', md: 'repeat(3, 1fr)' },
  gap: 2,
} as const;

export function PolicyFormFields({
  value,
  onChange,
  isGovernment,
  disabled = false,
}: PolicyFormFieldsProps) {
  function update<K extends keyof PolicyFormState>(key: K, next: PolicyFormState[K]) {
    onChange({ ...value, [key]: next });
  }

  const phoBp = percentInputToBp(value.phoReleasePercent);
  const fhoBp = percentInputToBp(value.fhoReleasePercent);
  const releaseSumBp = phoBp !== null && fhoBp !== null ? phoBp + fhoBp : null;
  const retentionBp = percentInputToBp(value.retentionPercent);
  const showsFidic = value.recoveryMethod === 'FIDIC_THRESHOLD';

  return (
    <Stack spacing={2.5}>
      <Section
        title="Preset & kategori penyedia"
        description={`Preset aktif: ${PRESET_LABELS[value.presetCode]}. Mengubah nilai di sini tidak mengubah preset maupun kontrak lain.`}
      >
        <Box sx={gridSx}>
          <TextField
            select
            label="Kategori penyedia"
            value={value.providerCategory}
            onChange={(event) =>
              update('providerCategory', event.target.value as ProviderCategory | '')
            }
            helperText={
              isGovernment
                ? 'Wajib untuk preset Pemerintah; menentukan batas DP.'
                : 'Opsional untuk kontrak swasta.'
            }
            fullWidth
            disabled={disabled}
          >
            <MenuItem value="">— Tidak ditentukan —</MenuItem>
            {PROVIDER_CATEGORIES.map((category) => (
              <MenuItem key={category} value={category}>
                {PROVIDER_CATEGORY_LABELS[category]}
              </MenuItem>
            ))}
          </TextField>
        </Box>
      </Section>

      <Section
        title="Uang muka (DP)"
        description="Persentase terhadap nilai kontrak baseline; nominal DP ditetapkan saat aktivasi dan tidak berubah oleh addendum."
      >
        <Box sx={gridSx}>
          <TextField
            label="DP (%)"
            value={value.advancePercent}
            onChange={(event) => update('advancePercent', event.target.value)}
            helperText="0 = tanpa uang muka. Dua desimal, mis. 12,5."
            fullWidth
            disabled={disabled}
          />
          <TextField
            select
            label="Metode pemulihan"
            value={value.recoveryMethod}
            onChange={(event) =>
              update('recoveryMethod', event.target.value as PolicyFormState['recoveryMethod'])
            }
            fullWidth
            disabled={disabled}
          >
            {ADVANCE_RECOVERY_METHODS.map((method) => (
              <MenuItem key={method} value={method}>
                {RECOVERY_METHOD_LABELS[method]}
              </MenuItem>
            ))}
          </TextField>
          {showsFidic ? (
            <>
              <TextField
                label="Ambang FIDIC (%)"
                value={value.fidicThresholdPercent}
                onChange={(event) => update('fidicThresholdPercent', event.target.value)}
                helperText="Pemotongan dimulai setelah kumulatif melewati ambang."
                fullWidth
                disabled={disabled}
              />
              <TextField
                label="Laju pemulihan FIDIC (%)"
                value={value.fidicRecoveryRatePercent}
                onChange={(event) => update('fidicRecoveryRatePercent', event.target.value)}
                helperText="Porsi nilai pekerjaan tersertifikasi yang dipotong."
                fullWidth
                disabled={disabled}
              />
            </>
          ) : null}
        </Box>
      </Section>

      <Section
        title="Retensi"
        description="Retensi ditahan per sertifikat sampai cap kumulatif. Jika retensi > 0, total rilis PHO + FHO wajib 100%."
      >
        <Box sx={gridSx}>
          <TextField
            label="Retensi (%)"
            value={value.retentionPercent}
            onChange={(event) => update('retentionPercent', event.target.value)}
            helperText="0 = tanpa retensi (rilis PHO & FHO harus 0)."
            fullWidth
            disabled={disabled}
          />
          <TextField
            label="Cap kumulatif retensi (%)"
            value={value.retentionCapPercent}
            onChange={(event) => update('retentionCapPercent', event.target.value)}
            helperText="Plafon terhadap high-water mark nilai kontrak."
            fullWidth
            disabled={disabled}
          />
          <TextField
            label="Rilis saat PHO (%)"
            value={value.phoReleasePercent}
            onChange={(event) => update('phoReleasePercent', event.target.value)}
            fullWidth
            disabled={disabled}
          />
          <TextField
            label="Rilis saat FHO (%)"
            value={value.fhoReleasePercent}
            onChange={(event) => update('fhoReleasePercent', event.target.value)}
            helperText={
              releaseSumBp === null
                ? 'Total rilis PHO + FHO harus 100% saat retensi aktif.'
                : `Total rilis PHO + FHO: ${formatBasisPoints(releaseSumBp)}${
                    retentionBp && releaseSumBp !== 10_000 ? ' (harus 100%)' : ''
                  }`
            }
            fullWidth
            disabled={disabled}
          />
        </Box>
      </Section>

      <Section
        title="Profil pajak"
        description="Tarif tidak disimpan di kebijakan; tarif diambil dari tax rule set berdasarkan tanggal pajak sertifikat."
      >
        <Box sx={gridSx}>
          <TextField
            select
            label="Pemungut PPN"
            value={value.ppnCollector}
            onChange={(event) =>
              update('ppnCollector', event.target.value as PolicyFormState['ppnCollector'])
            }
            fullWidth
            disabled={disabled}
          >
            {PPN_COLLECTORS.map((collector) => (
              <MenuItem key={collector} value={collector}>
                {PPN_COLLECTOR_LABELS[collector]}
              </MenuItem>
            ))}
          </TextField>
          <TextField
            select
            label="Basis PPN"
            value={value.ppnBasis}
            onChange={(event) =>
              update('ppnBasis', event.target.value as PolicyFormState['ppnBasis'])
            }
            fullWidth
            disabled={disabled}
          >
            {PPN_BASES.map((basis) => (
              <MenuItem key={basis} value={basis}>
                {PPN_BASIS_LABELS[basis]}
              </MenuItem>
            ))}
          </TextField>
          <TextField
            select
            label="Kategori PPh final"
            value={value.pphCategory}
            onChange={(event) =>
              update('pphCategory', event.target.value as PolicyFormState['pphCategory'])
            }
            fullWidth
            disabled={disabled}
          >
            {PPH_CATEGORIES.map((category) => (
              <MenuItem key={category} value={category}>
                {PPH_CATEGORY_LABELS[category]}
              </MenuItem>
            ))}
          </TextField>
          <FormControlLabel
            control={
              <Switch
                checked={value.pphWithheldByOwner}
                disabled={disabled}
                onChange={(event) => update('pphWithheldByOwner', event.target.checked)}
              />
            }
            label="Owner memotong PPh dari pembayaran"
          />
        </Box>
      </Section>

      <Section title="Termin, denda & cap variasi">
        <Box sx={gridSx}>
          <TextField
            label="Termin pembayaran (hari)"
            value={value.paymentTermsDays}
            onChange={(event) => update('paymentTermsDays', event.target.value)}
            helperText="Jatuh tempo = tanggal sertifikat + termin (0–180)."
            fullWidth
            disabled={disabled}
          />
          <TextField
            label="Denda keterlambatan (‰/hari)"
            value={value.penaltyPerMille}
            onChange={(event) => update('penaltyPerMille', event.target.value)}
            helperText="Dasar: nilai kontrak versi sertifikat, sebelum PPN."
            fullWidth
            disabled={disabled}
          />
          <TextField
            label="Cap denda (%)"
            value={value.penaltyCapPercent}
            onChange={(event) => update('penaltyCapPercent', event.target.value)}
            helperText="Kosongkan untuk denda tanpa cap."
            fullWidth
            disabled={disabled}
          />
          <TextField
            label="Cap variasi (%)"
            value={value.variationCapPercent}
            onChange={(event) => update('variationCapPercent', event.target.value)}
            helperText="Kosongkan untuk tanpa cap variasi."
            fullWidth
            disabled={disabled}
          />
          <TextField
            select
            label="Penegakan cap variasi"
            value={value.variationEnforcement}
            onChange={(event) =>
              update(
                'variationEnforcement',
                event.target.value as PolicyFormState['variationEnforcement'],
              )
            }
            fullWidth
            disabled={disabled}
          >
            {VARIATION_ENFORCEMENTS.map((enforcement) => (
              <MenuItem key={enforcement} value={enforcement}>
                {VARIATION_ENFORCEMENT_LABELS[enforcement]}
              </MenuItem>
            ))}
          </TextField>
          <Box sx={{ display: 'flex', alignItems: 'center' }}>
            <Typography variant="body2" color="text.secondary">
              Pembulatan: <code>PER_LINE_HALF_UP</code> (tetap di v1)
            </Typography>
          </Box>
        </Box>
      </Section>
    </Stack>
  );
}

interface GovernmentLimitsPanelProps {
  limits: GovernmentLimits | null;
  providerCategory: ProviderCategory | '';
  contractSum: number;
}

export function GovernmentLimitsPanel({
  limits,
  providerCategory,
  contractSum,
}: GovernmentLimitsPanelProps) {
  if (!limits) {
    return (
      <Alert severity="info" variant="outlined">
        Preset Swasta tidak membawa batas hukum; nilai awal mengikuti praktik umum (DP 20%, retensi
        5%, termin 30 hari, denda 1‰/hari cap 5%, cap variasi 10% WARN). Kontrak swasta bebas
        menyepakati skema sendiri.
      </Alert>
    );
  }

  const activeBand =
    providerCategory === '' ? null : findGovernmentBand(limits, providerCategory, contractSum);

  return (
    <Stack spacing={1.5}>
      <Typography variant="subtitle2" component="h3">
        Batas preset Pemerintah (Perpres 16/2018 jo. Perpres 46/2025)
      </Typography>
      {providerCategory !== '' && activeBand === null ? (
        <Alert severity="warning">
          Nilai kontrak {formatRupiah(contractSum)} berada di luar tabel batas DP untuk kategori{' '}
          {PROVIDER_CATEGORY_LABELS[providerCategory]}. Validasi akan menolak sampai preset
          diperbarui.
        </Alert>
      ) : null}
      {providerCategory !== '' && activeBand ? (
        <Alert severity="info" variant="outlined">
          Batas DP kontrak ini: {formatBandLimit(activeBand)}.
        </Alert>
      ) : null}
      <TableContainer>
        <Table size="small" aria-label="Tabel batas DP preset Pemerintah">
          <TableHead>
            <TableRow>
              <TableCell>Kategori penyedia</TableCell>
              <TableCell>Nilai kontrak</TableCell>
              <TableCell>Batas DP</TableCell>
            </TableRow>
          </TableHead>
          <TableBody>
            {limits.advanceBands.map((band) => {
              const isActive =
                activeBand !== null &&
                activeBand.category === band.category &&
                activeBand.minContractSum === band.minContractSum;
              return (
                <TableRow
                  key={`${band.category}-${band.minContractSum}-${band.maxContractSum ?? 'max'}`}
                  sx={isActive ? { bgcolor: 'action.selected' } : undefined}
                >
                  <TableCell>{PROVIDER_CATEGORY_LABELS[band.category]}</TableCell>
                  <TableCell>{formatBandRange(band)}</TableCell>
                  <TableCell>{formatBandLimit(band)}</TableCell>
                </TableRow>
              );
            })}
          </TableBody>
        </Table>
      </TableContainer>
      <Typography variant="body2" color="text.secondary">
        Cap variasi maksimal {formatBasisPoints(limits.variationCapMaxPercentBp)} dengan penegakan
        BLOCK; retensi maksimal {formatBasisPoints(limits.retentionMaxPercentBp)} dan dirilis 100%
        pada FHO (PHO 0%).
      </Typography>
    </Stack>
  );
}
