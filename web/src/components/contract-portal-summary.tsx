'use client';

import { Box, Typography } from '@mui/material';
import { useBillingSummary } from '@/api/hooks/use-contracts';
import { ApiClientError } from '@/lib/api';
import { formatRupiah } from '@/lib/format';

function Metric({ label, value, note }: { label: string; value: string; note?: string }) {
  return (
    <Box>
      <Typography variant="caption" color="text.secondary" component="dt">
        {label}
      </Typography>
      <Typography
        variant="body2"
        component="dd"
        sx={{ m: 0, fontFamily: 'var(--font-mono)', fontWeight: 500 }}
      >
        {value}
      </Typography>
      {note ? (
        <Typography variant="caption" color="text.secondary" component="dd" sx={{ m: 0 }}>
          {note}
        </Typography>
      ) : null}
    </Box>
  );
}

export function ContractPortalSummary({
  contractId,
  enabled = true,
}: {
  contractId: string;
  enabled?: boolean;
}) {
  const summaryQuery = useBillingSummary(contractId, { enabled });

  if (summaryQuery.isLoading) {
    return (
      <Typography variant="body2" color="text.secondary">
        Memuat ringkasan…
      </Typography>
    );
  }
  if (summaryQuery.isError) {
    return (
      <Typography variant="body2" color="error">
        {summaryQuery.error instanceof ApiClientError
          ? summaryQuery.error.message
          : 'Ringkasan kontrak tidak dapat dimuat.'}
      </Typography>
    );
  }
  const summary = summaryQuery.data;
  if (!summary) {
    return null;
  }
  const { totals } = summary;

  return (
    <Box
      component="dl"
      sx={{
        display: 'grid',
        gridTemplateColumns: { xs: 'repeat(2, minmax(0, 1fr))', md: 'repeat(3, minmax(0, 1fr))' },
        gap: 1.5,
        m: 0,
        p: 1.5,
        bgcolor: 'background.default',
        borderRadius: 1,
        border: '1px solid',
        borderColor: 'divider',
      }}
    >
      <Metric label="Earned (opname)" value={formatRupiah(totals.earnedCum)} />
      <Metric label="Tersertifikasi" value={formatRupiah(totals.certifiedCum)} />
      <Metric label="Terbayar" value={formatRupiah(totals.paidCum)} />
      <Metric
        label="DP tersisa"
        value={formatRupiah(totals.dpRemaining)}
        note={`dari ${formatRupiah(totals.advanceAmount)}`}
      />
      <Metric label="Retensi ditahan" value={formatRupiah(totals.retentionHeld)} />
      <Metric label="Piutang (AR)" value={formatRupiah(totals.arOutstanding)} />
    </Box>
  );
}
