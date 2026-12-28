'use client';

import { useState } from 'react';
import Link from 'next/link';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Alert,
  Box,
  Button,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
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
import { PolicyFormFields } from '@/components/policy-form';
import { ApiClientError, apiFetch } from '@/lib/api';
import {
  BUILTIN_PRESET_CODES,
  PRESET_LABELS,
  formStateToPolicy,
  formatPolicyDetail,
  policyToFormState,
  type BuiltinPresetCode,
  type PolicyFormState,
  type PolicyPreset,
} from '@/lib/policy';

interface MeResponse {
  user: { id: string; email: string; name: string };
  activeOrganization: { id: string; name: string; type: string; roles: string[] } | null;
}

interface EditorState {
  mode: 'create' | 'edit';
  presetId: string | null;
  code: string;
  name: string;
  basePresetCode: BuiltinPresetCode;
  form: PolicyFormState;
}

function detailsFromError(error: unknown): string[] {
  if (!(error instanceof ApiClientError) || !Array.isArray(error.details)) {
    return [];
  }
  return error.details.map((detail) => formatPolicyDetail(detail));
}

export default function PolicyPresetsPage() {
  const queryClient = useQueryClient();
  const [editor, setEditor] = useState<EditorState | null>(null);
  const [editorErrors, setEditorErrors] = useState<string[]>([]);
  const [editorApiError, setEditorApiError] = useState<{
    message: string;
    details: string[];
  } | null>(null);
  const [actionMessage, setActionMessage] = useState<string | null>(null);

  const meQuery = useQuery({
    queryKey: ['me'],
    queryFn: () => apiFetch<MeResponse>('/api/v1/auth/me'),
    retry: false,
  });
  const presetsQuery = useQuery({
    queryKey: ['policy-presets'],
    queryFn: () => apiFetch<PolicyPreset[]>('/api/v1/policy-presets'),
    enabled: meQuery.isSuccess,
    retry: false,
  });

  const saveMutation = useMutation({
    mutationFn: (current: EditorState) => {
      const converted = formStateToPolicy(current.form);
      if (!converted.ok) {
        return Promise.reject(new Error(converted.errors.join('\n')));
      }
      if (current.mode === 'create') {
        return apiFetch<PolicyPreset>('/api/v1/policy-presets', {
          method: 'POST',
          body: {
            code: current.code.trim().toUpperCase(),
            name: current.name.trim(),
            basePresetCode: current.basePresetCode,
            policy: converted.policy,
          },
        });
      }
      return apiFetch<PolicyPreset>(`/api/v1/policy-presets/${current.presetId ?? ''}`, {
        method: 'PATCH',
        body: { name: current.name.trim(), policy: converted.policy },
      });
    },
    onSuccess: async (saved) => {
      setEditor(null);
      setEditorErrors([]);
      setEditorApiError(null);
      setActionMessage(
        editor?.mode === 'create'
          ? `Preset ${saved.name} dibuat.`
          : `Preset ${saved.name} diperbarui.`,
      );
      await queryClient.invalidateQueries({ queryKey: ['policy-presets'] });
    },
    onError: (error) => {
      if (error instanceof ApiClientError) {
        setEditorApiError({
          message: error.message,
          details: detailsFromError(error),
        });
      } else {
        setEditorErrors(error.message.split('\n').filter((line) => line.length > 0));
      }
    },
  });

  const deleteMutation = useMutation({
    mutationFn: (presetId: string) =>
      apiFetch<void>(`/api/v1/policy-presets/${presetId}`, { method: 'DELETE' }),
    onSuccess: async () => {
      setActionMessage('Preset custom dihapus.');
      await queryClient.invalidateQueries({ queryKey: ['policy-presets'] });
    },
    onError: (error) => {
      setActionMessage(error instanceof ApiClientError ? error.message : 'Preset gagal dihapus.');
    },
  });

  if (meQuery.isLoading) {
    return (
      <Box sx={{ maxWidth: 1040, mx: 'auto', px: 2, py: 5 }}>
        <Typography color="text.secondary">Memuat…</Typography>
      </Box>
    );
  }

  if (meQuery.isError) {
    return (
      <Box sx={{ maxWidth: 560, mx: 'auto', px: 2, py: 6 }}>
        <Alert severity="info" sx={{ mb: 2 }}>
          Masuk dulu untuk melihat preset kebijakan.
        </Alert>
        <Button component={Link} href="/login" variant="contained">
          Masuk
        </Button>
      </Box>
    );
  }

  const presets = presetsQuery.data ?? [];
  const isAdmin = meQuery.data?.activeOrganization?.roles.includes('CONTRACTOR_ADMIN') === true;

  function openCreate() {
    const base = presets.find((preset) => preset.code === 'PRIVATE_DEFAULT');
    const basePreset: BuiltinPresetCode = 'PRIVATE_DEFAULT';
    const form = base ? policyToFormState(base.policy) : null;
    if (!form) {
      return;
    }
    setEditorErrors([]);
    setEditorApiError(null);
    setEditor({
      mode: 'create',
      presetId: null,
      code: '',
      name: '',
      basePresetCode: basePreset,
      form,
    });
  }

  function openEdit(preset: PolicyPreset) {
    setEditorErrors([]);
    setEditorApiError(null);
    setEditor({
      mode: 'edit',
      presetId: preset.id,
      code: preset.code,
      name: preset.name,
      basePresetCode: preset.basePresetCode,
      form: policyToFormState(preset.policy),
    });
  }

  function handleBaseChange(base: BuiltinPresetCode) {
    if (!editor) {
      return;
    }
    const builtin = presets.find((preset) => preset.isBuiltin && preset.code === base);
    if (!builtin) {
      return;
    }
    setEditor({
      ...editor,
      basePresetCode: base,
      form: policyToFormState(builtin.policy),
    });
  }

  function handleDelete(preset: PolicyPreset) {
    if (!window.confirm(`Hapus preset custom "${preset.name}" (${preset.code})?`)) {
      return;
    }
    deleteMutation.mutate(preset.id);
  }

  return (
    <Box sx={{ maxWidth: 1040, mx: 'auto', px: 2, py: { xs: 4, md: 5 } }}>
      <Typography
        sx={{
          fontFamily: 'var(--font-mono)',
          fontSize: '0.75rem',
          letterSpacing: '0.08em',
          color: 'secondary.main',
          mb: 1,
        }}
      >
        PRESET KEBIJAKAN
      </Typography>
      <Typography variant="h2" component="h1" sx={{ mb: 0.5 }}>
        Preset kebijakan kontrak
      </Typography>
      <Typography color="text.secondary" sx={{ mb: 3 }}>
        Preset adalah templat nilai awal saat membuat atau mengubah kebijakan kontrak draft.
        Mengubah preset tidak mengubah snapshot kontrak yang sudah ada.
      </Typography>

      <Stack spacing={2}>
        {actionMessage ? <Alert severity="info">{actionMessage}</Alert> : null}
        {presetsQuery.isError ? (
          <Alert severity="error">
            {presetsQuery.error instanceof ApiClientError
              ? presetsQuery.error.message
              : 'Preset kebijakan tidak dapat dimuat.'}
          </Alert>
        ) : null}

        {isAdmin ? (
          <Stack direction="row" sx={{ justifyContent: 'flex-end' }}>
            <Button variant="contained" onClick={openCreate} disabled={presets.length === 0}>
              Buat preset custom
            </Button>
          </Stack>
        ) : (
          <Alert severity="info" variant="outlined">
            Hanya Contractor Admin yang dapat membuat atau mengubah preset custom.
          </Alert>
        )}

        <TableContainer component={Paper}>
          <Table size="small" aria-label="Daftar preset kebijakan">
            <TableHead>
              <TableRow>
                <TableCell>Nama</TableCell>
                <TableCell>Kode</TableCell>
                <TableCell>Basis preset</TableCell>
                <TableCell>Tipe</TableCell>
                <TableCell align="right">Aksi</TableCell>
              </TableRow>
            </TableHead>
            <TableBody>
              {presets.map((preset) => (
                <TableRow key={preset.id}>
                  <TableCell>{preset.name}</TableCell>
                  <TableCell sx={{ fontFamily: 'var(--font-mono)', fontSize: '0.8125rem' }}>
                    {preset.code}
                  </TableCell>
                  <TableCell>{PRESET_LABELS[preset.basePresetCode]}</TableCell>
                  <TableCell>{preset.isBuiltin ? 'Bawaan' : 'Custom'}</TableCell>
                  <TableCell align="right">
                    {preset.isBuiltin ? (
                      <Typography variant="body2" color="text.secondary">
                        Tidak dapat diubah
                      </Typography>
                    ) : isAdmin ? (
                      <Stack direction="row" spacing={1} sx={{ justifyContent: 'flex-end' }}>
                        <Button size="small" onClick={() => openEdit(preset)}>
                          Ubah
                        </Button>
                        <Button
                          size="small"
                          color="error"
                          onClick={() => handleDelete(preset)}
                          disabled={deleteMutation.isPending}
                        >
                          Hapus
                        </Button>
                      </Stack>
                    ) : (
                      <Typography variant="body2" color="text.secondary">
                        Custom
                      </Typography>
                    )}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </TableContainer>
      </Stack>

      <Dialog
        open={editor !== null}
        onClose={() => {
          if (!saveMutation.isPending) {
            setEditor(null);
          }
        }}
        maxWidth="md"
        fullWidth
      >
        {editor ? (
          <>
            <DialogTitle>
              {editor.mode === 'create' ? 'Buat preset custom' : `Ubah preset ${editor.code}`}
            </DialogTitle>
            <DialogContent dividers>
              <Stack spacing={2}>
                {editorErrors.length > 0 ? (
                  <Alert severity="error">
                    <Box component="ul" sx={{ m: 0, pl: 2.5 }}>
                      {editorErrors.map((message) => (
                        <li key={message}>{message}</li>
                      ))}
                    </Box>
                  </Alert>
                ) : null}
                {editorApiError ? (
                  <Alert severity="error">
                    {editorApiError.message}
                    {editorApiError.details.length > 0 ? (
                      <Box component="ul" sx={{ m: 0, mt: 0.5, pl: 2.5 }}>
                        {editorApiError.details.map((detail, index) => (
                          <li key={`${detail}-${index}`}>{detail}</li>
                        ))}
                      </Box>
                    ) : null}
                  </Alert>
                ) : null}
                <Box
                  sx={{
                    display: 'grid',
                    gridTemplateColumns: { xs: '1fr', sm: '1fr 1fr 1fr' },
                    gap: 2,
                    pt: 1,
                  }}
                >
                  <TextField
                    label="Kode preset"
                    value={editor.code}
                    onChange={(event) =>
                      setEditor({ ...editor, code: event.target.value.toUpperCase() })
                    }
                    disabled={editor.mode === 'edit'}
                    helperText="Huruf besar, angka, underscore. Contoh: SWASTA_TERMIN_45."
                    fullWidth
                  />
                  <TextField
                    label="Nama preset"
                    value={editor.name}
                    onChange={(event) => setEditor({ ...editor, name: event.target.value })}
                    fullWidth
                  />
                  <TextField
                    select
                    label="Basis preset"
                    value={editor.basePresetCode}
                    onChange={(event) => handleBaseChange(event.target.value as BuiltinPresetCode)}
                    disabled={editor.mode === 'edit'}
                    helperText="Menentukan aturan validasi yang berlaku."
                    fullWidth
                  >
                    {BUILTIN_PRESET_CODES.map((code) => (
                      <MenuItem key={code} value={code}>
                        {PRESET_LABELS[code]}
                      </MenuItem>
                    ))}
                  </TextField>
                </Box>
                <PolicyFormFields
                  value={editor.form}
                  onChange={(next) => setEditor({ ...editor, form: next })}
                  isGovernment={editor.basePresetCode === 'GOVERNMENT_PERPRE46_2025'}
                />
              </Stack>
            </DialogContent>
            <DialogActions>
              <Button onClick={() => setEditor(null)} disabled={saveMutation.isPending}>
                Batal
              </Button>
              <Button
                variant="contained"
                onClick={() => {
                  setEditorErrors([]);
                  setEditorApiError(null);
                  saveMutation.mutate(editor);
                }}
                disabled={saveMutation.isPending}
              >
                {saveMutation.isPending ? 'Menyimpan…' : 'Simpan preset'}
              </Button>
            </DialogActions>
          </>
        ) : null}
      </Dialog>
    </Box>
  );
}
