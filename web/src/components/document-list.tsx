'use client';

import { Alert, Box, Button, Chip, Paper, Stack, Typography } from '@mui/material';
import type { DocumentEntityType, DocumentView } from '@/api/hooks/use-documents';
import { useDocuments } from '@/api/hooks/use-documents';
import { ApiClientError, apiUrl } from '@/lib/api';
import { documentStatusLabel, documentTypeLabel } from '@/lib/documents';

function statusColor(status: DocumentView['status']): 'success' | 'error' | 'warning' {
  if (status === 'READY') {
    return 'success';
  }
  if (status === 'FAILED') {
    return 'error';
  }
  return 'warning';
}

export function DocumentList({
  entityType,
  entityId,
}: {
  entityType: DocumentEntityType;
  entityId: string;
}) {
  const documentsQuery = useDocuments(entityType, entityId);
  const documents = documentsQuery.data ?? [];

  return (
    <Paper sx={{ p: 2.5 }}>
      <Stack
        direction={{ xs: 'column', sm: 'row' }}
        spacing={1}
        sx={{ justifyContent: 'space-between', alignItems: { sm: 'center' }, mb: 1.5 }}
      >
        <Box>
          <Typography variant="h3" component="h2">
            Dokumen
          </Typography>
          <Typography variant="body2" color="text.secondary">
            PDF dibuat dari snapshot yang tersimpan. Dokumen berstatus Siap dapat diunduh dan
            diverifikasi lewat QR.
          </Typography>
        </Box>
        <Button
          variant="outlined"
          size="small"
          onClick={() => void documentsQuery.refetch()}
          disabled={documentsQuery.isFetching}
        >
          {documentsQuery.isFetching ? 'Memuat ulang…' : 'Muat ulang'}
        </Button>
      </Stack>

      {documentsQuery.isError ? (
        <Alert severity="error">
          {documentsQuery.error instanceof ApiClientError
            ? documentsQuery.error.message
            : 'Daftar dokumen tidak dapat dimuat.'}
        </Alert>
      ) : null}
      {documentsQuery.isLoading ? (
        <Typography color="text.secondary">Memuat dokumen…</Typography>
      ) : null}
      {documentsQuery.isSuccess && documents.length === 0 ? (
        <Typography color="text.secondary">
          Belum ada dokumen untuk entitas ini. Dokumen dibuat saat pengajuan lolos approval
          internal, sertifikat terbit, atau addendum disetujui owner.
        </Typography>
      ) : null}

      <Stack spacing={1}>
        {documents.map((document) => (
          <Box
            key={document.id}
            sx={{ p: 1.5, border: '1px solid', borderColor: 'divider', borderRadius: 1 }}
          >
            <Stack
              direction={{ xs: 'column', sm: 'row' }}
              spacing={1.5}
              sx={{ justifyContent: 'space-between', alignItems: { sm: 'center' } }}
            >
              <Box>
                <Stack direction="row" spacing={1} sx={{ alignItems: 'center', flexWrap: 'wrap' }}>
                  <Typography variant="subtitle2">
                    {documentTypeLabel(document.documentType)}
                  </Typography>
                  <Chip
                    size="small"
                    label={documentStatusLabel(document.status)}
                    color={statusColor(document.status)}
                  />
                  {document.revision > 1 ? (
                    <Chip size="small" variant="outlined" label={`Revisi ${document.revision}`} />
                  ) : null}
                </Stack>
                <Typography variant="body2" sx={{ fontFamily: 'var(--font-mono)' }}>
                  {document.documentNumber} · r{document.revision}
                </Typography>
                <Typography variant="caption" color="text.secondary" component="div">
                  Dibuat {new Date(document.createdAt).toLocaleString('id-ID')}
                  {document.readyAt
                    ? ` · siap ${new Date(document.readyAt).toLocaleString('id-ID')}`
                    : ''}
                  {document.status === 'READY'
                    ? ` · kode verifikasi ${document.verificationCode}`
                    : ''}
                </Typography>
                {document.revisionReason ? (
                  <Typography variant="caption" color="text.secondary" component="div">
                    Alasan revisi: {document.revisionReason}
                  </Typography>
                ) : null}
                {document.status === 'FAILED' && document.errorMessage ? (
                  <Typography variant="caption" color="error" component="div">
                    Gagal render: {document.errorMessage}
                  </Typography>
                ) : null}
                {document.status === 'PENDING' ? (
                  <Typography variant="caption" color="text.secondary" component="div">
                    Menunggu worker merender PDF dari snapshot.
                  </Typography>
                ) : null}
              </Box>
              <Stack direction={{ xs: 'row', sm: 'column' }} spacing={1} sx={{ flexShrink: 0 }}>
                {document.status === 'READY' ? (
                  <>
                    <Button
                      component="a"
                      href={apiUrl(document.downloadUrl)}
                      variant="contained"
                      size="small"
                    >
                      Unduh PDF
                    </Button>
                    <Button
                      component="a"
                      href={document.verifyUrl}
                      target="_blank"
                      rel="noreferrer"
                      variant="outlined"
                      size="small"
                    >
                      Halaman verifikasi
                    </Button>
                  </>
                ) : (
                  <Button variant="outlined" size="small" disabled>
                    {document.status === 'PENDING' ? 'Menunggu render' : 'Tidak tersedia'}
                  </Button>
                )}
              </Stack>
            </Stack>
          </Box>
        ))}
      </Stack>
    </Paper>
  );
}
