'use client';

import { useMe } from '@/api/hooks/use-auth';
import { useEffect, useState } from 'react';
import Link from 'next/link';
import { useParams } from 'next/navigation';
import { Alert, Box, Button, MenuItem, Paper, Stack, TextField, Typography } from '@mui/material';
import { GovernmentLimitsPanel, PolicyFormFields } from '@/components/policy-form';
import {
  useContract,
  usePolicyPresets,
  useSaveContractPolicy,
  useValidateContractPolicy,
  type ContractDetail,
  type ContractVersionDetail,
} from '@/api/hooks/use-contracts';
import { ApiClientError } from '@/lib/api';
import { formatRupiah } from '@/lib/format';
import {
  PRESET_LABELS,
  formStateToPolicy,
  formatPolicyDetail,
  policyToFormState,
  type ContractPolicy,
  type PolicyEvaluation,
  type PolicyFormState,
} from '@/lib/policy';

function detailsFromError(error: unknown): string[] {
  if (!(error instanceof ApiClientError) || !Array.isArray(error.details)) {
    return [];
  }
  return error.details.map((detail) => formatPolicyDetail(detail));
}

function currentVersion(contract: ContractDetail): ContractVersionDetail | undefined {
  return (
    contract.versions.find((version) => version.versionNo === contract.currentVersionNo) ??
    contract.versions[0]
  );
}

export default function ContractPolicyPage() {
  const params = useParams<{ contractId: string }>();
  const contractId = Array.isArray(params.contractId)
    ? (params.contractId[0] ?? '')
    : params.contractId;

  const [form, setForm] = useState<PolicyFormState | null>(null);
  const [selectedPresetId, setSelectedPresetId] = useState<string>('');
  const [evaluation, setEvaluation] = useState<PolicyEvaluation | null>(null);
  const [formErrors, setFormErrors] = useState<string[]>([]);
  const [apiError, setApiError] = useState<{ message: string; details: string[] } | null>(null);
  const [successMessage, setSuccessMessage] = useState<string | null>(null);

  const meQuery = useMe();
  const contractQuery = useContract(contractId, { enabled: meQuery.isSuccess });
  const presetsQuery = usePolicyPresets({ enabled: meQuery.isSuccess });

  const contract = contractQuery.data;
  useEffect(() => {
    if (!contract || form !== null) {
      return;
    }
    const version = currentVersion(contract);
    if (version) {
      setForm(policyToFormState(version.policy));
    }
  }, [contract, form]);

  const presets = presetsQuery.data ?? [];
  const builtinPreset = presets.find(
    (preset) => preset.isBuiltin && preset.code === form?.presetCode,
  );
  const selectedPreset = presets.find((preset) => preset.id === selectedPresetId) ?? builtinPreset;
  const isDraft = contract?.status === 'DRAFT';
  const isGovernment = form?.presetCode === 'GOVERNMENT_PERPRE46_2025';
  const governmentLimits = isGovernment
    ? (selectedPreset?.governmentLimits ??
      presets.find((preset) => preset.code === 'GOVERNMENT_PERPRE46_2025')?.governmentLimits ??
      null)
    : null;

  const validateMutation = useValidateContractPolicy(contractId, contract?.baselineContractSum, {
    onSuccess: (result) => {
      setApiError(null);
      setEvaluation(result);
    },
    onError: (error) => {
      setEvaluation(null);
      setApiError({
        message: error instanceof ApiClientError ? error.message : 'Validasi gagal diproses.',
        details: detailsFromError(error),
      });
    },
  });

  const saveMutation = useSaveContractPolicy(contractId, {
    onSuccess: () => {
      setApiError(null);
      setFormErrors([]);
      setSuccessMessage('Kebijakan kontrak tersimpan di snapshot draft.');
    },
    onError: (error) => {
      setSuccessMessage(null);
      setApiError({
        message:
          error instanceof ApiClientError ? error.message : 'Kebijakan tidak dapat disimpan.',
        details: detailsFromError(error),
      });
    },
  });

  function clearFeedback() {
    setEvaluation(null);
    setFormErrors([]);
    setApiError(null);
    setSuccessMessage(null);
  }

  function handlePresetChange(presetId: string) {
    const preset = presets.find((item) => item.id === presetId);
    if (!preset) {
      return;
    }
    setSelectedPresetId(preset.id);
    setForm(policyToFormState(preset.policy));
    clearFeedback();
  }

  function handleReset() {
    if (!contract) {
      return;
    }
    const version = currentVersion(contract);
    if (version) {
      setForm(policyToFormState(version.policy));
      setSelectedPresetId('');
      clearFeedback();
    }
  }

  function buildPolicy(): ContractPolicy | null {
    if (!form) {
      return null;
    }
    const result = formStateToPolicy(form);
    if (!result.ok) {
      setFormErrors(result.errors);
      setEvaluation(null);
      setApiError(null);
      setSuccessMessage(null);
      return null;
    }
    setFormErrors([]);
    return result.policy;
  }

  function handleValidate() {
    const policy = buildPolicy();
    if (!policy) {
      return;
    }
    setSuccessMessage(null);
    validateMutation.mutate(policy);
  }

  function handleSave() {
    const policy = buildPolicy();
    if (!policy) {
      return;
    }
    setEvaluation(null);
    saveMutation.mutate(policy);
  }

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
          Masuk dulu untuk mengelola kebijakan kontrak.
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

  if (!contract || !form) {
    return null;
  }

  const formErrorList =
    formErrors.length > 0 ? (
      <Alert severity="error">
        <Box component="ul" sx={{ m: 0, pl: 2.5 }}>
          {formErrors.map((message) => (
            <li key={message}>{message}</li>
          ))}
        </Box>
      </Alert>
    ) : null;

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
        KEBIJAKAN KONTRAK
      </Typography>
      <Typography variant="h2" component="h1" sx={{ mb: 0.5 }}>
        {contract.number} — {contract.title}
      </Typography>
      <Typography color="text.secondary" sx={{ mb: 2 }}>
        Nilai kontrak baseline {formatRupiah(contract.baselineContractSum)} · proyek{' '}
        {contract.project.code}. Nilai final tersimpan sebagai snapshot tervalidasi; perubahan
        preset tidak mengubah kontrak yang sudah ada.
      </Typography>
      <Stack direction="row" spacing={1} sx={{ mb: 3, flexWrap: 'wrap' }}>
        <Button
          component={Link}
          href={`/contracts/${contractId}/sov`}
          variant="outlined"
          size="small"
        >
          Editor SOV
        </Button>
        <Button
          component={Link}
          href={`/contracts/${contractId}/sov/import`}
          variant="outlined"
          size="small"
        >
          Impor SOV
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

      {!isDraft ? (
        <Alert severity="info" sx={{ mb: 3 }}>
          Kontrak berstatus {contract.status}. Kebijakan dibekukan pada snapshot versi{' '}
          {contract.currentVersionNo} dan hanya dapat dilihat.
        </Alert>
      ) : null}

      <Paper sx={{ p: 2.5, mb: 3 }}>
        <Stack spacing={2}>
          <Typography variant="h3" component="h2">
            Pilih preset
          </Typography>
          <TextField
            select
            label="Preset kebijakan"
            value={selectedPreset?.id ?? ''}
            onChange={(event) => handlePresetChange(event.target.value)}
            disabled={!isDraft || presetsQuery.isLoading}
            helperText="Preset mengisi form; semua field tetap dapat diubah per kontrak."
            sx={{ maxWidth: 480 }}
          >
            {presets.map((preset) => (
              <MenuItem key={preset.id} value={preset.id}>
                {preset.name} {preset.isBuiltin ? '(bawaan)' : '(custom)'}
              </MenuItem>
            ))}
          </TextField>
          {presetsQuery.isError ? (
            <Alert severity="warning">
              Daftar preset tidak dapat dimuat; Anda tetap dapat mengedit nilai yang tersimpan.
            </Alert>
          ) : null}
          <GovernmentLimitsPanel
            limits={governmentLimits}
            providerCategory={form.providerCategory}
            contractSum={contract.baselineContractSum}
          />
        </Stack>
      </Paper>

      <Paper sx={{ p: 2.5, mb: 3 }}>
        <Typography
          sx={{
            fontFamily: 'var(--font-mono)',
            fontSize: '0.7rem',
            letterSpacing: '0.08em',
            color: 'text.secondary',
            mb: 0.5,
          }}
        >
          SNAPSHOT: {PRESET_LABELS[form.presetCode]}
        </Typography>
        <PolicyFormFields
          value={form}
          onChange={(next) => {
            setForm(next);
            setSuccessMessage(null);
          }}
          isGovernment={isGovernment}
          disabled={!isDraft}
        />
      </Paper>

      <Stack spacing={2}>
        {formErrorList}
        {apiError ? (
          <Alert severity="error">
            {apiError.message}
            {apiError.details.length > 0 ? (
              <Box component="ul" sx={{ m: 0, mt: 0.5, pl: 2.5 }}>
                {apiError.details.map((detail, index) => (
                  <li key={`${detail}-${index}`}>{detail}</li>
                ))}
              </Box>
            ) : null}
          </Alert>
        ) : null}
        {evaluation?.valid ? (
          <Alert severity="success">Kebijakan valid dan siap disimpan ke kontrak draft.</Alert>
        ) : null}
        {evaluation && !evaluation.valid ? (
          <Alert severity="error">
            {evaluation.message ?? 'Kebijakan tidak valid'}
            <Box component="ul" sx={{ m: 0, mt: 0.5, pl: 2.5 }}>
              {evaluation.details.map((detail, index) => (
                <li key={`${formatPolicyDetail(detail)}-${index}`}>{formatPolicyDetail(detail)}</li>
              ))}
            </Box>
          </Alert>
        ) : null}
        {successMessage ? <Alert severity="success">{successMessage}</Alert> : null}

        {isDraft ? (
          <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1.5}>
            <Button
              variant="outlined"
              onClick={handleValidate}
              disabled={validateMutation.isPending || saveMutation.isPending}
            >
              {validateMutation.isPending ? 'Memvalidasi…' : 'Validasi kebijakan'}
            </Button>
            <Button
              variant="contained"
              onClick={handleSave}
              disabled={saveMutation.isPending || validateMutation.isPending}
            >
              {saveMutation.isPending ? 'Menyimpan…' : 'Simpan kebijakan'}
            </Button>
            <Button variant="text" onClick={handleReset} disabled={saveMutation.isPending}>
              Muat ulang dari kontrak
            </Button>
          </Stack>
        ) : null}
      </Stack>
    </Box>
  );
}
