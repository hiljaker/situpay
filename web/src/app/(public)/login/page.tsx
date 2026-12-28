import type { Metadata } from 'next';
import { Box, Container, Typography } from '@mui/material';

export const metadata: Metadata = { title: 'Masuk' };

export default function LoginPage() {
  return (
    <Container maxWidth="sm" sx={{ py: 8 }}>
      <Typography variant="h1" component="h1" sx={{ fontSize: '2rem', mb: 1 }}>
        Masuk ke Situpay
      </Typography>
      <Typography color="text.secondary">
        Form masuk sedang disiapkan di Sprint 1 (STP-11).
      </Typography>
      <Box sx={{ mt: 3 }} />
    </Container>
  );
}
