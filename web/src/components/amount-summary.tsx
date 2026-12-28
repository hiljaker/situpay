'use client';

import { Box, Stack, Typography } from '@mui/material';
import { formatRupiah } from '@/lib/format';

export interface AmountSummaryItem {
  label: string;
  value: number;
}

export function AmountSummary({
  items,
  netLabel = 'Net payable',
  netPayable,
  footnote,
}: {
  items: AmountSummaryItem[];
  netLabel?: string;
  netPayable: number;
  footnote?: string;
}) {
  return (
    <Stack spacing={1.25}>
      <Box
        sx={{
          display: 'grid',
          gridTemplateColumns: { xs: '1fr 1fr', md: 'repeat(4, 1fr)' },
          gap: 2,
        }}
      >
        {items.map((item) => (
          <Box key={item.label}>
            <Typography variant="body2" color="text.secondary">
              {item.label}
            </Typography>
            <Typography variant="body1" sx={{ fontFamily: 'var(--font-mono)' }}>
              {formatRupiah(item.value)}
            </Typography>
          </Box>
        ))}
      </Box>
      <Box sx={{ pt: 1, borderTop: '1px solid', borderColor: 'divider' }}>
        <Typography variant="body2" color="text.secondary">
          {netLabel}
        </Typography>
        <Typography variant="h3" component="p" sx={{ fontFamily: 'var(--font-mono)' }}>
          {formatRupiah(netPayable)}
        </Typography>
      </Box>
      {footnote ? (
        <Typography variant="caption" color="text.secondary">
          {footnote}
        </Typography>
      ) : null}
    </Stack>
  );
}
