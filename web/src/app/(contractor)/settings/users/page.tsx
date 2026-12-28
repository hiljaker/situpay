'use client';

import { useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import {
  Alert,
  Box,
  Button,
  Checkbox,
  FormControlLabel,
  Paper,
  Stack,
  Table,
  TableBody,
  TableCell,
  TableContainer,
  TableHead,
  TableRow,
  Typography,
} from '@mui/material';
import {
  useOrganizationMembers,
  useRemoveMember,
  useUpdateMemberRoles,
  type OrganizationMember,
} from '@/api/hooks/use-organization';
import { useLogout, useMe } from '@/api/hooks/use-auth';
import { ApiClientError } from '@/lib/api';

const CONTRACTOR_ROLES: { value: string; label: string }[] = [
  { value: 'CONTRACTOR_ADMIN', label: 'Contractor Admin' },
  { value: 'QS_ENGINEER', label: 'Quantity Surveyor' },
  { value: 'PROJECT_MANAGER', label: 'Project Manager' },
  { value: 'FINANCE_AR', label: 'Finance AR' },
];

function MemberRow({ member }: { member: OrganizationMember }) {
  const [selectedRoles, setSelectedRoles] = useState<string[]>(member.roles);
  const [error, setError] = useState<string | null>(null);

  const updateRoles = useUpdateMemberRoles({
    onError: (caught) => {
      setError(caught instanceof ApiClientError ? caught.message : 'Role tidak dapat disimpan.');
    },
  });
  const removeMember = useRemoveMember({
    onError: (caught) => {
      setError(caught instanceof ApiClientError ? caught.message : 'Anggota tidak dapat dilepas.');
    },
  });
  const isSaving = updateRoles.isPending;

  const toggleRole = (role: string) => {
    setSelectedRoles((current) =>
      current.includes(role) ? current.filter((entry) => entry !== role) : [...current, role],
    );
  };

  const save = () => {
    setError(null);
    updateRoles.mutate({ memberId: member.id, roles: selectedRoles });
  };

  const remove = () => {
    if (
      !window.confirm(`Lepas akses ${member.user.name} (${member.user.email}) dari organisasi?`)
    ) {
      return;
    }
    setError(null);
    removeMember.mutate(member.id);
  };

  return (
    <TableRow>
      <TableCell>
        <Typography sx={{ fontWeight: 600 }}>{member.user.name}</Typography>
        <Typography variant="body2" color="text.secondary">
          {member.user.email}
        </Typography>
        {error ? (
          <Alert severity="error" sx={{ mt: 1 }}>
            {error}
          </Alert>
        ) : null}
      </TableCell>
      <TableCell>
        <Stack direction="row" sx={{ flexWrap: 'wrap', gap: 1 }}>
          {CONTRACTOR_ROLES.map((role) => (
            <FormControlLabel
              key={role.value}
              control={
                <Checkbox
                  size="small"
                  checked={selectedRoles.includes(role.value)}
                  onChange={() => toggleRole(role.value)}
                />
              }
              label={role.label}
            />
          ))}
        </Stack>
      </TableCell>
      <TableCell align="right">
        <Stack direction="row" spacing={1} sx={{ justifyContent: 'flex-end' }}>
          <Button
            size="small"
            variant="contained"
            onClick={save}
            disabled={isSaving || selectedRoles.length === 0}
          >
            {isSaving ? 'Menyimpan…' : 'Simpan role'}
          </Button>
          <Button
            size="small"
            variant="outlined"
            color="secondary"
            onClick={remove}
            disabled={removeMember.isPending}
          >
            Lepas
          </Button>
        </Stack>
      </TableCell>
    </TableRow>
  );
}

export default function UsersSettingsPage() {
  const router = useRouter();

  const meQuery = useMe();

  const isContractorAdmin =
    meQuery.data?.activeOrganization?.type === 'CONTRACTOR' &&
    meQuery.data.activeOrganization.roles.includes('CONTRACTOR_ADMIN');

  const membersQuery = useOrganizationMembers({ enabled: isContractorAdmin });

  const logout = useLogout({
    onSuccess: () => {
      router.replace('/login');
    },
  });

  if (meQuery.isLoading) {
    return (
      <Box sx={{ maxWidth: 1100, mx: 'auto', px: 2, py: 5 }}>
        <Typography color="text.secondary">Memuat data pengguna…</Typography>
      </Box>
    );
  }

  if (meQuery.isError) {
    const isUnauthenticated =
      meQuery.error instanceof ApiClientError && meQuery.error.status === 401;
    return (
      <Box sx={{ maxWidth: 560, mx: 'auto', px: 2, py: 6 }}>
        <Alert severity={isUnauthenticated ? 'info' : 'error'} sx={{ mb: 2 }}>
          {isUnauthenticated
            ? 'Masuk dulu untuk mengelola pengguna organisasi.'
            : meQuery.error instanceof ApiClientError
              ? meQuery.error.message
              : 'Data pengguna tidak dapat dimuat.'}
        </Alert>
        <Button component={Link} href="/login" variant="contained">
          Masuk
        </Button>
      </Box>
    );
  }

  const activeOrganization = meQuery.data?.activeOrganization;
  if (!activeOrganization || activeOrganization.type !== 'CONTRACTOR') {
    return (
      <Box sx={{ maxWidth: 720, mx: 'auto', px: 2, py: 6 }}>
        <Alert severity="info">
          Pengelolaan pengguna hanya tersedia untuk organisasi kontraktor.
        </Alert>
      </Box>
    );
  }

  return (
    <Box sx={{ maxWidth: 1100, mx: 'auto', px: 2, py: { xs: 4, md: 5 } }}>
      <Stack
        direction={{ xs: 'column', sm: 'row' }}
        spacing={2}
        sx={{
          mb: 3,
          justifyContent: 'space-between',
          alignItems: { xs: 'flex-start', sm: 'center' },
        }}
      >
        <Box>
          <Typography variant="h2" component="h1" sx={{ mb: 0.5 }}>
            Pengguna & role
          </Typography>
          <Typography color="text.secondary">
            {activeOrganization.name} · {meQuery.data?.user.name}
          </Typography>
        </Box>
        <Button variant="outlined" onClick={() => logout.mutate()} disabled={logout.isPending}>
          {logout.isPending ? 'Keluar…' : 'Keluar'}
        </Button>
      </Stack>

      {!isContractorAdmin ? (
        <Alert severity="info">
          Hanya Contractor Admin yang dapat melihat dan mengubah anggota organisasi.
        </Alert>
      ) : (
        <Paper>
          <TableContainer>
            <Table size="small" aria-label="Anggota organisasi">
              <TableHead>
                <TableRow>
                  <TableCell>Anggota</TableCell>
                  <TableCell>Role</TableCell>
                  <TableCell align="right">Aksi</TableCell>
                </TableRow>
              </TableHead>
              <TableBody>
                {(membersQuery.data ?? []).map((member) => (
                  <MemberRow key={`${member.id}-${member.roles.join(',')}`} member={member} />
                ))}
                {membersQuery.isError ? (
                  <TableRow>
                    <TableCell colSpan={3}>
                      <Alert severity="error">
                        {membersQuery.error instanceof ApiClientError
                          ? membersQuery.error.message
                          : 'Daftar anggota tidak dapat dimuat.'}
                      </Alert>
                    </TableCell>
                  </TableRow>
                ) : null}
                {membersQuery.isLoading ? (
                  <TableRow>
                    <TableCell colSpan={3}>
                      <Typography color="text.secondary">Memuat anggota…</Typography>
                    </TableCell>
                  </TableRow>
                ) : null}
              </TableBody>
            </Table>
          </TableContainer>
        </Paper>
      )}
    </Box>
  );
}
