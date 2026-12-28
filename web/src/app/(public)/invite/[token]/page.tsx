'use client';

import { useState } from 'react';
import Link from 'next/link';
import { useParams, useRouter } from 'next/navigation';
import { useQuery } from '@tanstack/react-query';
import { zodResolver } from '@hookform/resolvers/zod';
import { Alert, Box, Button, Paper, Stack, TextField, Typography } from '@mui/material';
import { useForm } from 'react-hook-form';
import { z } from 'zod';
import { ApiClientError, apiFetch } from '@/lib/api';

interface InvitationPreview {
  emailMasked: string;
  role: 'OWNER_REVIEWER' | 'OWNER_VIEWER';
  expiresAt: string;
  project: { name: string; code: string };
  contractorOrg: { name: string };
  ownerOrg: { name: string };
}

const acceptSchema = z.object({
  name: z.string().trim().min(2, 'Nama minimal 2 karakter').max(200),
  password: z.string().min(8, 'Kata sandi minimal 8 karakter').max(128),
});

type AcceptValues = z.infer<typeof acceptSchema>;

const ROLE_LABEL: Record<InvitationPreview['role'], string> = {
  OWNER_REVIEWER: 'Owner Reviewer',
  OWNER_VIEWER: 'Owner Viewer',
};

export default function InvitePage() {
  const params = useParams<{ token: string }>();
  const router = useRouter();
  const token = Array.isArray(params.token) ? (params.token[0] ?? '') : params.token;
  const [formError, setFormError] = useState<string | null>(null);
  const [requiresSignIn, setRequiresSignIn] = useState(false);

  const previewQuery = useQuery({
    queryKey: ['invitation-preview', token],
    queryFn: () => apiFetch<InvitationPreview>(`/api/v1/invitations/${token}/preview`),
    enabled: token.length > 0,
    retry: false,
  });

  const {
    register,
    handleSubmit,
    formState: { errors, isSubmitting },
  } = useForm<AcceptValues>({ resolver: zodResolver(acceptSchema) });

  const onSubmit = handleSubmit(async (values) => {
    setFormError(null);
    setRequiresSignIn(false);
    try {
      await apiFetch('/api/v1/invitations/accept', {
        method: 'POST',
        body: { token, name: values.name, password: values.password },
      });
      router.replace('/portal');
      router.refresh();
    } catch (error) {
      if (error instanceof ApiClientError && error.code === 'ACCOUNT_EXISTS_SIGN_IN') {
        setRequiresSignIn(true);
      }
      setFormError(
        error instanceof ApiClientError
          ? error.message
          : 'Undangan tidak dapat diterima saat ini. Coba lagi.',
      );
    }
  });

  if (previewQuery.isLoading) {
    return (
      <Box sx={{ maxWidth: 520, mx: 'auto', px: 2, py: 8 }}>
        <Typography color="text.secondary">Memeriksa undangan…</Typography>
      </Box>
    );
  }

  if (previewQuery.isError) {
    return (
      <Box sx={{ maxWidth: 520, mx: 'auto', px: 2, py: 8 }}>
        <Typography variant="h2" component="h1" sx={{ mb: 2 }}>
          Undangan tidak dapat dibuka
        </Typography>
        <Alert severity="error" sx={{ mb: 2 }}>
          {previewQuery.error instanceof ApiClientError
            ? previewQuery.error.message
            : 'Undangan tidak ditemukan atau sudah tidak berlaku.'}
        </Alert>
        <Button component={Link} href="/" variant="outlined">
          Kembali ke beranda
        </Button>
      </Box>
    );
  }

  const preview = previewQuery.data;
  if (!preview) {
    return null;
  }

  return (
    <Box sx={{ maxWidth: 520, mx: 'auto', px: 2, py: { xs: 6, md: 9 } }}>
      <Typography
        sx={{
          fontFamily: 'var(--font-mono)',
          fontSize: '0.75rem',
          letterSpacing: '0.08em',
          color: 'secondary.main',
          mb: 1.5,
        }}
      >
        UNDANGAN OWNER
      </Typography>
      <Typography variant="h2" component="h1" sx={{ mb: 1 }}>
        {preview.contractorOrg.name} mengundang Anda
      </Typography>
      <Typography color="text.secondary" sx={{ mb: 3 }}>
        Proyek <strong>{preview.project.name}</strong> ({preview.project.code}) ·{' '}
        {preview.ownerOrg.name}
      </Typography>

      <Paper sx={{ p: 3, mb: 2 }}>
        <Stack spacing={1} sx={{ mb: 2 }}>
          <Typography variant="body2" color="text.secondary">
            Role: <strong>{ROLE_LABEL[preview.role]}</strong>
          </Typography>
          <Typography variant="body2" color="text.secondary">
            Undangan untuk: <strong>{preview.emailMasked}</strong>
          </Typography>
        </Stack>

        <Box component="form" onSubmit={onSubmit} noValidate>
          <Stack spacing={2}>
            {formError ? <Alert severity="error">{formError}</Alert> : null}
            {requiresSignIn ? (
              <Alert severity="info">
                Email ini sudah punya akun Situpay. Masuk dulu, lalu buka kembali tautan undangan
                ini.{' '}
                <Link href="/login" style={{ fontWeight: 600 }}>
                  Ke halaman masuk
                </Link>
              </Alert>
            ) : null}
            <TextField
              label="Nama Anda"
              autoComplete="name"
              fullWidth
              {...register('name')}
              error={Boolean(errors.name)}
              helperText={errors.name?.message}
            />
            <TextField
              label="Buat kata sandi"
              type="password"
              autoComplete="new-password"
              helperText={errors.password?.message ?? 'Minimal 8 karakter untuk akun baru.'}
              fullWidth
              {...register('password')}
              error={Boolean(errors.password)}
            />
            <Button
              type="submit"
              variant="contained"
              size="large"
              disabled={isSubmitting}
              fullWidth
            >
              {isSubmitting ? 'Menerima undangan…' : 'Terima undangan'}
            </Button>
          </Stack>
        </Box>
      </Paper>

      <Typography variant="body2" color="text.secondary">
        Sudah punya akun?{' '}
        <Link href="/login" style={{ color: 'var(--oxide)', fontWeight: 600 }}>
          Masuk
        </Link>{' '}
        lalu buka kembali tautan ini.
      </Typography>
    </Box>
  );
}
