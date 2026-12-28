import type { Metadata } from 'next';
import { Container, Typography } from '@mui/material';

export const metadata: Metadata = { title: 'Undangan owner' };

export default async function InvitePage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  return (
    <Container maxWidth="sm" sx={{ py: 8 }}>
      <Typography variant="h1" component="h1" sx={{ fontSize: '2rem', mb: 1 }}>
        Undangan owner
      </Typography>
      <Typography color="text.secondary">
        Undangan dengan kode {token.slice(0, 6)}… sedang disiapkan di Sprint 1 (STP-13).
      </Typography>
    </Container>
  );
}
