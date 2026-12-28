'use client';

import { useState, type FormEvent } from 'react';
import Link from 'next/link';
import { useParams } from 'next/navigation';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Alert,
  Box,
  Button,
  Chip,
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
import { ApiClientError, apiFetch } from '@/lib/api';
import { formatBasisPoints, formatRupiah } from '@/lib/format';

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

interface SovItem {
  id: string;
  code: string;
  description: string;
  category: string | null;
  measurementMode: 'QUANTITY' | 'WEIGHT';
  unit: string | null;
  quantity: string | null;
  unitRate: string | null;
  amount: number;
  weightBp: number;
}

interface SovDraft {
  contractId: string;
  baselineContractSum: number;
  totalAmount: number;
  difference: number;
  itemCount: number;
  items: SovItem[];
}

interface FormState {
  code: string;
  description: string;
  category: string;
  measurementMode: 'QUANTITY' | 'WEIGHT';
  unit: string;
  quantity: string;
  unitRate: string;
  amount: string;
}

const emptyForm: FormState = {
  code: '',
  description: '',
  category: '',
  measurementMode: 'QUANTITY',
  unit: '',
  quantity: '',
  unitRate: '',
  amount: '',
};

export default function SovEditorPage() {
  const params = useParams<{ contractId: string }>();
  const contractId = Array.isArray(params.contractId)
    ? (params.contractId[0] ?? '')
    : params.contractId;
  const queryClient = useQueryClient();
  const [form, setForm] = useState<FormState>(emptyForm);
  const [editingItem, setEditingItem] = useState<SovItem | null>(null);
  const [formError, setFormError] = useState<string | null>(null);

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
  const isDraft = contractQuery.data?.status === 'DRAFT';
  const draftQuery = useQuery({
    queryKey: ['sov-draft', contractId],
    queryFn: () => apiFetch<SovDraft>(`/api/v1/contracts/${contractId}/draft/sov-items`),
    enabled: isDraft,
    retry: false,
  });

  const saveItem = useMutation({
    mutationFn: async () => {
      setFormError(null);
      const amountValue = form.amount.trim();
      const payload: Record<string, unknown> = {
        code: form.code.trim(),
        description: form.description.trim(),
        measurementMode: form.measurementMode,
        ...(form.category.trim() ? { category: form.category.trim() } : {}),
        ...(form.unit.trim() ? { unit: form.unit.trim() } : {}),
      };
      if (form.measurementMode === 'QUANTITY') {
        payload.quantity = form.quantity.trim();
        payload.unitRate = form.unitRate.trim();
      } else if (amountValue.length > 0) {
        payload.amount = Number.parseInt(amountValue, 10);
      }
      if (editingItem) {
        return apiFetch<SovItem>(
          `/api/v1/contracts/${contractId}/draft/sov-items/${editingItem.id}`,
          {
            method: 'PATCH',
            body: payload,
          },
        );
      }
      return apiFetch<SovItem>(`/api/v1/contracts/${contractId}/draft/sov-items`, {
        method: 'POST',
        body: payload,
      });
    },
    onSuccess: async () => {
      setForm(emptyForm);
      setEditingItem(null);
      await queryClient.invalidateQueries({ queryKey: ['sov-draft', contractId] });
    },
    onError: (error) => {
      setFormError(
        error instanceof ApiClientError ? error.message : 'Item SOV tidak dapat disimpan.',
      );
    },
  });

  const deleteItem = useMutation({
    mutationFn: (itemId: string) =>
      apiFetch<void>(`/api/v1/contracts/${contractId}/draft/sov-items/${itemId}`, {
        method: 'DELETE',
      }),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: ['sov-draft', contractId] });
    },
    onError: (error) => {
      setFormError(
        error instanceof ApiClientError ? error.message : 'Item SOV tidak dapat dihapus.',
      );
    },
  });

  const handleSubmit = (event: FormEvent) => {
    event.preventDefault();
    saveItem.mutate();
  };

  if (meQuery.isLoading) {
    return (
      <Box sx={{ maxWidth: 1120, mx: 'auto', px: 2, py: 5 }}>
        <Typography color="text.secondary">Memuat…</Typography>
      </Box>
    );
  }

  if (meQuery.isError) {
    return (
      <Box sx={{ maxWidth: 560, mx: 'auto', px: 2, py: 6 }}>
        <Alert severity="info" sx={{ mb: 2 }}>
          Masuk dulu untuk mengedit SOV kontrak.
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

  if (!isDraft) {
    return (
      <Box sx={{ maxWidth: 720, mx: 'auto', px: 2, py: 6 }}>
        <Typography variant="h2" component="h1" sx={{ mb: 1 }}>
          {contract.number}
        </Typography>
        <Alert severity="info" sx={{ mb: 2 }}>
          Kontrak sudah berstatus {contract.status}. SOV hanya dapat diubah saat kontrak masih
          draft.
        </Alert>
        <Button component={Link} href={`/contracts/${contractId}`} variant="outlined">
          Lihat kontrak & versi
        </Button>
      </Box>
    );
  }

  const draft = draftQuery.data;

  return (
    <Box sx={{ maxWidth: 1180, mx: 'auto', px: 2, py: { xs: 4, md: 5 } }}>
      <Typography
        sx={{
          fontFamily: 'var(--font-mono)',
          fontSize: '0.75rem',
          letterSpacing: '0.08em',
          color: 'secondary.main',
          mb: 1,
        }}
      >
        SOV / BOQ DRAFT
      </Typography>
      <Typography variant="h2" component="h1" sx={{ mb: 0.5 }}>
        {contract.number} — {contract.title}
      </Typography>
      <Typography color="text.secondary" sx={{ mb: 2 }}>
        Tambahkan item pekerjaan sampai total SOV sama dengan nilai kontrak{' '}
        {formatRupiah(contract.baselineContractSum)}.
      </Typography>
      <Stack direction="row" spacing={1} sx={{ mb: 3 }}>
        <Button
          component={Link}
          href={`/contracts/${contractId}/sov/import`}
          variant="outlined"
          size="small"
        >
          Impor CSV/XLSX
        </Button>
        <Button
          component={Link}
          href={`/contracts/${contractId}/policy`}
          variant="outlined"
          size="small"
        >
          Kebijakan kontrak
        </Button>
        <Button
          component={Link}
          href={`/contracts/${contractId}/change-orders`}
          variant="outlined"
          size="small"
        >
          Addendum
        </Button>
        <Button component={Link} href={`/contracts/${contractId}`} variant="outlined" size="small">
          Kontrak & versi
        </Button>
      </Stack>

      {draft ? (
        <Paper sx={{ p: 2.5, mb: 3 }}>
          <Stack
            direction={{ xs: 'column', sm: 'row' }}
            spacing={2}
            sx={{ justifyContent: 'space-between' }}
          >
            <Box>
              <Typography variant="body2" color="text.secondary">
                Nilai kontrak
              </Typography>
              <Typography sx={{ fontFamily: 'var(--font-mono)', fontSize: '1.1rem' }}>
                {formatRupiah(draft.baselineContractSum)}
              </Typography>
            </Box>
            <Box>
              <Typography variant="body2" color="text.secondary">
                Total SOV ({draft.itemCount} item)
              </Typography>
              <Typography sx={{ fontFamily: 'var(--font-mono)', fontSize: '1.1rem' }}>
                {formatRupiah(draft.totalAmount)}
              </Typography>
            </Box>
            <Box>
              <Typography variant="body2" color="text.secondary">
                Selisih
              </Typography>
              <Stack direction="row" spacing={1} sx={{ alignItems: 'center' }}>
                <Typography sx={{ fontFamily: 'var(--font-mono)', fontSize: '1.1rem' }}>
                  {formatRupiah(draft.difference)}
                </Typography>
                <Chip
                  size="small"
                  label={draft.difference === 0 ? 'Cocok' : 'Belum cocok'}
                  color={draft.difference === 0 ? 'success' : 'warning'}
                  variant="outlined"
                />
              </Stack>
            </Box>
          </Stack>
        </Paper>
      ) : null}

      <Paper sx={{ mb: 3 }}>
        <TableContainer>
          <Table size="small" aria-label="Item SOV draft">
            <TableHead>
              <TableRow>
                <TableCell>Kode</TableCell>
                <TableCell>Uraian</TableCell>
                <TableCell>Mode</TableCell>
                <TableCell align="right">Volume / Amount</TableCell>
                <TableCell align="right">Harga satuan</TableCell>
                <TableCell align="right">Amount</TableCell>
                <TableCell align="right">Bobot</TableCell>
                <TableCell align="right">Aksi</TableCell>
              </TableRow>
            </TableHead>
            <TableBody>
              {(draft?.items ?? []).map((item) => (
                <TableRow key={item.id}>
                  <TableCell sx={{ fontFamily: 'var(--font-mono)' }}>{item.code}</TableCell>
                  <TableCell>{item.description}</TableCell>
                  <TableCell>{item.measurementMode}</TableCell>
                  <TableCell align="right" sx={{ fontFamily: 'var(--font-mono)' }}>
                    {item.measurementMode === 'QUANTITY'
                      ? `${item.quantity ?? ''} ${item.unit ?? ''}`
                      : 'lump sum'}
                  </TableCell>
                  <TableCell align="right" sx={{ fontFamily: 'var(--font-mono)' }}>
                    {item.unitRate ? formatRupiah(Number(item.unitRate)) : '—'}
                  </TableCell>
                  <TableCell align="right" sx={{ fontFamily: 'var(--font-mono)' }}>
                    {formatRupiah(item.amount)}
                  </TableCell>
                  <TableCell align="right" sx={{ fontFamily: 'var(--font-mono)' }}>
                    {formatBasisPoints(item.weightBp)}
                  </TableCell>
                  <TableCell align="right">
                    <Stack direction="row" spacing={1} sx={{ justifyContent: 'flex-end' }}>
                      <Button
                        size="small"
                        onClick={() => {
                          setEditingItem(item);
                          setForm({
                            code: item.code,
                            description: item.description,
                            category: item.category ?? '',
                            measurementMode: item.measurementMode,
                            unit: item.unit ?? '',
                            quantity: item.quantity ?? '',
                            unitRate: item.unitRate ?? '',
                            amount: item.measurementMode === 'WEIGHT' ? String(item.amount) : '',
                          });
                          setFormError(null);
                        }}
                      >
                        Ubah
                      </Button>
                      <Button
                        size="small"
                        color="secondary"
                        onClick={() => {
                          if (window.confirm(`Hapus item ${item.code}?`)) {
                            deleteItem.mutate(item.id);
                          }
                        }}
                      >
                        Hapus
                      </Button>
                    </Stack>
                  </TableCell>
                </TableRow>
              ))}
              {draft && draft.items.length === 0 ? (
                <TableRow>
                  <TableCell colSpan={8}>
                    <Typography color="text.secondary">
                      Belum ada item SOV. Tambahkan item pertama di formulir bawah.
                    </Typography>
                  </TableCell>
                </TableRow>
              ) : null}
              {draftQuery.isError ? (
                <TableRow>
                  <TableCell colSpan={8}>
                    <Alert severity="error">
                      {draftQuery.error instanceof ApiClientError
                        ? draftQuery.error.message
                        : 'Draft SOV tidak dapat dimuat.'}
                    </Alert>
                  </TableCell>
                </TableRow>
              ) : null}
            </TableBody>
          </Table>
        </TableContainer>
      </Paper>

      <Paper sx={{ p: 2.5 }}>
        <Typography variant="h3" component="h2" sx={{ mb: 2 }}>
          {editingItem ? `Ubah item ${editingItem.code}` : 'Tambah item SOV'}
        </Typography>
        <Box component="form" onSubmit={handleSubmit} noValidate>
          <Stack spacing={2}>
            {formError ? <Alert severity="error">{formError}</Alert> : null}
            <Stack direction={{ xs: 'column', sm: 'row' }} spacing={2}>
              <TextField
                label="Kode"
                value={form.code}
                onChange={(event) => setForm({ ...form, code: event.target.value })}
                required
                fullWidth
              />
              <TextField
                label="Uraian pekerjaan"
                value={form.description}
                onChange={(event) => setForm({ ...form, description: event.target.value })}
                required
                fullWidth
              />
              <TextField
                select
                label="Mode pengukuran"
                value={form.measurementMode}
                onChange={(event) =>
                  setForm({
                    ...form,
                    measurementMode: event.target.value as FormState['measurementMode'],
                  })
                }
                fullWidth
              >
                <MenuItem value="QUANTITY">Harga satuan (QUANTITY)</MenuItem>
                <MenuItem value="WEIGHT">Lump sum berbobot (WEIGHT)</MenuItem>
              </TextField>
            </Stack>
            <Stack direction={{ xs: 'column', sm: 'row' }} spacing={2}>
              <TextField
                label="Kategori (opsional)"
                value={form.category}
                onChange={(event) => setForm({ ...form, category: event.target.value })}
                fullWidth
              />
              {form.measurementMode === 'QUANTITY' ? (
                <>
                  <TextField
                    label="Satuan"
                    value={form.unit}
                    onChange={(event) => setForm({ ...form, unit: event.target.value })}
                    fullWidth
                  />
                  <TextField
                    label="Volume kumulatif"
                    value={form.quantity}
                    onChange={(event) => setForm({ ...form, quantity: event.target.value })}
                    helperText="Desimal maksimal 4 angka"
                    required
                    fullWidth
                  />
                  <TextField
                    label="Harga satuan"
                    value={form.unitRate}
                    onChange={(event) => setForm({ ...form, unitRate: event.target.value })}
                    helperText="Desimal maksimal 2 angka"
                    required
                    fullWidth
                  />
                </>
              ) : (
                <>
                  <TextField
                    label="Satuan (opsional)"
                    value={form.unit}
                    onChange={(event) => setForm({ ...form, unit: event.target.value })}
                    fullWidth
                  />
                  <TextField
                    label="Amount (rupiah, boleh negatif)"
                    value={form.amount}
                    onChange={(event) => setForm({ ...form, amount: event.target.value })}
                    helperText="Nilai lump sum; negatif untuk baris kurang"
                    required
                    fullWidth
                  />
                </>
              )}
            </Stack>
            <Stack direction="row" spacing={1.5}>
              <Button type="submit" variant="contained" disabled={saveItem.isPending}>
                {saveItem.isPending
                  ? 'Menyimpan…'
                  : editingItem
                    ? 'Simpan perubahan'
                    : 'Tambah item'}
              </Button>
              {editingItem ? (
                <Button
                  variant="outlined"
                  onClick={() => {
                    setEditingItem(null);
                    setForm(emptyForm);
                    setFormError(null);
                  }}
                >
                  Batal ubah
                </Button>
              ) : null}
            </Stack>
          </Stack>
        </Box>
      </Paper>
    </Box>
  );
}
