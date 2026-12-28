import type { Metadata } from 'next';
import { Container, Typography } from '@mui/material';

export const metadata: Metadata = { title: 'Buat akun kontraktor' };

export default function RegisterPage() {
  return (
    <Container maxWidth="sm" sx={{ py: 8 }}>
      <Typography variant="h1" component="h1" sx={{ fontSize: '2rem', mb: 1 }}>
        Buat akun kontraktor
      </Typography>
      <Typography color="text.secondary">
        Form registrasi sedang disiapkan di Sprint 1 (STP-11).
      </Typography>
    </Container>
  );
}
