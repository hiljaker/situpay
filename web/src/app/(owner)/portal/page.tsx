import type { Metadata } from 'next';
import { Container, Typography } from '@mui/material';

export const metadata: Metadata = { title: 'Portal Owner' };

export default function OwnerPortalPage() {
  return (
    <Container maxWidth="lg" sx={{ py: 5 }}>
      <Typography variant="h2" component="h1" sx={{ mb: 1 }}>
        Portal owner
      </Typography>
      <Typography color="text.secondary">
        Antrean pengajuan, sertifikat, dan dokumen proyek yang Anda terima akan tampil di sini.
      </Typography>
    </Container>
  );
}
