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
import { formatBasisPoints } from '@/lib/format';
import { bpToPercentInput, percentInputToBp } from '@/lib/policy';

interface MeResponse {
  user: { id: string; email: string; name: string };
  activeOrganization: { id: string; name: string; type: string; roles: string[] } | null;
}

interface TaxRuleSet {
  id: string;
  code: string;
  name: string;
  effectiveFrom: string;
  effectiveTo: string | null;
  ppnRateBp: number;
  ppnDppFactorNum: number;
  ppnDppFactorDen: number;
  pphRatesBp: {
    SMALL_SBU: number;
    OTHER_SBU: number;
    NO_SBU: number;
    INTEGRATED_SBU: number;
  };
  notes: string | null;
  sourceUrl: string | null;
}

interface RuleSetForm {
  code: string;
  name: string;
  effectiveFrom: string;
  effectiveTo: string;
  ppnRatePercent: string;
  ppnDppFactorNum: string;
  ppnDppFactorDen: string;
  pphSmallPercent: string;
  pphOtherPercent: string;
  pphNoSbuPercent: string;
  pphIntegratedPercent: string;
  notes: string;
  sourceUrl: string;
}

interface EditorState {
  mode: 'create' | 'edit';
  ruleSetId: string | null;
  form: RuleSetForm;
}

const emptyForm: RuleSetForm = {
  code: '',
  name: '',
  effectiveFrom: '',
  effectiveTo: '',
  ppnRatePercent: '12',
  ppnDppFactorNum: '11',
  ppnDppFactorDen: '12',
  pphSmallPercent: '1.75',
  pphOtherPercent: '2.65',
  pphNoSbuPercent: '4',
  pphIntegratedPercent: '2.65',
  notes: '',
  sourceUrl: '',
};

function formFromRuleSet(ruleSet: TaxRuleSet): RuleSetForm {
  return {
    code: ruleSet.code,
    name: ruleSet.name,
    effectiveFrom: ruleSet.effectiveFrom,
    effectiveTo: ruleSet.effectiveTo ?? '',
    ppnRatePercent: bpToPercentInput(ruleSet.ppnRateBp),
    ppnDppFactorNum: String(ruleSet.ppnDppFactorNum),
    ppnDppFactorDen: String(ruleSet.ppnDppFactorDen),
    pphSmallPercent: bpToPercentInput(ruleSet.pphRatesBp.SMALL_SBU),
    pphOtherPercent: bpToPercentInput(ruleSet.pphRatesBp.OTHER_SBU),
    pphNoSbuPercent: bpToPercentInput(ruleSet.pphRatesBp.NO_SBU),
    pphIntegratedPercent: bpToPercentInput(ruleSet.pphRatesBp.INTEGRATED_SBU),
    notes: ruleSet.notes ?? '',
    sourceUrl: ruleSet.sourceUrl ?? '',
  };
}

function describeDetails(details: unknown[] | undefined): string[] {
  if (!details) {
    return [];
  }
  return details.map((detail) => {
    if (typeof detail === 'string') {
      return detail;
    }
    if (detail !== null && typeof detail === 'object') {
      const record = detail as Record<string, unknown>;
      const parts = [
        typeof record.field === 'string' ? record.field : null,
        typeof record.reason === 'string' ? record.reason : null,
        typeof record.conflictingCode === 'string' ? `bentrok ${record.conflictingCode}` : null,
        typeof record.certificateCount === 'number'
          ? `${record.certificateCount} sertifikat`
          : null,
      ].filter((part): part is string => part !== null);
      return parts.length > 0 ? parts.join(' · ') : JSON.stringify(record);
    }
    return String(detail);
  });
}

function parseInteger(value: string): number | null {
  const trimmed = value.trim();
  if (!/^\d+$/.test(trimmed)) {
    return null;
  }
  const parsed = Number(trimmed);
  return Number.isSafeInteger(parsed) ? parsed : null;
}

export default function TaxRuleSetsPage() {
  const queryClient = useQueryClient();
  const [editor, setEditor] = useState<EditorState | null>(null);
  const [editorErrors, setEditorErrors] = useState<string[]>([]);
  const [editorApiError, setEditorApiError] = useState<{
    message: string;
    details: string[];
  } | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const meQuery = useQuery({
    queryKey: ['me'],
    queryFn: () => apiFetch<MeResponse>('/api/v1/auth/me'),
    retry: false,
  });
  const roles = meQuery.data?.activeOrganization?.roles ?? [];
  const canRead = roles.includes('CONTRACTOR_ADMIN') || roles.includes('FINANCE_AR');
  const canWrite = roles.includes('CONTRACTOR_ADMIN');
  const ruleSetsQuery = useQuery({
    queryKey: ['tax-rule-sets'],
    queryFn: () => apiFetch<TaxRuleSet[]>('/api/v1/tax-rule-sets'),
    enabled: meQuery.isSuccess && canRead,
    retry: false,
  });

  const saveMutation = useMutation({
    mutationFn: (current: EditorState) => {
      const form = current.form;
      const errors: string[] = [];
      const ppnRateBp = percentInputToBp(form.ppnRatePercent);
      const pphSmall = percentInputToBp(form.pphSmallPercent);
      const pphOther = percentInputToBp(form.pphOtherPercent);
      const pphNoSbu = percentInputToBp(form.pphNoSbuPercent);
      const pphIntegrated = percentInputToBp(form.pphIntegratedPercent);
      const factorNum = parseInteger(form.ppnDppFactorNum);
      const factorDen = parseInteger(form.ppnDppFactorDen);
      if (form.name.trim().length < 2) {
        errors.push('Nama rule set minimal 2 karakter');
      }
      if (!/^\d{4}-\d{2}-\d{2}$/.test(form.effectiveFrom.trim())) {
        errors.push('Tanggal berlaku harus YYYY-MM-DD');
      }
      if (
        form.effectiveTo.trim().length > 0 &&
        !/^\d{4}-\d{2}-\d{2}$/.test(form.effectiveTo.trim())
      ) {
        errors.push('Tanggal akhir berlaku harus YYYY-MM-DD atau kosong');
      }
      if (ppnRateBp === null || ppnRateBp > 10_000) {
        errors.push('Tarif PPN harus 0–100% dengan maksimal 2 desimal');
      }
      if (factorNum === null || factorDen === null || factorDen === 0) {
        errors.push('Faktor DPP harus bilangan bulat (penyebut > 0)');
      }
      if (pphSmall === null || pphOther === null || pphNoSbu === null || pphIntegrated === null) {
        errors.push('Tarif PPh harus persen 0–100 dengan maksimal 2 desimal');
      }
      if (current.mode === 'create' && !/^[A-Z0-9_]{3,64}$/.test(form.code.trim())) {
        errors.push('Kode harus huruf besar, angka, underscore (3–64 karakter)');
      }
      if (
        errors.length > 0 ||
        ppnRateBp === null ||
        pphSmall === null ||
        pphOther === null ||
        pphNoSbu === null ||
        pphIntegrated === null ||
        factorNum === null ||
        factorDen === null
      ) {
        setEditorErrors(errors);
        setEditorApiError(null);
        return Promise.reject(new Error(errors.join('\n')));
      }
      setEditorErrors([]);
      const body = {
        name: form.name.trim(),
        effectiveFrom: form.effectiveFrom.trim(),
        effectiveTo: form.effectiveTo.trim().length > 0 ? form.effectiveTo.trim() : null,
        ppnRateBp,
        ppnDppFactorNum: factorNum,
        ppnDppFactorDen: factorDen,
        pphRatesBp: {
          SMALL_SBU: pphSmall,
          OTHER_SBU: pphOther,
          NO_SBU: pphNoSbu,
          INTEGRATED_SBU: pphIntegrated,
        },
        notes: form.notes.trim(),
        ...(form.sourceUrl.trim().length > 0 ? { sourceUrl: form.sourceUrl.trim() } : {}),
      };
      if (current.mode === 'create') {
        return apiFetch<TaxRuleSet>('/api/v1/tax-rule-sets', {
          method: 'POST',
          body: { ...body, code: form.code.trim() },
        });
      }
      return apiFetch<TaxRuleSet>(`/api/v1/tax-rule-sets/${current.ruleSetId ?? ''}`, {
        method: 'PATCH',
        body,
      });
    },
    onSuccess: async (saved) => {
      setEditor(null);
      setEditorErrors([]);
      setEditorApiError(null);
      setNotice(`Tax rule set ${saved.code} tersimpan.`);
      await queryClient.invalidateQueries({ queryKey: ['tax-rule-sets'] });
    },
    onError: (error) => {
      if (error instanceof ApiClientError) {
        setEditorApiError({
          message: error.message,
          details: describeDetails(error.details),
        });
      } else {
        setEditorErrors(error.message.split('\n').filter((line) => line.length > 0));
      }
    },
  });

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
          Masuk dulu untuk mengelola tax rule set.
        </Alert>
        <Button component={Link} href="/login" variant="contained">
          Masuk
        </Button>
      </Box>
    );
  }

  const ruleSets = ruleSetsQuery.data ?? [];

  function openCreate() {
    setEditorErrors([]);
    setEditorApiError(null);
    setEditor({
      mode: 'create',
      ruleSetId: null,
      form: { ...emptyForm },
    });
  }

  function openEdit(ruleSet: TaxRuleSet) {
    setEditorErrors([]);
    setEditorApiError(null);
    setEditor({
      mode: 'edit',
      ruleSetId: ruleSet.id,
      form: formFromRuleSet(ruleSet),
    });
  }

  return (
    <Box sx={{ maxWidth: 1120, mx: 'auto', px: 2, py: { xs: 4, md: 5 } }}>
      <Typography
        sx={{
          fontFamily: 'var(--font-mono)',
          fontSize: '0.75rem',
          letterSpacing: '0.08em',
          color: 'secondary.main',
          mb: 1,
        }}
      >
        PAJAK — TAX RULE SET
      </Typography>
      <Typography variant="h2" component="h1" sx={{ mb: 0.5 }}>
        Tax rule set
      </Typography>
      <Typography color="text.secondary" sx={{ mb: 2 }}>
        Tarif pajak adalah data, bukan hardcode di kebijakan kontrak. Rule set dipilih berdasarkan
        tanggal penerbitan sertifikat (issue date) dan disalin ke snapshot sertifikat.
      </Typography>
      <Alert severity="warning" sx={{ mb: 3 }}>
        Data tarif pada seed adalah contoh per 2026-12-28 dan bukan nasihat pajak. Verifikasi ke
        naskah resmi (PMK/PP terbaru) sebelum dipakai produksi.
      </Alert>

      <Stack spacing={2}>
        {notice ? <Alert severity="info">{notice}</Alert> : null}
        {!canRead ? (
          <Alert severity="info" variant="outlined">
            Hanya Contractor Admin dan Finance AR yang dapat melihat pengaturan pajak.
          </Alert>
        ) : null}
        {canWrite ? (
          <Stack direction="row" sx={{ justifyContent: 'flex-end' }}>
            <Button variant="contained" onClick={openCreate}>
              Buat rule set baru
            </Button>
          </Stack>
        ) : null}
        {ruleSetsQuery.isError ? (
          <Alert severity="error">
            {ruleSetsQuery.error instanceof ApiClientError
              ? ruleSetsQuery.error.message
              : 'Daftar tax rule set tidak dapat dimuat.'}
          </Alert>
        ) : null}

        <TableContainer component={Paper}>
          <Table size="small" aria-label="Daftar tax rule set">
            <TableHead>
              <TableRow>
                <TableCell>Kode</TableCell>
                <TableCell>Nama</TableCell>
                <TableCell>Berlaku</TableCell>
                <TableCell>PPN</TableCell>
                <TableCell>PPh final</TableCell>
                <TableCell>Sumber / catatan</TableCell>
                {canWrite ? <TableCell align="right">Aksi</TableCell> : null}
              </TableRow>
            </TableHead>
            <TableBody>
              {ruleSets.map((ruleSet) => (
                <TableRow key={ruleSet.id}>
                  <TableCell sx={{ fontFamily: 'var(--font-mono)', fontSize: '0.8125rem' }}>
                    {ruleSet.code}
                  </TableCell>
                  <TableCell>{ruleSet.name}</TableCell>
                  <TableCell sx={{ fontFamily: 'var(--font-mono)', fontSize: '0.8125rem' }}>
                    {ruleSet.effectiveFrom} s.d. {ruleSet.effectiveTo ?? 'tanpa batas'}
                  </TableCell>
                  <TableCell sx={{ fontFamily: 'var(--font-mono)', fontSize: '0.8125rem' }}>
                    {formatBasisPoints(ruleSet.ppnRateBp)} × {ruleSet.ppnDppFactorNum}/
                    {ruleSet.ppnDppFactorDen}
                  </TableCell>
                  <TableCell sx={{ fontFamily: 'var(--font-mono)', fontSize: '0.8125rem' }}>
                    {formatBasisPoints(ruleSet.pphRatesBp.SMALL_SBU)} /{' '}
                    {formatBasisPoints(ruleSet.pphRatesBp.OTHER_SBU)} /{' '}
                    {formatBasisPoints(ruleSet.pphRatesBp.NO_SBU)} /{' '}
                    {formatBasisPoints(ruleSet.pphRatesBp.INTEGRATED_SBU)}
                    <Typography variant="caption" color="text.secondary" component="div">
                      kecil / other / no SBU / integrated
                    </Typography>
                  </TableCell>
                  <TableCell>
                    {ruleSet.sourceUrl ? (
                      <Link href={ruleSet.sourceUrl} target="_blank" rel="noopener noreferrer">
                        sumber
                      </Link>
                    ) : null}
                    {ruleSet.notes ? (
                      <Typography variant="caption" color="text.secondary" component="div">
                        {ruleSet.notes}
                      </Typography>
                    ) : null}
                  </TableCell>
                  {canWrite ? (
                    <TableCell align="right">
                      <Button size="small" onClick={() => openEdit(ruleSet)}>
                        Ubah
                      </Button>
                    </TableCell>
                  ) : null}
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </TableContainer>
        <Typography variant="body2" color="text.secondary">
          Rule set yang sudah dirujuk sertifikat tidak dapat diubah; tambahkan rule set baru dengan
          tanggal berlaku berikutnya.
        </Typography>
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
              {editor.mode === 'create' ? 'Buat tax rule set' : `Ubah ${editor.form.code}`}
            </DialogTitle>
            <DialogContent dividers>
              <Stack spacing={2} sx={{ pt: 1 }}>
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
                    gridTemplateColumns: { xs: '1fr', sm: '1fr 1fr' },
                    gap: 2,
                  }}
                >
                  <TextField
                    label="Kode"
                    value={editor.form.code}
                    onChange={(event) =>
                      setEditor({
                        ...editor,
                        form: { ...editor.form, code: event.target.value.toUpperCase() },
                      })
                    }
                    disabled={editor.mode === 'edit'}
                    helperText="Huruf besar, angka, underscore. Contoh: ID_2027_V1."
                    fullWidth
                  />
                  <TextField
                    label="Nama"
                    value={editor.form.name}
                    onChange={(event) =>
                      setEditor({ ...editor, form: { ...editor.form, name: event.target.value } })
                    }
                    fullWidth
                  />
                  <TextField
                    label="Berlaku mulai"
                    value={editor.form.effectiveFrom}
                    onChange={(event) =>
                      setEditor({
                        ...editor,
                        form: { ...editor.form, effectiveFrom: event.target.value },
                      })
                    }
                    placeholder="YYYY-MM-DD"
                    fullWidth
                  />
                  <TextField
                    label="Berlaku sampai (opsional)"
                    value={editor.form.effectiveTo}
                    onChange={(event) =>
                      setEditor({
                        ...editor,
                        form: { ...editor.form, effectiveTo: event.target.value },
                      })
                    }
                    placeholder="YYYY-MM-DD"
                    helperText="Eksklusif; kosongkan untuk tanpa batas."
                    fullWidth
                  />
                  <TextField
                    label="PPN (%)"
                    value={editor.form.ppnRatePercent}
                    onChange={(event) =>
                      setEditor({
                        ...editor,
                        form: { ...editor.form, ppnRatePercent: event.target.value },
                      })
                    }
                    helperText="Contoh 12 untuk 1200 bp."
                    fullWidth
                  />
                  <Stack direction="row" spacing={1.5}>
                    <TextField
                      label="Faktor DPP (pembilang)"
                      value={editor.form.ppnDppFactorNum}
                      onChange={(event) =>
                        setEditor({
                          ...editor,
                          form: { ...editor.form, ppnDppFactorNum: event.target.value },
                        })
                      }
                      fullWidth
                    />
                    <TextField
                      label="Faktor DPP (penyebut)"
                      value={editor.form.ppnDppFactorDen}
                      onChange={(event) =>
                        setEditor({
                          ...editor,
                          form: { ...editor.form, ppnDppFactorDen: event.target.value },
                        })
                      }
                      fullWidth
                    />
                  </Stack>
                  <TextField
                    label="PPh SBU kecil (%)"
                    value={editor.form.pphSmallPercent}
                    onChange={(event) =>
                      setEditor({
                        ...editor,
                        form: { ...editor.form, pphSmallPercent: event.target.value },
                      })
                    }
                    fullWidth
                  />
                  <TextField
                    label="PPh SBU non-kecil (%)"
                    value={editor.form.pphOtherPercent}
                    onChange={(event) =>
                      setEditor({
                        ...editor,
                        form: { ...editor.form, pphOtherPercent: event.target.value },
                      })
                    }
                    fullWidth
                  />
                  <TextField
                    label="PPh tanpa SBU (%)"
                    value={editor.form.pphNoSbuPercent}
                    onChange={(event) =>
                      setEditor({
                        ...editor,
                        form: { ...editor.form, pphNoSbuPercent: event.target.value },
                      })
                    }
                    fullWidth
                  />
                  <TextField
                    label="PPh SBU terintegrasi (%)"
                    value={editor.form.pphIntegratedPercent}
                    onChange={(event) =>
                      setEditor({
                        ...editor,
                        form: { ...editor.form, pphIntegratedPercent: event.target.value },
                      })
                    }
                    fullWidth
                  />
                </Box>
                <TextField
                  label="Catatan"
                  value={editor.form.notes}
                  onChange={(event) =>
                    setEditor({ ...editor, form: { ...editor.form, notes: event.target.value } })
                  }
                  multiline
                  minRows={2}
                  fullWidth
                />
                <TextField
                  label="URL sumber (opsional)"
                  value={editor.form.sourceUrl}
                  onChange={(event) =>
                    setEditor({
                      ...editor,
                      form: { ...editor.form, sourceUrl: event.target.value },
                    })
                  }
                  placeholder="https://..."
                  fullWidth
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
                {saveMutation.isPending ? 'Menyimpan…' : 'Simpan'}
              </Button>
            </DialogActions>
          </>
        ) : null}
      </Dialog>
    </Box>
  );
}
