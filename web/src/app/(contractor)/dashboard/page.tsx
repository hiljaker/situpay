import type { Metadata } from 'next';
import { Box, Container, Typography } from '@mui/material';

export const metadata: Metadata = { title: 'Dasbor' };

export default function DashboardPage() {
  return (
    <Container maxWidth="lg" sx={{ py: 5 }}>
      <Typography variant="h2" component="h1" sx={{ mb: 1 }}>
        Dasbor kontraktor
      </Typography>
      <Typography color="text.secondary">
        Ringkasan proyek, antrean approval, dan peringatan akan tampil di sini setelah data proyek
        tersedia.
      </Typography>
      <Box sx={{ mt: 3 }} />
    </Container>
  );
}
