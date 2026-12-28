import type { Metadata } from 'next';
import { Container, Typography } from '@mui/material';

export const metadata: Metadata = { title: 'Pengguna' };

export default function UsersSettingsPage() {
  return (
    <Container maxWidth="lg" sx={{ py: 5 }}>
      <Typography variant="h2" component="h1" sx={{ mb: 1 }}>
        Pengguna & role
      </Typography>
      <Typography color="text.secondary">
        Pengelolaan anggota organisasi tersedia setelah autentikasi aktif (STP-12).
      </Typography>
    </Container>
  );
}
