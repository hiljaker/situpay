'use client';

import Link from 'next/link';
import { useParams } from 'next/navigation';
import { Alert, Box, Button, Chip, Paper, Stack, Typography } from '@mui/material';
import { useVerifyDocument } from '@/api/hooks/use-verify';
import { ApiClientError } from '@/lib/api';
import { documentTypeLabel } from '@/lib/documents';

function InfoRow({ label, value }: { label: string; value: string }) {
  return (
    <Stack direction="row" sx={{ justifyContent: 'space-between', gap: 2 }}>
      <Typography variant="body2" color="text.secondary">
        {label}
      </Typography>
      <Typography variant="body2" sx={{ textAlign: 'right' }}>
        {value}
      </Typography>
    </Stack>
  );
}

function HashBlock({ label, note, hash }: { label: string; note: string; hash: string }) {
  return (
    <Box>
      <Typography variant="subtitle2" component="h3">
        {label}
      </Typography>
      <Typography variant="caption" color="text.secondary" component="p" sx={{ mb: 0.75 }}>
        {note}
      </Typography>
      <Box
        sx={{
          p: 1.5,
          border: '1px solid',
          borderColor: 'divider',
          borderRadius: 1,
          bgcolor: 'background.default',
          fontFamily: 'var(--font-mono)',
          fontSize: '0.8125rem',
          overflowWrap: 'anywhere',
        }}
      >
        {hash}
      </Box>
    </Box>
  );
}

export default function VerifyDocumentPage() {
  const params = useParams<{ code: string }>();
  const code = Array.isArray(params.code) ? (params.code[0] ?? '') : params.code;
  const verifyQuery = useVerifyDocument(code);

  if (verifyQuery.isLoading) {
    return (
      <Box sx={{ maxWidth: 720, mx: 'auto', px: 2, py: 8 }}>
        <Typography color="text.secondary">Memeriksa dokumen…</Typography>
      </Box>
    );
  }

  if (verifyQuery.isError) {
    const error = verifyQuery.error;
    const isNotFound = error instanceof ApiClientError && error.status === 404;
    const isRateLimited = error instanceof ApiClientError && error.status === 429;
    return (
      <Box sx={{ maxWidth: 720, mx: 'auto', px: 2, py: 8 }}>
        <Typography
          sx={{
            fontFamily: 'var(--font-mono)',
            fontSize: '0.75rem',
            letterSpacing: '0.08em',
            color: 'secondary.main',
            mb: 1,
          }}
        >
          VERIFIKASI DOKUMEN
        </Typography>
        <Typography variant="h2" component="h1" sx={{ mb: 2 }}>
          {isNotFound
            ? 'Dokumen tidak ditemukan atau belum terverifikasi'
            : isRateLimited
              ? 'Terlalu banyak percobaan verifikasi'
              : 'Verifikasi tidak dapat diproses'}
        </Typography>
        <Alert severity={isNotFound ? 'info' : 'error'} sx={{ mb: 3 }}>
          {isNotFound
            ? 'Kode verifikasi tidak dikenal, dokumen belum selesai dirender (masih PENDING atau FAILED), atau kode tidak berlaku. Periksa kembali kode pada QR/PDF dokumen.'
            : isRateLimited
              ? 'Batas percobaan verifikasi tercapai. Tunggu sekitar satu menit lalu coba lagi.'
              : error instanceof ApiClientError
                ? error.message
                : 'Terjadi kendala saat memeriksa kode verifikasi. Coba lagi beberapa saat lagi.'}
        </Alert>
        <Button component={Link} href="/" variant="outlined">
          Kembali ke beranda
        </Button>
      </Box>
    );
  }

  const document = verifyQuery.data;
  if (!document) {
    return null;
  }

  return (
    <Box sx={{ maxWidth: 720, mx: 'auto', px: 2, py: 8 }}>
      <Typography
        sx={{
          fontFamily: 'var(--font-mono)',
          fontSize: '0.75rem',
          letterSpacing: '0.08em',
          color: 'secondary.main',
          mb: 1,
        }}
      >
        VERIFIKASI DOKUMEN
      </Typography>
      <Stack
        direction={{ xs: 'column', sm: 'row' }}
        spacing={1.5}
        sx={{ alignItems: { sm: 'center' }, mb: 0.5 }}
      >
        <Typography variant="h2" component="h1">
          {documentTypeLabel(document.documentType)}
        </Typography>
        <Chip color="success" label={document.status} size="small" />
      </Stack>
      <Typography color="text.secondary" sx={{ mb: 3 }}>
        {document.documentNumber} · revisi {document.revision}
      </Typography>

      <Stack spacing={2}>
        <Paper sx={{ p: 2.5 }}>
          <Typography variant="h3" component="h2" sx={{ mb: 1.5 }}>
            Metadata dokumen
          </Typography>
          <Stack spacing={0.75}>
            <InfoRow label="Jenis dokumen" value={documentTypeLabel(document.documentType)} />
            <InfoRow label="Nomor dokumen" value={document.documentNumber} />
            <InfoRow label="Revisi" value={String(document.revision)} />
            <InfoRow label="Proyek" value={document.projectName} />
            <InfoRow label="Kontraktor" value={document.contractorOrgName} />
            <InfoRow label="Owner" value={document.ownerOrgName ?? '—'} />
            <InfoRow label="Tanggal terbit" value={document.issuedAt} />
            <InfoRow
              label="Status"
              value={document.status === 'VALID' ? 'VALID' : document.status}
            />
          </Stack>
        </Paper>

        <Paper sx={{ p: 2.5 }}>
          <Typography variant="h3" component="h2" sx={{ mb: 0.5 }}>
            Bukti integritas
          </Typography>
          <Typography variant="body2" color="text.secondary" sx={{ mb: 2 }}>
            SHA-256 snapshot adalah bukti utama isi dokumen. SHA-256 PDF adalah hash file PDF revisi
            ini; unduh dokumen, hitung SHA-256 file, lalu cocokkan dengan nilai berikut.
          </Typography>
          <Stack spacing={2}>
            <HashBlock
              label="SHA-256 snapshot (otoritatif untuk isi)"
              note="Dihitung dari snapshot JSON kanonik saat dokumen diterbitkan."
              hash={document.snapshotSha256}
            />
            <HashBlock
              label="SHA-256 file PDF"
              note="Hash byte file PDF yang dirender dari snapshot tersebut."
              hash={document.pdfSha256}
            />
          </Stack>
        </Paper>

        <Alert severity="info" variant="outlined">
          Halaman verifikasi ini hanya menampilkan metadata keaslian; nominal, rincian item, dan
          data pribadi pengguna internal tidak ditampilkan.
        </Alert>

        <Box>
          <Button component={Link} href="/" variant="outlined">
            Kembali ke beranda
          </Button>
        </Box>
      </Stack>
    </Box>
  );
}
