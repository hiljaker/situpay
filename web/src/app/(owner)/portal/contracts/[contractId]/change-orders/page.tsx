'use client';

import Link from 'next/link';
import { useParams } from 'next/navigation';
import {
  Alert,
  Box,
  Button,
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
import { useChangeOrders } from '@/api/hooks/use-change-orders';
import { useContract } from '@/api/hooks/use-contracts';
import { ApiClientError } from '@/lib/api';
import { CHANGE_ORDER_STATUS_LABELS } from '@/lib/change-orders';
import { formatRupiah } from '@/lib/format';

export default function OwnerContractChangeOrdersPage() {
  const params = useParams<{ contractId: string }>();
  const contractId = Array.isArray(params.contractId)
    ? (params.contractId[0] ?? '')
    : params.contractId;
  const meQuery = useMe();
  const contractQuery = useContract(contractId, { enabled: meQuery.isSuccess });
  const ordersQuery = useChangeOrders(contractId, { enabled: meQuery.isSuccess });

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
          Masuk dengan akun owner untuk melihat addendum.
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
        <Button component={Link} href="/portal" sx={{ mt: 2 }}>
          Kembali ke portal
        </Button>
      </Box>
    );
  }

  const contract = contractQuery.data;
  const orders = ordersQuery.data ?? [];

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
        PORTAL OWNER — ADDENDUM
      </Typography>
      <Typography variant="h2" component="h1" sx={{ mb: 0.5 }}>
        {contract ? `${contract.number} — ${contract.title}` : 'Addendum kontrak'}
      </Typography>
      <Typography color="text.secondary" sx={{ mb: 2 }}>
        Daftar addendum yang telah disubmit ke owner beserta status keputusan dan dampaknya terhadap
        nilai kontrak.
      </Typography>
      <Stack direction="row" spacing={1} sx={{ mb: 3, flexWrap: 'wrap' }}>
        <Button
          component={Link}
          href={`/portal/contracts/${contractId}`}
          variant="outlined"
          size="small"
        >
          Kontrak & versi
        </Button>
        <Button component={Link} href="/portal" variant="outlined" size="small">
          Kembali ke portal
        </Button>
      </Stack>

      <Paper sx={{ p: 2.5 }}>
        <Stack
          direction={{ xs: 'column', sm: 'row' }}
          spacing={1}
          sx={{ justifyContent: 'space-between', alignItems: { sm: 'center' }, mb: 1.5 }}
        >
          <Typography variant="h3" component="h2">
            Daftar addendum
          </Typography>
          <Typography variant="body2" color="text.secondary">
            {orders.length} addendum
          </Typography>
        </Stack>
        {ordersQuery.isLoading ? (
          <Typography color="text.secondary">Memuat addendum…</Typography>
        ) : null}
        {ordersQuery.isError ? (
          <Alert severity="error">
            {ordersQuery.error instanceof ApiClientError
              ? ordersQuery.error.message
              : 'Addendum tidak dapat dimuat.'}
          </Alert>
        ) : null}
        {ordersQuery.isSuccess && orders.length === 0 ? (
          <Typography color="text.secondary">
            Belum ada addendum yang dikirim ke owner untuk kontrak ini.
          </Typography>
        ) : null}
        {orders.length > 0 ? (
          <TableContainer>
            <Table size="small" aria-label="Daftar addendum kontrak">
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
                        href={`/portal/contracts/${contractId}/change-orders/${order.id}`}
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
