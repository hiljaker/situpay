'use client';

import { useState, type FormEvent } from 'react';
import Link from 'next/link';
import { useParams } from 'next/navigation';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Alert,
  Box,
  Button,
  MenuItem,
  Paper,
  Stack,
  Table,
  TableBody,
  TableCell,
  TableContainer,
  TableHead,
  TableRow,
  TextField,
  Typography,
} from '@mui/material';
import { ApiClientError, apiFetch, apiUpload } from '@/lib/api';
import { formatRupiah } from '@/lib/format';

interface MeResponse {
  user: { id: string; email: string; name: string };
  activeOrganization: { id: string; name: string; type: string; roles: string[] } | null;
}

interface ContractResponse {
  id: string;
  number: string;
  title: string;
  status: string;
  baselineContractSum: number;
}

interface ImportPreview {
  importId: string;
  fileName: string;
  fileHash: string;
  locale: 'id' | 'en';
  totalRows: number;
  validRows: number;
  errorRows: number;
  totalAmount: number;
  rows: {
    rowNumber: number;
    code: string;
    description: string;
    measurementMode: string;
    amount: number;
  }[];
  errors: { rowNumber: number; field?: string; code: string; message: string }[];
  expiresAt: string;
}

export default function SovImportPage() {
  const params = useParams<{ contractId: string }>();
  const contractId = Array.isArray(params.contractId)
    ? (params.contractId[0] ?? '')
    : params.contractId;
  const queryClient = useQueryClient();
  const [file, setFile] = useState<File | null>(null);
  const [locale, setLocale] = useState<'id' | 'en'>('id');
  const [preview, setPreview] = useState<ImportPreview | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [successMessage, setSuccessMessage] = useState<string | null>(null);

  const meQuery = useQuery({
    queryKey: ['me'],
    queryFn: () => apiFetch<MeResponse>('/api/v1/auth/me'),
    retry: false,
  });
  const contractQuery = useQuery({
    queryKey: ['contract', contractId],
    queryFn: () => apiFetch<ContractResponse>(`/api/v1/contracts/${contractId}`),
    enabled: contractId.length > 0 && meQuery.isSuccess,
    retry: false,
  });

  const uploadMutation = useMutation({
    mutationFn: async () => {
      if (!file) {
        throw new ApiClientError(
          400,
          'VALIDATION_ERROR',
          'Pilih file CSV atau XLSX terlebih dahulu.',
        );
      }
      const formData = new FormData();
      formData.append('file', file);
      formData.append('locale', locale);
      return apiUpload<ImportPreview>(`/api/v1/contracts/${contractId}/draft/sov-import`, formData);
    },
    onSuccess: (result) => {
      setErrorMessage(null);
      setSuccessMessage(null);
      setPreview(result);
    },
    onError: (error) => {
      setPreview(null);
      setErrorMessage(
        error instanceof ApiClientError ? error.message : 'File tidak dapat diproses.',
      );
    },
  });

  const commitMutation = useMutation({
    mutationFn: async () => {
      if (!preview) {
        throw new ApiClientError(400, 'VALIDATION_ERROR', 'Belum ada preview untuk di-commit.');
      }
      return apiFetch<{ importId: string; imported: number; totalAmount: number }>(
        `/api/v1/contracts/${contractId}/draft/sov-import/${preview.importId}/commit`,
        { method: 'POST' },
      );
    },
    onSuccess: async (result) => {
      setErrorMessage(null);
      setPreview(null);
      setFile(null);
      setSuccessMessage(
        `${result.imported} item SOV diimpor (total ${formatRupiah(result.totalAmount)}).`,
      );
      await queryClient.invalidateQueries({ queryKey: ['sov-draft', contractId] });
    },
    onError: (error) => {
      setErrorMessage(
        error instanceof ApiClientError ? error.message : 'Impor tidak dapat di-commit.',
      );
    },
  });

  const handleSubmit = (event: FormEvent) => {
    event.preventDefault();
    setErrorMessage(null);
    uploadMutation.mutate();
  };

  if (meQuery.isLoading) {
    return (
      <Box sx={{ maxWidth: 1000, mx: 'auto', px: 2, py: 5 }}>
        <Typography color="text.secondary">Memuat…</Typography>
      </Box>
    );
  }

  if (meQuery.isError) {
    return (
      <Box sx={{ maxWidth: 560, mx: 'auto', px: 2, py: 6 }}>
        <Alert severity="info" sx={{ mb: 2 }}>
          Masuk dulu untuk mengimpor SOV.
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
      </Box>
    );
  }

  const contract = contractQuery.data;
  if (!contract) {
    return null;
  }

  if (contract.status !== 'DRAFT') {
    return (
      <Box sx={{ maxWidth: 720, mx: 'auto', px: 2, py: 6 }}>
        <Alert severity="info">
          Impor SOV hanya tersedia saat kontrak masih draft. Status saat ini: {contract.status}.
        </Alert>
      </Box>
    );
  }

  return (
    <Box sx={{ maxWidth: 1000, mx: 'auto', px: 2, py: { xs: 4, md: 5 } }}>
      <Typography
        sx={{
          fontFamily: 'var(--font-mono)',
          fontSize: '0.75rem',
          letterSpacing: '0.08em',
          color: 'secondary.main',
          mb: 1,
        }}
      >
        IMPOR SOV CSV / XLSX
      </Typography>
      <Typography variant="h2" component="h1" sx={{ mb: 0.5 }}>
        {contract.number} — {contract.title}
      </Typography>
      <Typography color="text.secondary" sx={{ mb: 3 }}>
        Unggah file, periksa preview, lalu commit. Preview tidak mengubah SOV sampai Anda menekan
        Commit. Maksimum 5 MB / 5.000 baris.
      </Typography>

      <Paper sx={{ p: 2.5, mb: 3 }}>
        <Box component="form" onSubmit={handleSubmit} noValidate>
          <Stack spacing={2}>
            {errorMessage ? <Alert severity="error">{errorMessage}</Alert> : null}
            {successMessage ? (
              <Alert severity="success">
                {successMessage}{' '}
                <Link href={`/contracts/${contractId}/sov`} style={{ fontWeight: 600 }}>
                  Kembali ke editor SOV
                </Link>
              </Alert>
            ) : null}
            <Stack
              direction={{ xs: 'column', sm: 'row' }}
              spacing={2}
              sx={{ alignItems: { sm: 'center' } }}
            >
              <Button variant="outlined" component="label">
                Pilih file CSV/XLSX
                <input
                  type="file"
                  hidden
                  accept=".csv,.xlsx,text/csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
                  onChange={(event) => {
                    setFile(event.target.files?.[0] ?? null);
                    setPreview(null);
                    setErrorMessage(null);
                  }}
                />
              </Button>
              <Typography variant="body2" color="text.secondary">
                {file
                  ? `${file.name} (${Math.ceil(file.size / 1024)} KB)`
                  : 'Belum ada file dipilih'}
              </Typography>
              <TextField
                select
                label="Format angka"
                value={locale}
                onChange={(event) => setLocale(event.target.value as 'id' | 'en')}
                sx={{ minWidth: 220 }}
              >
                <MenuItem value="id">Indonesia (1.234,56)</MenuItem>
                <MenuItem value="en">Internasional (1,234.56)</MenuItem>
              </TextField>
              <Button
                type="submit"
                variant="contained"
                disabled={!file || uploadMutation.isPending}
              >
                {uploadMutation.isPending ? 'Mengunggah…' : 'Unggah & preview'}
              </Button>
            </Stack>
            <Typography variant="body2" color="text.secondary">
              Kolom wajib: <code>code</code>, <code>description</code>,{' '}
              <code>measurement_mode</code>. Kolom lain: <code>unit</code>, <code>quantity</code>,{' '}
              <code>unit_rate</code>, <code>amount</code>, <code>category</code>,{' '}
              <code>sort_order</code>.
            </Typography>
          </Stack>
        </Box>
      </Paper>

      {preview ? (
        <Paper sx={{ p: 2.5 }}>
          <Stack
            direction={{ xs: 'column', sm: 'row' }}
            spacing={2}
            sx={{ mb: 2, justifyContent: 'space-between', alignItems: { sm: 'center' } }}
          >
            <Box>
              <Typography variant="h3" component="h2">
                Preview: {preview.fileName}
              </Typography>
              <Typography variant="body2" color="text.secondary">
                {preview.validRows} baris valid · {preview.errorRows} baris error · total{' '}
                {formatRupiah(preview.totalAmount)}
              </Typography>
            </Box>
            <Button
              variant="contained"
              disabled={
                preview.errorRows > 0 || preview.validRows === 0 || commitMutation.isPending
              }
              onClick={() => commitMutation.mutate()}
            >
              {commitMutation.isPending ? 'Mengimpor…' : `Commit ${preview.validRows} item`}
            </Button>
          </Stack>

          {preview.errorRows > 0 ? (
            <Alert severity="error" sx={{ mb: 2 }}>
              Perbaiki {preview.errorRows} baris error di file Anda, lalu unggah ulang. Commit
              diblokir sampai tidak ada error.
            </Alert>
          ) : null}

          {preview.errors.length > 0 ? (
            <TableContainer sx={{ mb: 2 }}>
              <Table size="small" aria-label="Error impor SOV">
                <TableHead>
                  <TableRow>
                    <TableCell>Baris</TableCell>
                    <TableCell>Field</TableCell>
                    <TableCell>Pesan</TableCell>
                  </TableRow>
                </TableHead>
                <TableBody>
                  {preview.errors.map((issue, index) => (
                    <TableRow key={`${issue.rowNumber}-${issue.field ?? 'row'}-${index}`}>
                      <TableCell>{issue.rowNumber}</TableCell>
                      <TableCell>{issue.field ?? '—'}</TableCell>
                      <TableCell>{issue.message}</TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </TableContainer>
          ) : null}

          <TableContainer>
            <Table size="small" aria-label="Preview baris SOV valid">
              <TableHead>
                <TableRow>
                  <TableCell>Baris</TableCell>
                  <TableCell>Kode</TableCell>
                  <TableCell>Uraian</TableCell>
                  <TableCell>Mode</TableCell>
                  <TableCell align="right">Amount</TableCell>
                </TableRow>
              </TableHead>
              <TableBody>
                {preview.rows.slice(0, 50).map((row) => (
                  <TableRow key={row.rowNumber}>
                    <TableCell>{row.rowNumber}</TableCell>
                    <TableCell sx={{ fontFamily: 'var(--font-mono)' }}>{row.code}</TableCell>
                    <TableCell>{row.description}</TableCell>
                    <TableCell>{row.measurementMode}</TableCell>
                    <TableCell align="right" sx={{ fontFamily: 'var(--font-mono)' }}>
                      {formatRupiah(row.amount)}
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </TableContainer>
          {preview.rows.length > 50 ? (
            <Typography variant="body2" color="text.secondary" sx={{ mt: 1 }}>
              Menampilkan 50 baris pertama dari {preview.rows.length} baris valid.
            </Typography>
          ) : null}
        </Paper>
      ) : null}
    </Box>
  );
}
