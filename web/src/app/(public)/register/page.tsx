'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { zodResolver } from '@hookform/resolvers/zod';
import { Alert, Box, Button, Paper, Stack, TextField, Typography } from '@mui/material';
import { useForm } from 'react-hook-form';
import { ApiClientError, apiFetch } from '@/lib/api';
import { useMe } from '@/api/hooks/use-auth';
import { authenticatedHomePath } from '@/lib/session';
import { registerContractorSchema, type RegisterContractorValues } from '@/lib/auth-schemas';

export default function RegisterPage() {
  const router = useRouter();
  const meQuery = useMe();
  const authenticatedPath = meQuery.isSuccess
    ? authenticatedHomePath(meQuery.data.activeOrganization)
    : null;

  useEffect(() => {
    if (authenticatedPath) {
      router.replace(authenticatedPath);
    }
  }, [authenticatedPath, router]);
  const [formError, setFormError] = useState<string | null>(null);
  const {
    register,
    handleSubmit,
    formState: { errors, isSubmitting },
  } = useForm<RegisterContractorValues>({
    resolver: zodResolver(registerContractorSchema),
  });

  const onSubmit = handleSubmit(async (values) => {
    setFormError(null);
    try {
      await apiFetch('/api/v1/auth/register-contractor', { method: 'POST', body: values });
      router.replace('/dashboard');
      router.refresh();
    } catch (error) {
      setFormError(
        error instanceof ApiClientError
          ? error.message
          : 'Pendaftaran tidak dapat diproses saat ini. Coba lagi beberapa saat lagi.',
      );
    }
  });

  if (meQuery.isPending || authenticatedPath) {
    return (
      <Box sx={{ maxWidth: 440, mx: 'auto', px: 2, py: { xs: 6, md: 9 } }}>
        <Typography color="text.secondary">
          {authenticatedPath ? 'Mengalihkan ke halaman Anda…' : 'Memeriksa sesi…'}
        </Typography>
      </Box>
    );
  }

  return (
    <Box sx={{ maxWidth: 480, mx: 'auto', px: 2, py: { xs: 6, md: 9 } }}>
      <Typography
        sx={{
          fontFamily: 'var(--font-mono)',
          fontSize: '0.75rem',
          letterSpacing: '0.08em',
          color: 'secondary.main',
          mb: 1.5,
        }}
      >
        AKUN KONTRAKTOR
      </Typography>
      <Typography variant="h2" component="h1" sx={{ mb: 1 }}>
        Buat ruang kerja kontraktor
      </Typography>
      <Typography color="text.secondary" sx={{ mb: 3 }}>
        Akun pertama menjadi Contractor Admin untuk organisasi Anda.
      </Typography>

      <Paper sx={{ p: 3 }}>
        <Box component="form" onSubmit={onSubmit} noValidate>
          <Stack spacing={2}>
            {formError ? <Alert severity="error">{formError}</Alert> : null}
            <TextField
              label="Nama organisasi"
              placeholder="PT Bangun Terus"
              fullWidth
              {...register('orgName')}
              error={Boolean(errors.orgName)}
              helperText={errors.orgName?.message}
            />
            <TextField
              label="Nama Anda"
              autoComplete="name"
              fullWidth
              {...register('name')}
              error={Boolean(errors.name)}
              helperText={errors.name?.message}
            />
            <TextField
              label="Email"
              type="email"
              autoComplete="email"
              fullWidth
              {...register('email')}
              error={Boolean(errors.email)}
              helperText={errors.email?.message}
            />
            <TextField
              label="Kata sandi"
              type="password"
              autoComplete="new-password"
              helperText={errors.password?.message ?? 'Minimal 8 karakter.'}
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
              {isSubmitting ? 'Membuat akun…' : 'Buat akun kontraktor'}
            </Button>
          </Stack>
        </Box>
      </Paper>

      <Typography variant="body2" color="text.secondary" sx={{ mt: 3 }}>
        Sudah punya akun?{' '}
        <Link href="/login" style={{ color: 'var(--oxide)', fontWeight: 600 }}>
          Masuk
        </Link>
      </Typography>
    </Box>
  );
}
