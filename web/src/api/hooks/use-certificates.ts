import { useQuery } from '@tanstack/react-query';
import { apiFetch } from '@/lib/api';
import type { Certificate } from '@/lib/certificates';
import { queryKeys } from '../query-keys';

export function useCertificates(contractId: string, options?: { enabled?: boolean }) {
  return useQuery({
    queryKey: queryKeys.contracts.certificates(contractId),
    queryFn: () => apiFetch<Certificate[]>(`/api/v1/contracts/${contractId}/certificates`),
    enabled: (options?.enabled ?? true) && contractId.length > 0,
    retry: false,
  });
}

export function useCertificate(certificateId: string, options?: { enabled?: boolean }) {
  return useQuery({
    queryKey: queryKeys.certificates.detail(certificateId),
    queryFn: () => apiFetch<Certificate>(`/api/v1/certificates/${certificateId}`),
    enabled: (options?.enabled ?? true) && certificateId.length > 0,
    retry: false,
  });
}
